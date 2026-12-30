import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TasksPageClient } from "@/features/tasks/tasks-page-client";

vi.mock("@/components/task-bell", async (importOriginal) => ({ ...await importOriginal<typeof import("@/components/task-bell")>(), TaskBell: () => null }));

const TASK = {
  id: "t1", leadId: "11111111-1111-4111-8111-111111111111", title: "Call Back", dueAt: "2026-12-30T09:00:00Z", originalDueAt: "2026-12-30T09:00:00Z",
  repeatRule: "none", status: "open", closedAt: null, leadName: "Asha", leadPhone: "+919800000001", ownerUserId: null, ownerName: null, onTime: null, rescheduled: false,
  lead: { status: "Working", facebookPage: "", adName: "", email: null, assignedUserId: null },
};
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let loads = 0;

beforeEach(() => {
  loads = 0;
  vi.useFakeTimers({ now: new Date("2026-12-30T05:30:00Z") });
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/tasks?")) {
      loads += 1;
      return json({ items: [TASK], counts: { overdue: 0, today: loads, upcoming: 0, done: 0, doneOnTime: 0 }, timezone: "Asia/Kolkata", isOwner: true, members: [], page: 1, pageSize: 50 });
    }
    if (url.includes("/activities")) return json({ items: [], nextCursor: null });
    if (url.includes("/tasks")) return json({ openTask: null });
    return json({ answers: [] });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("keeps the cursor in the note box while the list refreshes behind the open lead", async () => {
  render(<TasksPageClient />);
  await settle();
  fireEvent.click(screen.getByText("Asha"));
  await settle(1_000);
  const before = loads;
  const note = screen.getByRole("textbox", { name: /note/i });
  act(() => note.focus());
  await settle(31_000);
  expect(loads).toBeGreaterThan(before);
  expect(note).toHaveFocus();
});
