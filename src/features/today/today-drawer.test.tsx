import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TASKS_CHANGED_EVENT } from "@/components/task-bell";
import { TodayPageClient } from "@/features/today/today-page-client";

vi.mock("@/components/task-bell", async (importOriginal) => ({ ...await importOriginal<typeof import("@/components/task-bell")>(), TaskBell: () => null }));

const LEAD = {
  leadId: "11111111-1111-4111-8111-111111111111", leadName: "Asha", phone: "+919800000001", email: null, status: "Working", label: "Hot", adName: null,
  facebookPage: null, arrivedAt: "2026-12-20T05:30:00Z", assignedUserId: null, ownerName: "Priya", daysLate: 2, lastActivityAt: null, task: null,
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
    if (url === "/api/today") {
      loads += 1;
      return json({ calls: [LEAD], visits: [], cold: [], callsTotal: 1, visitsTotal: 0, coldTotal: 0, hotOpen: loads, sales: 0, timezone: "Asia/Kolkata", isOwner: true });
    }
    if (url.includes("/activities")) return json({ items: [], nextCursor: null });
    if (url.includes("/tasks")) return json({ openTask: null });
    return json({ answers: [] });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("keeps the cursor in the note box while the page refreshes behind the open lead", async () => {
  render(<TodayPageClient />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Open lead" }));
  await settle(100);
  const loadsAfterOpening = loads;
  await settle(1_000);
  expect(loads).toBe(loadsAfterOpening);
  const note = screen.getByRole("textbox", { name: /note/i });
  act(() => note.focus());
  act(() => { window.dispatchEvent(new Event(TASKS_CHANGED_EVENT)); });
  await settle(1_000);
  await settle(60_000);
  expect(loads).toBeGreaterThanOrEqual(loadsAfterOpening + 2);
  expect(note).toHaveFocus();
});
