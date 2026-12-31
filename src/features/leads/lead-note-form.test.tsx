import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadNoteForm } from "@/features/leads/lead-note-form";
import type { LeadTask } from "@/lib/server/lead-timeline-service";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const refuse = (status: number, message: string) => json({ error: { code: "X", message } }, status);
const NOTE = "Wants loan. Site visit Saturday at 11 am";
const SUMMARY = { keyPoints: ["Wants a loan", "Visit agreed"], title: "Site Visit", dueDate: "2099-01-03", dueTime: "11:00" };
// 11:00 in India.
const DUE_AT = "2099-01-03T05:30:00+00:00";
const task = (over: Partial<LeadTask> = {}) => ({ id: "t1", title: "Call Back", dueAt: "2099-01-01T05:30:00+00:00", repeatRule: "none", status: "open", ...over }) as LeadTask;

type Handler = () => Response | Promise<Response>;
let calls: Array<{ key: string; body?: Record<string, unknown> }>;
let handlers: Record<string, Handler>;
const keys = () => calls.map((call) => call.key);

function Harness({ open = null, locked = false, status = null, onTaskCreated, onSaved }: { open?: LeadTask | null | undefined; locked?: boolean; status?: "Working" | null; onTaskCreated: () => void; onSaved: () => Promise<void> }) {
  const [openTask, setOpenTask] = useState<LeadTask | null | undefined>(open);
  const tasks = { openTask, setOpenTask, loadError: null, justClosed: false, setJustClosed: vi.fn(), reload: vi.fn(), onChanged: vi.fn(), report: vi.fn() };
  return <LeadNoteForm leadId="lead-1" timezone="Asia/Kolkata" tasks={tasks} locked={locked} pendingStatus={status} onTaskCreated={onTaskCreated} onSaved={onSaved} />;
}
function show(props: Partial<Parameters<typeof Harness>[0]> = {}) {
  const onTaskCreated = vi.fn();
  const onSaved = vi.fn().mockResolvedValue(undefined);
  return { onTaskCreated, onSaved, ...render(<Harness onTaskCreated={onTaskCreated} onSaved={onSaved} {...props} />) };
}
const box = () => screen.getByLabelText("Add a note") as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
async function summarise() { type(NOTE); await press("Summarise"); await screen.findByText("Written by AI. Check before saving."); }

