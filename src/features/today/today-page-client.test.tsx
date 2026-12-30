import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TASKS_CHANGED_EVENT } from "@/components/task-bell";
import { TodayPageClient } from "@/features/today/today-page-client";
import type { TodayLead, TodayOverview } from "@/lib/server/today-service";

vi.mock("@/components/task-bell", async (importOriginal) => ({ ...await importOriginal<typeof import("@/components/task-bell")>(), TaskBell: () => null }));
vi.mock("@/features/leads/lead-drawer", () => ({ LeadDrawer: ({ lead }: { lead: { leadName: string } }) => <div role="dialog">Drawer {lead.leadName}</div> }));

// 30 Dec 2026, 11:00 AM in India. Tomorrow is 31 December.
const NOW = new Date("2026-12-30T05:30:00Z");

const lead = (name: string, over: Partial<TodayLead> = {}): TodayLead => ({
  leadId: `id-${name}`, leadName: name, phone: "+919800000001", email: null, status: "Working", label: "Hot", adName: null, facebookPage: null,
  arrivedAt: "2026-12-20T05:30:00Z", assignedUserId: null, ownerName: "Priya", daysLate: 2, lastActivityAt: null,
  task: { id: `task-${name}`, title: "Call Back", dueAt: "2026-12-28T05:30:00Z", repeatRule: "none" }, ...over,
});
const newLead = (name: string) => lead(name, { status: "New Lead", task: null, daysLate: 0, arrivedAt: "2026-12-30T04:00:00Z" });
const overview = (over: Partial<TodayOverview> = {}): TodayOverview => ({
  calls: [], visits: [], cold: [], callsTotal: over.calls?.length ?? 0, visitsTotal: over.visits?.length ?? 0, coldTotal: over.cold?.length ?? 0,
  hotOpen: 0, sales: 0, timezone: "Asia/Kolkata", isOwner: true, ...over,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const failure = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

let today: TodayOverview;
let answers: Array<Response | Error>;
let saves: Array<[string, string, unknown]>;
let loads: number;
let offline: boolean;

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (data: TodayOverview) => { today = data; render(<TodayPageClient />); await settle(); };
const press = async (name: string | RegExp) => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  answers = []; saves = []; loads = 0; offline = false;
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/today") {
      loads += 1;
      if (offline) throw new TypeError("Failed to fetch");
      return json(today);
    }
    saves.push([init!.method!, url, JSON.parse(String(init!.body))]);
    const answer = answers.shift() ?? json({});
    if (answer instanceof Error) throw answer;
    return answer;
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Today: what it shows", () => {
  it("puts the first call in the main card and the rest below, in the server's order", async () => {
    await show(overview({ calls: [lead("Asha"), lead("Bala", { daysLate: 1 }), newLead("Chitra")] }));
    const main = screen.getByRole("region", { name: "Call first" });
    expect(within(main).getByText("Asha")).toBeInTheDocument();
    expect(within(main).getByText("2 days late")).toBeInTheDocument();
    expect(within(main).getByRole("link", { name: "Call Asha" })).toHaveAttribute("href", "tel:+919800000001");
    expect(screen.getAllByRole("listitem").map((item) => within(item).getAllByRole("button")[0].textContent)).toEqual(["Bala", "Chitra"]);
    expect(screen.getByText("Arrived today")).toBeInTheDocument();
  });

  it("shows visits with their time, quiet leads, and the total behind a capped list", async () => {
    await show(overview({
      calls: [lead("Asha")], callsTotal: 82,
      visits: [lead("Dev", { daysLate: 0, task: { id: "v", title: "Site Visit", dueAt: "2026-12-30T11:00:00Z", repeatRule: "none" } })],
      cold: [lead("Esha", { daysLate: 0, lastActivityAt: "2026-12-24T05:30:00Z" })], coldTotal: 40,
    }));
    expect(screen.getByText("4:30 PM")).toBeInTheDocument();
    expect(screen.getByText("6 days quiet")).toBeInTheDocument();
    expect(screen.getByText(/40 leads with no activity/)).toBeInTheDocument();
    expect(screen.getByText("82")).toBeInTheDocument();
  });

  it("says so when all calls are done, and hides owners from an employee", async () => {
    await show(overview({ isOwner: false, visits: [lead("Dev")] }));
    expect(screen.getByText("All calls done.")).toBeInTheDocument();
    expect(screen.queryByText("Priya")).not.toBeInTheDocument();
  });

  it("offers no Call link without a phone number", async () => {
    await show(overview({ calls: [lead("Asha", { phone: null })] }));
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("No phone number")).toBeInTheDocument();
  });

  it("keeps the list when the connection is lost, and Try again brings it back", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    offline = true;
    await settle(60_000);
    expect(screen.getByRole("alert")).toHaveTextContent("The connection was lost.");
    expect(screen.getByText("Asha")).toBeInTheDocument();
    offline = false;
    await press("Try again");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("refreshes every minute while visible, never while hidden, and shares one refetch for a burst of signals", async () => {
    await show(overview());
    expect(loads).toBe(1);
    await settle(60_000);
    expect(loads).toBe(2);
    for (let index = 0; index < 5; index += 1) act(() => { window.dispatchEvent(new Event(TASKS_CHANGED_EVENT)); });
    await settle(800);
    expect(loads).toBe(4);
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle(300_000);
    expect(loads).toBe(4);
  });
});

