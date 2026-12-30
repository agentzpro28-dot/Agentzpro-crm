import type { LeadStatus } from "@/features/leads/lead-options";
import { addCalendarDays, nowInZone } from "@/features/leads/task-schedule";
import type { TodayLead } from "@/lib/server/today-service";

/**
 * What the Today buttons save. Everything goes through the existing lead and task routes, so their rules (one open
 * task per lead, no past due time, no task on a "New Lead") hold here too. Some buttons need two saves: each is a
 * step, the follow-up first and the status last, so a failure in between never leaves a status nobody follows up,
 * and a retry runs only what is still missing.
 */
export interface ActionStep {
  run: () => Promise<void>;
  /** Shown when this step fails after an earlier one was saved. */
  partial: string;
}

export class TodayActionError extends Error {
  public constructor(message: string, public readonly status: number, public readonly code: string | null) {
    super(message);
    this.name = "TodayActionError";
  }
}

export const VISIT_TITLE = "Site Visit";
const CALL_TITLE = "Call Back";
const STATUS_NOT_SAVED = "The next step was saved, but the status was not updated.";

export function isVisitTask(lead: TodayLead): boolean {
  return lead.task?.title.trim().toLowerCase() === VISIT_TITLE.toLowerCase();
}

/** Completing a repeating task opens its next occurrence, so a visit cannot take its place: that is done in the lead. */
export function mustBookVisitInLead(lead: TodayLead): boolean {
  return Boolean(lead.task && lead.task.repeatRule !== "none" && !isVisitTask(lead));
}

async function send(path: string, method: "POST" | "PATCH", body: unknown): Promise<void> {
  let response: Response;
  try {
    response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new TodayActionError("The connection was lost. Check your internet and try again.", 0, null);
  }
  if (response.ok) return;
  const error = (await response.json().catch(() => null) as { error?: { message?: string; code?: string } } | null)?.error;
  throw new TodayActionError(error?.message ?? "This could not be saved. Try again.", response.status, error?.code ?? null);
}

const setStatus = (leadId: string, status: LeadStatus): ActionStep => ({
  run: () => send(`/api/leads/${leadId}`, "PATCH", { status }), partial: STATUS_NOT_SAVED,
});

/** Moves the open task, then sets the status when it differs. */
function moveTask(lead: TodayLead, taskId: string, due: { dueDate: string; dueTime: string }, status?: LeadStatus): ActionStep[] {
  const move: ActionStep = { run: () => send(`/api/leads/${lead.leadId}/tasks/${taskId}`, "PATCH", due), partial: "" };
  return status && status !== lead.status ? [move, setStatus(lead.leadId, status)] : [move];
}

/** Adds the task and its status in one request. The server saves the task first and reports when only the status failed. */
function addTask(lead: TodayLead, title: string, due: { dueDate: string; dueTime: string }, status: LeadStatus, partial: string): ActionStep[] {
  let taskSaved = false;
  const statusFailed = (error: unknown) => new TodayActionError(STATUS_NOT_SAVED, error instanceof TodayActionError ? error.status : 0, "STATUS_SAVE_FAILED");
  return [{
    partial,
    run: async () => {
      if (taskSaved) {
        try { return await setStatus(lead.leadId, status).run(); } catch (error) { throw statusFailed(error); }
      }
      try {
        await send(`/api/leads/${lead.leadId}/tasks`, "POST", { title, ...due, status });
      } catch (error) {
        if (error instanceof TodayActionError && error.code === "STATUS_SAVE_FAILED") {
          taskSaved = true;
          throw statusFailed(error);
        }
        throw error;
      }
    },
  }];
}

const tomorrow = (timezone: string) => addCalendarDays(nowInZone(timezone).date, 1);

export function callTomorrow(lead: TodayLead, timezone: string): ActionStep[] {
  const due = { dueDate: tomorrow(timezone), dueTime: "10:00" };
  // A New Lead cannot hold a task, so it moves to "Working" with its first one.
  return lead.task ? moveTask(lead, lead.task.id, due) : addTask(lead, CALL_TITLE, due, "Working", "");
}

export function noAnswer(lead: TodayLead, timezone: string): ActionStep[] {
  const due = { dueDate: tomorrow(timezone), dueTime: "18:00" };
  return lead.task ? moveTask(lead, lead.task.id, due, "Didn't pick the call") : addTask(lead, CALL_TITLE, due, "Didn't pick the call", "");
}

export function bookVisit(lead: TodayLead, due: { dueDate: string; dueTime: string }): ActionStep[] {
  const { task } = lead;
  if (task && isVisitTask(lead)) return moveTask(lead, task.id, due, "Site visit pending");
  const add = addTask(lead, VISIT_TITLE, due, "Site visit pending", "The call was marked done, but the visit was not saved.");
  if (!task) return add;
  return [{
    partial: "",
    run: async () => {
      try {
        await send(`/api/leads/${lead.leadId}/tasks/${task.id}`, "PATCH", { action: "complete" });
      } catch (error) {
        // Already closed (a lost reply, or a colleague): the visit is still what was asked for. If another task was
        // opened meanwhile, adding the visit is refused and the list reloads.
        if (!(error instanceof TodayActionError && error.code === "TASK_ALREADY_CLOSED")) throw error;
      }
    },
  }, ...add];
}

/** Runs the steps in order. Returns what is still to do when one fails, so a retry starts there. */
export async function runSteps(steps: ActionStep[], resumed = false): Promise<{ error: TodayActionError; message: string; remaining: ActionStep[] } | null> {
  for (let index = 0; index < steps.length; index += 1) {
    try {
      await steps[index].run();
    } catch (cause) {
      const error = cause instanceof TodayActionError ? cause : new TodayActionError("This could not be saved. Try again.", 0, null);
      const saved = index > 0 || resumed;
      const message = error.code === "STATUS_SAVE_FAILED" || !saved || !steps[index].partial ? error.message : steps[index].partial;
      return { error, message, remaining: steps.slice(index) };
    }
  }
  return null;
}