beforeEach(() => {
  calls = [];
  handlers = {
    "POST note-summary": () => json(SUMMARY), "POST tasks": () => json(task({ id: "t2", title: "Site Visit", dueAt: DUE_AT }), 201),
    "POST notes": () => json({ id: "n1" }, 201), "PATCH tasks/t1": () => json(task({ status: "completed" })), "GET tasks": () => json({ openTask: null }),
  };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(url).replace("/api/leads/lead-1/", "")}`;
    calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return handlers[key]();
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("Summarise", () => {
  it("adds the task first, with the key points and the picked status, then the note exactly as typed", async () => {
    const { onTaskCreated, onSaved } = show({ status: "Working" });
    await summarise();
    expect(screen.getByLabelText("Key points")).toHaveValue("Wants a loan\nVisit agreed");
    expect(screen.getByLabelText("Task date")).toHaveValue("2099-01-03");
    await press("Save and set it");
    expect(calls.slice(1)).toEqual([
      { key: "POST tasks", body: { title: "Site Visit", description: "Wants a loan\nVisit agreed", dueDate: "2099-01-03", dueTime: "11:00", status: "Working", repeat: "none" } },
      { key: "POST notes", body: { body: NOTE } },
    ]);
    expect(onTaskCreated).toHaveBeenCalledWith("Working");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(box()).toHaveValue("");
    expect(screen.queryByText(/Written by AI/)).not.toBeInTheDocument();
  });

  it("leaves what the note did not say empty, and waits until it is picked", async () => {
    handlers["POST note-summary"] = () => json({ keyPoints: ["Thinking"], title: null, dueDate: null, dueTime: null });
    show();
    await summarise();
    expect(screen.getByLabelText("Task date")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save and set it" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /^Next task/ }));
    fireEvent.click(screen.getByRole("option", { name: "Call Back" }));
    fireEvent.change(screen.getByLabelText("Task date"), { target: { value: "2099-02-01" } });
    expect(screen.getByRole("button", { name: "Save and set it" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /^Hour/ }));
    fireEvent.click(screen.getByRole("option", { name: "16" }));
    await press("Save and set it");
    expect(calls[1].body).toMatchObject({ title: "Call Back", dueDate: "2099-02-01", dueTime: "16:00" });
  });

  it("refuses a time that has passed, without sending anything", async () => {
    handlers["POST note-summary"] = () => json({ ...SUMMARY, dueDate: "2020-01-01" });
    show();
    await summarise();
    await press("Save and set it");
    expect(screen.getByRole("alert")).toHaveTextContent("Pick a due time later than now.");
    expect(keys()).toEqual(["POST note-summary"]);
  });

  it("completes the current task first when the lead has one", async () => {
    show({ open: task() });
    await summarise();
    await press("Complete current task and set this one");
    expect(keys().slice(1)).toEqual(["PATCH tasks/t1", "POST tasks", "POST notes"]);
    expect(calls[1].body).toEqual({ action: "complete" });
  });

  it.each([
    ["a New Lead", { locked: true }, "Do step 1 first: change the status above."],
    ["a repeating task", { open: task({ repeatRule: "daily" }) }, 'Finish the open task "Call Back" first, or save only the note.'],
    ["a planned visit", { open: task({ title: "Site Visit" }) }, 'Finish the open task "Site Visit" first, or save only the note.'],
    ["a task still loading", { open: undefined }, "Loading task..."],
  ])("offers only Save note for %s", async (_case, props, text) => {
    // `open: undefined` must not fall back to the harness default.
    render(<LeadNoteForm leadId="lead-1" timezone="Asia/Kolkata" locked={"locked" in props} pendingStatus={null} onTaskCreated={vi.fn()} onSaved={vi.fn().mockResolvedValue(undefined)}
      tasks={{ openTask: "open" in props ? props.open : null, setOpenTask: vi.fn(), loadError: null, justClosed: false, setJustClosed: vi.fn(), reload: vi.fn(), onChanged: vi.fn(), report: vi.fn() }} />);
    await summarise();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /set it|set this one/ })).toBeDisabled();
    await press("Save note");
    expect(keys()).toEqual(["POST note-summary", "POST notes"]);
  });

  it("when the note fails after the task, keeps the text and retries only the note", async () => {
    show();
    await summarise();
    handlers["POST notes"] = () => refuse(500, "The note could not be saved.");
    await press("Save and set it");
    expect(screen.getByRole("alert")).toHaveTextContent("The task was added, but the note was not saved.");
    expect(box()).toHaveValue(NOTE);
    handlers["POST notes"] = () => json({ id: "n1" }, 201);
    await press("Save note");
    expect(keys().filter((key) => key === "POST tasks")).toHaveLength(1);
    expect(box()).toHaveValue("");
  });

  it("when the task is refused, saves no note and keeps the suggestion", async () => {
    show();
    await summarise();
    handlers["POST tasks"] = () => refuse(422, "Pick a due time later than now.");
    await press("Save and set it");
    expect(keys()).not.toContain("POST notes");
    expect(screen.getByLabelText("Key points")).toBeInTheDocument();
  });

  it("when the task was added but its reply or status failed, does not offer to add it again", async () => {
    show();
    await summarise();
    handlers["POST tasks"] = () => { throw new TypeError("Failed to fetch"); };
    handlers["GET tasks"] = () => json({ openTask: task({ id: "t2", title: "Site Visit", dueAt: DUE_AT }) });
    await press("Save and set it");
    expect(screen.getByRole("alert")).toHaveTextContent("The task was added. Press Save note to save the note.");
    expect(screen.queryByText(/Written by AI/)).not.toBeInTheDocument();
    expect(box()).toHaveValue(NOTE);
  });

  it("says so when the current task was completed but the new one was not added", async () => {
    show({ open: task() });
    await summarise();
    handlers["POST tasks"] = () => refuse(500, "The task could not be saved.");
    await press("Complete current task and set this one");
    expect(screen.getByRole("alert")).toHaveTextContent("The current task was completed, but the new one was not added. The task could not be saved.");
    expect(screen.getByRole("button", { name: "Save and set it" })).toBeEnabled();
  });

  it("drops a reply that comes after the note was changed", async () => {
    let answer: (response: Response) => void = () => {};
    handlers["POST note-summary"] = () => new Promise((resolve) => { answer = resolve; });
    show();
    type(NOTE);
    await press("Summarise");
    type("Something else");
    await act(async () => { answer(json(SUMMARY)); });
    expect(screen.queryByText(/Written by AI/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Summarise" })).toBeEnabled();
  });

  it("when AI is down, shows the message, keeps the text, and Save note works", async () => {
    handlers["POST note-summary"] = () => refuse(503, "AI is not available right now. Try again, or fill it in yourself.");
    show();
    type(NOTE);
    await press("Summarise");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("AI is not available right now."));
    await press("Save note");
    expect(calls.at(-1)).toEqual({ key: "POST notes", body: { body: NOTE } });
  });
});