describe("Today: what the buttons save", () => {
  it("Call tomorrow moves the open task to 10:00 AM and leaves the status alone", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    today = overview();
    await press("Call tomorrow: Asha");
    expect(saves).toEqual([["PATCH", "/api/leads/id-Asha/tasks/task-Asha", { dueDate: "2026-12-31", dueTime: "10:00" }]]);
    expect(screen.getByRole("status")).toHaveTextContent("Asha: call moved to tomorrow, 10:00 AM.");
    expect(screen.getByText("All calls done.")).toBeInTheDocument();
    await settle(5_000);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("Call tomorrow on a New Lead sets Working with its first task, in one request", async () => {
    await show(overview({ calls: [newLead("Chitra")] }));
    await press("Call tomorrow: Chitra");
    expect(saves).toEqual([["POST", "/api/leads/id-Chitra/tasks", { title: "Call Back", dueDate: "2026-12-31", dueTime: "10:00", status: "Working" }]]);
  });

  it("No answer moves the call to 6:00 PM first, then sets the status", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    await press("No answer: Asha");
    expect(saves).toEqual([
      ["PATCH", "/api/leads/id-Asha/tasks/task-Asha", { dueDate: "2026-12-31", dueTime: "18:00" }],
      ["PATCH", "/api/leads/id-Asha", { status: "Didn't pick the call" }],
    ]);
  });

  it("No answer on a New Lead saves the task and the status together", async () => {
    await show(overview({ calls: [newLead("Chitra")] }));
    await press("No answer: Chitra");
    expect(saves).toEqual([["POST", "/api/leads/id-Chitra/tasks", { title: "Call Back", dueDate: "2026-12-31", dueTime: "18:00", status: "Didn't pick the call" }]]);
  });

  it("Visit booked closes the call, then adds the visit with its status", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    await press("Visit booked: Asha");
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "16:30" } });
    await press("Save visit");
    expect(saves).toEqual([
      ["PATCH", "/api/leads/id-Asha/tasks/task-Asha", { action: "complete" }],
      ["POST", "/api/leads/id-Asha/tasks", { title: "Site Visit", dueDate: "2026-12-31", dueTime: "16:30", status: "Site visit pending" }],
    ]);
  });

  it("refuses a visit time that has passed before anything is saved", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    await press("Visit booked: Asha");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-30" } });
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "10:59" } });
    await press("Save visit");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a time later than now.");
    expect(saves).toEqual([]);
  });

  it("opens the lead instead for a repeating call", async () => {
    await show(overview({ calls: [lead("Asha", { task: { id: "t", title: "Call Back", dueAt: "2026-12-28T05:30:00Z", repeatRule: "weekly" } })] }));
    await press("Visit booked: Asha");
    expect(screen.getByRole("dialog")).toHaveTextContent("Drawer Asha");
    expect(saves).toEqual([]);
  });

  it("moves a missed visit to its new time and offers no call buttons that would rename it", async () => {
    await show(overview({ calls: [lead("Asha", { status: "Site visit pending", task: { id: "v", title: "Site Visit", dueAt: "2026-12-29T05:30:00Z", repeatRule: "none" } })] }));
    expect(screen.queryByRole("button", { name: /Call tomorrow|No answer/ })).not.toBeInTheDocument();
    await press("Visit booked: Asha");
    await press("Save visit");
    expect(saves).toEqual([["PATCH", "/api/leads/id-Asha/tasks/v", { dueDate: "2026-12-31", dueTime: "11:00" }]]);
  });

  it("saves once for a double click", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    const button = screen.getByRole("button", { name: "Call tomorrow: Asha" });
    act(() => { button.click(); button.click(); });
    await settle();
    expect(saves).toHaveLength(1);
  });
});

