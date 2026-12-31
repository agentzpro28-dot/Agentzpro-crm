// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ maybeSingle: vi.fn(), eq: vi.fn(), allowed: vi.fn() }));
vi.mock("@/lib/server/ai-env", () => ({ getAiEnv: () => ({ OPENROUTER_API_KEY: "test-key" }) }));
vi.mock("@/lib/server/ai-rate-limit", () => ({ assertAiAllowed: mocks.allowed }));
vi.mock("@/lib/server/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({ from: () => { const query = { select: () => query, eq: (...args: unknown[]) => { mocks.eq(...args); return query; }, maybeSingle: mocks.maybeSingle }; return query; } }),
}));

import { AppError } from "@/lib/server/app-error";
import { readLeadMessage, summariseNote } from "@/lib/server/lead-ai-service";

const context = { tenantId: "tenant-a", userId: "user-a", timezone: "Asia/Kolkata" };
const fetchMock = vi.fn();
const answer = (content: unknown) => fetchMock.mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] })));
const sent = () => JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as { messages: Array<{ content: string }>; provider: unknown; response_format: { json_schema: { schema: { required: string[]; properties: object } } } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date("2026-12-31T09:00:00Z"), toFake: ["Date"] });
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.maybeSingle.mockResolvedValue({ data: { lead_name: "Karthik Raja", lead_phone: "+914424345678", lead_email: "k@x.com" }, error: null });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("summariseNote", () => {
  const read = { key_points: ["Wants a loan"], next_task: "Site Visit", day_kind: "weekday", amount: 0, weekday: "saturday", day: 0, month: 0, time: "11:00" };

  it("suggests a site visit on Saturday at 11:00 for the PDF's test note", async () => {
    answer(read);
    await expect(summariseNote(context, "lead-1", "Wants loan. Site visit Saturday at 11 am")).resolves.toEqual({ keyPoints: ["Wants a loan"], title: "Site Visit", dueDate: "2027-01-02", dueTime: "11:00" });
    expect(mocks.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(sent().provider).toMatchObject({ data_collection: "deny" });
    expect(sent().response_format.json_schema.schema.required).toEqual(Object.keys(sent().response_format.json_schema.schema.properties));
  });

  it("never sends the lead's name, a phone number or an email", async () => {
    answer({ ...read, key_points: ["[NAME] wants a loan", " "] });
    const summary = await summariseNote(context, "lead-1", "Karthik said call 98765.43210, office 44 2434 5678 or k@x.com at 11");
    expect(JSON.stringify(sent().messages)).not.toMatch(/Karthik|98765|2434|k@x/);
    expect(summary.keyPoints).toEqual(["the buyer wants a loan"]);
  });

  it("drops a time the note never gave, and a date when there is no next step", async () => {
    answer(read);
    await expect(summariseNote(context, "lead-1", "Site visit on Saturday")).resolves.toMatchObject({ dueDate: "2027-01-02", dueTime: null });
    answer({ ...read, next_task: "none" });
    await expect(summariseNote(context, "lead-1", "Visited Saturday 11 am")).resolves.toMatchObject({ title: null, dueDate: null, dueTime: null });
  });

  it("another company's lead is not found and nothing reaches the AI", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(summariseNote(context, "lead-x", "note")).rejects.toMatchObject({ status: 404, code: "LEAD_NOT_FOUND" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.allowed).not.toHaveBeenCalled();
  });

  it("over the limit: nothing reaches the AI", async () => {
    mocks.allowed.mockRejectedValue(new AppError("Too many", { status: 429, code: "AI_RATE_LIMITED" }));
    await expect(summariseNote(context, "lead-1", "note")).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["is down", () => fetchMock.mockResolvedValue(new Response("", { status: 503 }))],
    ["cannot be reached", () => fetchMock.mockRejectedValue(new Error("network"))],
    ["suggests a task that is not on the list", () => answer({ ...read, next_task: "Delete all leads" })],
    ["answers something else", () => answer({ hello: 1 })],
  ])("gives one short message when the AI %s", async (_case, arrange) => {
    arrange();
    await expect(summariseNote(context, "lead-1", "note")).rejects.toMatchObject({ status: 503, code: "AI_UNAVAILABLE", message: "AI is not available right now. Try again, or fill it in yourself." });
  });
});

describe("readLeadMessage", () => {
  const read = { name: "Priya Sharma", project: "Karuvi Heights", need: "2 BHK, Tambaram", budget_from: 50, budget_from_unit: "lakh", budget_to: 60, budget_to_unit: "lakh" };
  const message = "Hi, I am Priya Sharma, 98765 43210. Need 2BHK in Tambaram at Karuvi Heights, 50-60 lakhs";

  it("fills every box, with the phone found by our own rules and never sent", async () => {
    answer(read);
    await expect(readLeadMessage(context, message)).resolves.toEqual({ leadName: "Priya Sharma", phone: "98765 43210", morePhones: false, projectName: "Karuvi Heights", need: "2 BHK, Tambaram", budgetFrom: 5_000_000, budgetTo: 6_000_000 });
    expect(sent().messages[1].content).toContain("[PHONE]");
    expect(JSON.stringify(sent().messages)).not.toContain("98765");
  });

  it("throws away what is not in the message", async () => {
    answer({ ...read, name: "John Smith", project: "Dream City", need: "4 BHK", budget_to: 90 });
    await expect(readLeadMessage(context, message)).resolves.toMatchObject({ leadName: null, projectName: null, need: null, budgetFrom: 5_000_000, budgetTo: null });
  });

  it("drops both amounts when they are the wrong way round, and says when there are more numbers", async () => {
    answer({ ...read, budget_from: 60, budget_to: 50 });
    await expect(readLeadMessage(context, `${message} or 9123456780`)).resolves.toMatchObject({ budgetFrom: null, budgetTo: null, phone: "98765 43210", morePhones: true });
  });
});
