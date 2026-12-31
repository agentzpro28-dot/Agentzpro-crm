import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TASKS_CHANGED_EVENT } from "@/components/task-bell";
import { SiteVisitsPageClient } from "@/features/site-visits/site-visits-page-client";

vi.mock("@/components/task-bell", async (importOriginal) => ({ ...await importOriginal<typeof import("@/components/task-bell")>(), TaskBell: () => null }));

const TASK = "22222222-2222-4222-8222-222222222222";
const visit = (extra: object = {}) => ({ taskId: TASK, dueAt: "2026-12-31T04:00:00Z", open: true, repeats: false, pickupType: "not_needed", driverName: null, driverPhone: null, pickupTime: null, pickupPlace: null, ...extra });
const row = (id: number, leadName: string, extra: object = {}) => ({
  leadId: `11111111-1111-4111-8111-11111111111${id}`, leadName, phone: "+919800000001", email: null, status: "Site visit pending", label: "Hot", adName: null, facebookPage: null,
  assignedUserId: null, ownerName: "Priya", need: "2 BHK", budgetFrom: null, budgetTo: 6_500_000, visit: visit(), result: null, resultAt: null, nextTask: null, ...extra,
});
type Row = ReturnType<typeof row>;
const page = (lists: Partial<Record<"planned" | "waiting" | "undated" | "feedback", Row[]>> = {}, totals: object = {}) => {
  const all = { planned: [], waiting: [], undated: [], feedback: [], ...lists } as Record<string, Row[]>;
  return { ...all, totals: { planned: all.planned.length, waiting: all.waiting.length, undated: all.undated.length, feedback: all.feedback.length, open: 2, today: 1, ...totals }, timezone: "Asia/Kolkata", isOwner: true };
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let shown: unknown;
let readStatus: number;
let saveReply: () => Response | Promise<Response>;
let reads: string[];
let saves: { url: string; body: unknown }[];
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const start = async () => { render(<SiteVisitsPageClient />); await settle(); };

beforeEach(() => {
  shown = page({ waiting: [row(1, "Asha")] });
  readStatus = 200; reads = []; saves = [];
  saveReply = () => json({ saved: true });
  vi.useFakeTimers({ now: new Date("2026-12-31T05:00:00Z") });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "PATCH") { saves.push({ url, body: JSON.parse(String(init.body)) }); return saveReply(); }
    if (url.startsWith("/api/site-visits")) { reads.push(url); return readStatus === 200 ? json(shown) : json({ error: { message: "Site visits could not be loaded." } }, readStatus); }
    if (url.includes("/activities")) return json({ items: [], nextCursor: null });
    if (url.includes("/tasks")) return json({ openTask: null });
    return json({ answers: [] });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the page", () => {
  it("shows each list with its people", async () => {
    shown = page({
      planned: [row(2, "Bala", { visit: visit({ taskId: "b", dueAt: "2027-01-01T10:30:00Z", pickupType: "pickup_booked", driverName: "Ravi", driverPhone: "900", pickupTime: "10:15", pickupPlace: "Metro gate" }) })],
      waiting: [row(1, "Asha")], undated: [row(3, "Chitra", { visit: null, nextTask: { title: "Call Back", dueAt: "2027-01-01T10:30:00Z", repeats: false } })],
      feedback: [row(4, "Dev", { status: "Final call", result: "loved_it", nextTask: { title: "Call Back", dueAt: "2027-01-01T05:30:00Z", repeats: false } })],
    });
    await start();
    expect(screen.getByText("2 planned, 1 today")).toBeInTheDocument();
    const planned = within(screen.getByRole("region", { name: "Planned visits" }));
    expect(planned.getByText("Tomorrow, 4:00 PM")).toBeInTheDocument();
    expect(planned.getByText("2 BHK, ₹65 L")).toBeInTheDocument();
    expect(planned.getByText("10:15 AM, Metro gate, Ravi")).toBeInTheDocument();
    expect(planned.getByText("Opens on the day of the visit.")).toBeInTheDocument();
    expect(planned.queryByRole("button", { name: "Loved it" })).toBeNull();
    expect(planned.queryByRole("button", { name: /Did not come/ })).toBeNull();
    expect(within(screen.getByRole("region", { name: "No date yet" })).getByText(/It is marked done when you set a date/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Feedback received" })).toHaveTextContent("Loved it. Next: Call Back, Tomorrow, 11:00 AM");
  });

  it("says when nothing is planned, and loads more of a long list", async () => {
    shown = page({ waiting: [row(1, "Asha")] }, { waiting: 120 });
    await start();
    expect(screen.getByText("No visits planned.")).toBeInTheDocument();
    fireEvent.click(button("Show more: Waiting for feedback"));
    await settle();
    expect(new URLSearchParams(reads.at(-1)!.split("?")[1]).get("limits")).toBe('{"waiting":100}');
  });

  it("a failed load can be tried again, and a failed refresh keeps the page", async () => {
    readStatus = 500;
    await start();
    expect(screen.getByRole("alert")).toHaveTextContent("Site visits could not be loaded.");
    readStatus = 200;
    fireEvent.click(button("Try again"));
    await settle();
    readStatus = 500;
    await settle(60_000);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(button("Asha")).toBeInTheDocument();
  });
});

describe("how the visit went", () => {
  it("one tap saves it once, also when it is tapped twice, and says what comes next", async () => {
    let finish = () => undefined as void;
    saveReply = () => new Promise((resolve) => { finish = () => resolve(json({ saved: true })); });
    await start();
    fireEvent.click(button("Loved it"));
    fireEvent.click(button("Loved it"));
    await settle();
    expect(saves).toEqual([{ url: "/api/site-visits/11111111-1111-4111-8111-111111111111", body: { action: "result", taskId: TASK, result: "loved_it" } }]);
    expect(button("Price is high")).toBeDisabled();
    shown = page();
    finish();
    await settle();
    expect(screen.getByText("Asha: feedback saved. Next call tomorrow, 11:00 AM.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Waiting for feedback" })).toBeNull();
  });

  it("a refused save says why and shows the new state", async () => {
    saveReply = () => json({ error: { message: "The result of this visit is already recorded." } }, 409);
    await start();
    const before = reads.length;
    fireEvent.click(button("Needs time"));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("Asha: The result of this visit is already recorded.");
    expect(reads.length).toBe(before + 1);
    expect(button("Needs time")).toBeEnabled();
  });

  it("keeps the page when the connection is lost while saving", async () => {
    saveReply = () => { throw new TypeError("offline"); };
    await start();
    fireEvent.click(button("Loved it"));
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("The connection was lost.");
    expect(button("Loved it")).toBeEnabled();
  });

  it.each([["Not suitable", "Not suitable for Asha", "not_suitable", "Call Back"], ["Did not come: Asha", "Asha did not come", "no_show", "Site Visit"]])("%s saves only with a next step", async (name, heading, result, title) => {
    await start();
    fireEvent.click(button(name));
    const dialog = within(screen.getByRole("dialog", { name: heading }));
    expect(saves).toEqual([]);
    fireEvent.change(dialog.getByLabelText("Date"), { target: { value: "2026-12-31" } });
    fireEvent.change(dialog.getByLabelText("Time"), { target: { value: "09:00" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Choose a time later than now.");
    fireEvent.change(dialog.getByLabelText("Date"), { target: { value: "2027-01-02" } });
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await settle();
    expect(saves.map((save) => save.body)).toEqual([{ action: "result", taskId: TASK, result, next: { title, dueDate: "2027-01-02", dueTime: "09:00" } }]);
  });

  it("a visit marked done in Tasks takes only its feedback, also before its planned day", async () => {
    shown = page({ waiting: [row(1, "Asha", { visit: visit({ open: false, dueAt: "2027-01-05T04:00:00Z" }) })] });
    await start();
    expect(screen.getByText("Marked done in Tasks. Only the feedback is missing.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reschedule/ })).toBeNull();
    expect(screen.queryByLabelText("Pickup")).toBeNull();
    expect(button("Loved it")).toBeEnabled();
  });

  it("says that a result ends a repeating visit", async () => {
    shown = page({ waiting: [row(1, "Asha", { visit: visit({ repeats: true }) })] });
    await start();
    expect(screen.getByText("This visit repeats. Saving a result ends the repeat.")).toBeInTheDocument();
  });
});

describe("dates and pickup", () => {
  it("reschedules a visit and sets a missing date", async () => {
    shown = page({ waiting: [row(1, "Asha")], undated: [row(3, "Chitra", { visit: null })] });
    await start();
    for (const name of ["Reschedule Asha", "Set date: Chitra"]) {
      fireEvent.click(button(name));
      fireEvent.click(button("Save visit"));
      await settle();
    }
    const due = { dueDate: "2027-01-01", dueTime: "11:00" };
    expect(saves.map((save) => save.body)).toEqual([{ action: "reschedule", taskId: TASK, due }, { action: "set_date", due }]);
  });

  it("a lead with a repeating task is opened, not changed", async () => {
    shown = page({ undated: [row(3, "Chitra", { visit: null, nextTask: { title: "Call Back", dueAt: "2027-01-01T10:30:00Z", repeats: true } })] });
    await start();
    expect(screen.queryByRole("button", { name: /Set date/ })).toBeNull();
    fireEvent.click(button("Open lead"));
    await settle(100);
    expect(screen.getByRole("dialog", { name: "Chitra" })).toBeInTheDocument();
  });

  it("saves a simple pickup when it is picked", async () => {
    await start();
    fireEvent.change(screen.getByLabelText("Pickup"), { target: { value: "buyer_drives" } });
    await settle();
    expect(saves.map((save) => save.body)).toEqual([{ action: "pickup", taskId: TASK, pickup: { pickupType: "buyer_drives", driverName: null, driverPhone: null, pickupTime: null, pickupPlace: null } }]);
  });

  it("asks before saved driver details are removed", async () => {
    shown = page({ waiting: [row(1, "Asha", { visit: visit({ pickupType: "pickup_booked", driverName: "Ravi" }) })] });
    await start();
    const pickup = screen.getByLabelText("Pickup");
    fireEvent.change(pickup, { target: { value: "not_needed" } });
    await settle();
    expect(saves).toEqual([]);
    fireEvent.click(button("Keep"));
    expect(pickup).toHaveValue("pickup_booked");
    expect(screen.getByText("Ravi")).toBeInTheDocument();
    fireEvent.change(pickup, { target: { value: "buyer_drives" } });
    fireEvent.click(button("Remove"));
    await settle();
    expect(saves.map((save) => save.body)).toEqual([{ action: "pickup", taskId: TASK, pickup: { pickupType: "buyer_drives", driverName: null, driverPhone: null, pickupTime: null, pickupPlace: null } }]);
  });

  it("keeps typed driver details through a refresh and a failed save", async () => {
    await start();
    fireEvent.change(screen.getByLabelText("Pickup"), { target: { value: "pickup_booked" } });
    expect(saves).toEqual([]);
    fireEvent.change(screen.getByLabelText("Driver name"), { target: { value: "Ravi" } });
    act(() => { window.dispatchEvent(new Event(TASKS_CHANGED_EVENT)); });
    await settle(1_000);
    expect(screen.getByLabelText("Driver name")).toHaveValue("Ravi");
    saveReply = () => json({ error: { message: "This could not be saved. Try again." } }, 500);
    fireEvent.click(button("Save pickup"));
    await settle();
    expect(screen.getByLabelText("Driver name")).toHaveValue("Ravi");
    saveReply = () => json({ saved: true });
    fireEvent.click(button("Save pickup"));
    await settle();
    expect(saves.at(-1)?.body).toEqual({ action: "pickup", taskId: TASK, pickup: { pickupType: "pickup_booked", driverName: "Ravi", driverPhone: null, pickupTime: null, pickupPlace: null } });
    expect(screen.queryByLabelText("Driver name")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
