import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TASKS_CHANGED_EVENT } from "@/components/task-bell";
import { PipelinePageClient } from "@/features/pipeline/pipeline-page-client";

vi.mock("@/components/task-bell", async (importOriginal) => ({ ...await importOriginal<typeof import("@/components/task-bell")>(), TaskBell: () => null }));

const card = (id: number, leadName: string, status: string, extra: object = {}) => ({
  leadId: `11111111-1111-4111-8111-11111111111${id}`, leadName, phone: "+919800000001", email: null, status, label: "Hot", adName: null, facebookPage: null,
  assignedUserId: null, ownerName: null, need: null, budgetFrom: null, budgetTo: null, ...extra,
});
const ASHA = card(1, "Asha", "New Lead", { need: "2 BHK", budgetFrom: 5_000_000, budgetTo: 7_500_000 });
const BALA = card(2, "Bala", "Final call");
const column = (...cards: ReturnType<typeof card>[]) => ({ count: cards.length, budget: cards.reduce((sum, item) => sum + ((item as { budgetTo: number | null }).budgetTo ?? 0), 0), cards });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let columns: Record<string, unknown>;
let status: number;
let calls: { url: string; method: string; body: unknown }[];
const boards = () => calls.filter((call) => call.url.startsWith("/api/pipeline"));
const writes = () => calls.filter((call) => call.method !== "GET");
const region = (name: string) => screen.getByRole("region", { name });
const dataTransfer = { setData: () => undefined, effectAllowed: "" };
const cardOf = (name: string) => screen.getByRole("button", { name }).closest("li")!;

beforeEach(() => {
  status = 200;
  calls = [];
  columns = { New: column(ASHA), Deciding: column(BALA), Won: column(card(3, "Chitra", "Sale", { budgetTo: 10_000_000 })) };
  vi.useFakeTimers({ now: new Date("2026-12-30T05:30:00Z") });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.startsWith("/api/pipeline")) return status === 200 ? json({ columns, timezone: "Asia/Kolkata", isOwner: true }) : json({ error: { message: "The pipeline could not be loaded." } }, status);
    if (url.includes("/activities")) return json({ items: [], nextCursor: null });
    if (url.includes("/tasks")) return json({ openTask: null });
    if (init?.method === "PATCH") return json({ status: (JSON.parse(String(init.body)) as { status: string }).status });
    return json({ answers: [], details: { need: null, budgetFrom: null, budgetTo: null } });
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the board", () => {
  it("shows every column with its count, budget and cards", async () => {
    render(<PipelinePageClient />);
    expect(screen.getByRole("status", { name: "Loading the pipeline" })).toBeInTheDocument();
    await settle();
    expect(screen.getAllByRole("region").map((item) => item.getAttribute("aria-label"))).toEqual(["New", "Trying to reach", "Details shared", "Site visit", "Deciding", "Won"]);
    expect(within(region("New")).getAllByText("₹75 L")).toHaveLength(2);
    expect(within(region("New")).getByText("2 BHK")).toBeInTheDocument();
    expect(within(region("Deciding")).getByText("Budget not added")).toBeInTheDocument();
    expect(within(region("Site visit")).getByText("No leads here")).toBeInTheDocument();
    expect(within(region("Won")).getByText("Sold")).toBeInTheDocument();
    // Won is not open any more.
    expect(screen.getByText("₹75 L open")).toBeInTheDocument();
  });

  it("asks for lost leads only with the switch, and for more cards per column", async () => {
    columns = { New: { ...column(ASHA), count: 120 }, Lost: column(card(4, "Dev", "Disqualified")) };
    render(<PipelinePageClient />);
    await settle();
    expect(boards()[0].url).not.toContain("lost");
    fireEvent.click(screen.getByRole("checkbox", { name: "Show lost" }));
    await settle();
    expect(boards().at(-1)?.url).toContain("lost=1");
    expect(within(region("Lost")).getByText("Not Interested")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show more in New" }));
    await settle();
    expect(new URLSearchParams(boards().at(-1)!.url.split("?")[1]).get("limits")).toBe('{"New":100}');
  });

  it("does not call the Lost column empty while its leads have not been read", async () => {
    render(<PipelinePageClient />);
    await settle();
    status = 500;
    fireEvent.click(screen.getByRole("checkbox", { name: "Show lost" }));
    await settle();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Lost" })).toBeNull();
  });

  it("a failed load can be tried again, and a failed refresh keeps the board", async () => {
    status = 500;
    render(<PipelinePageClient />);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent("The pipeline could not be loaded.");
    status = 200;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    status = 500;
    await settle(60_000);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(region("New")).toBeInTheDocument();
  });
});

describe("moving a card", () => {
  it("an arrow saves nothing until a note is saved, then the note goes first", async () => {
    render(<PipelinePageClient />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move Asha forward to Didn't pick the call" }));
    await settle(100);
    expect(screen.getByText("Not saved yet. Add a task or a note to save it.")).toBeInTheDocument();
    expect(writes()).toEqual([]);
    fireEvent.change(screen.getByRole("textbox", { name: "Add a note" }), { target: { value: "No answer" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await settle(100);
    expect(writes().map((call) => [call.method, call.url.split("/").at(-1), call.body])).toEqual([
      ["POST", "notes", { body: "No answer" }], ["PATCH", ASHA.leadId, { status: "Didn't pick the call" }],
    ]);
  });

  it("closing the lead without saving leaves everything as it was", async () => {
    render(<PipelinePageClient />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /Move Asha forward/ }));
    await settle(100);
    fireEvent.click(screen.getByRole("button", { name: "Close lead details" }));
    await settle();
    expect(writes()).toEqual([]);
    expect(within(region("New")).getByText("Asha")).toBeInTheDocument();
  });

  it("Won asks first, also when dropped; Cancel opens nothing", async () => {
    render(<PipelinePageClient />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Move Bala forward to Sale" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Mark as Sale?" })).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.dragStart(cardOf("Asha"), { dataTransfer });
    fireEvent.dragOver(region("Won"));
    fireEvent.drop(region("Won"));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Mark as Sale?" })).getByRole("button", { name: "Mark as Sale" }));
    await settle(100);
    expect(screen.getByRole("dialog", { name: "Asha" })).toHaveTextContent("Not saved yet.");
    expect(writes()).toEqual([]);
  });

  it("dropping a card in its own column does nothing", async () => {
    render(<PipelinePageClient />);
    await settle();
    fireEvent.dragStart(cardOf("Asha"), { dataTransfer });
    fireEvent.drop(region("New"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the board does not change under a dragged card, only after it is let go", async () => {
    render(<PipelinePageClient />);
    await settle();
    fireEvent.dragStart(cardOf("Asha"), { dataTransfer });
    columns = { "Site visit": column(card(1, "Asha", "Site visit pending")) };
    act(() => { window.dispatchEvent(new Event(TASKS_CHANGED_EVENT)); });
    await settle(1_000);
    expect(within(region("New")).getByText("Asha")).toBeInTheDocument();
    fireEvent.dragEnd(cardOf("Asha"), { dataTransfer });
    expect(within(region("Site visit")).getByText("Asha")).toBeInTheDocument();
  });
});