describe("Today: when a save fails", () => {
  it("retries only the status when the call was already moved, even after the lead left the list", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    answers = [json({}), failure(500, "LEAD_UPDATE_FAILED", "The lead could not be updated.")];
    today = overview();
    await press("No answer: Asha");
    expect(screen.getByRole("alert")).toHaveTextContent("Asha: The next step was saved, but the status was not updated.");
    saves = [];
    await press("Try again");
    expect(saves).toEqual([["PATCH", "/api/leads/id-Asha", { status: "Didn't pick the call" }]]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("retries only the visit when the call was already closed", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    answers = [json({}), new TypeError("Failed to fetch")];
    await press("Visit booked: Asha");
    await press("Save visit");
    expect(screen.getByRole("alert")).toHaveTextContent("The call was marked done, but the visit was not saved.");
    saves = [];
    await press("Try again");
    expect(saves.map(([method, url]) => `${method} ${url}`)).toEqual(["POST /api/leads/id-Asha/tasks"]);
  });

  it("never adds a second task when the server saved the task but not the status", async () => {
    await show(overview({ calls: [newLead("Chitra")] }));
    answers = [failure(500, "STATUS_SAVE_FAILED", "The task was saved, but..."), failure(500, "LEAD_UPDATE_FAILED", "No.")];
    await press("No answer: Chitra");
    await press("Try again");
    expect(screen.getByRole("alert")).toHaveTextContent("The next step was saved, but the status was not updated.");
    await press("Try again");
    expect(saves.map(([method, url]) => `${method} ${url}`)).toEqual(["POST /api/leads/id-Chitra/tasks", "PATCH /api/leads/id-Chitra", "PATCH /api/leads/id-Chitra"]);
  });

  it("shows the server's reason when nothing was saved, and unlocks after the message is closed", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    answers = [failure(500, "TASK_UPDATE_FAILED", "The task could not be rescheduled.")];
    await press("Call tomorrow: Asha");
    expect(screen.getByRole("alert")).toHaveTextContent("Asha: The task could not be rescheduled.");
    expect(screen.getByRole("button", { name: "Call tomorrow: Asha" })).toBeDisabled();
    await press("Close the message about Asha");
    expect(screen.getByRole("button", { name: "Call tomorrow: Asha" })).toBeEnabled();
  });

  it("reloads without offering a retry when a colleague changed the lead first", async () => {
    await show(overview({ calls: [lead("Asha")] }));
    answers = [failure(409, "TASK_ALREADY_CLOSED", "Closed.")];
    today = overview();
    await press("Call tomorrow: Asha");
    expect(loads).toBe(2);
    expect(screen.getByRole("alert")).toHaveTextContent("This lead was changed elsewhere.");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});
