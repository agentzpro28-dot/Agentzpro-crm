// @vitest-environment node
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReminderRow } from "@/lib/server/push-service";

/** The real expo-server-sdk runs here; only the network (fetch) and the database client are replaced. */
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc, from: mocks.from }) }));

type Message = { to: string; title: string; body: string; ttl: number; priority: string; sound: string; channelId: string; tag?: string; data: Record<string, string> };
const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
const PAST = new Date(Date.now() - 86_400_000).toISOString();

const phone = (userId: string, over: Record<string, unknown> = {}) => ({
  tenantId: "t1", userId, token: `ExponentPushToken[${userId}]`, membershipStatus: "active", tenantStatus: "active",
  subscriptionStatus: "active", trialEndsAt: null, currentPeriodEndsAt: FUTURE, isInternal: false, ...over,
});
const lead = (name: string | null, over: Record<string, unknown> = {}) => ({ lead_name: name, lead_source: "facebook", lead_platform: "facebook", assigned_user_id: null, ...over });
const batch = (batchId: string, leads: unknown[], tenantId = "t1") => ({ tenantId, batchId, leads });

let database: { claims: unknown[][]; phones: unknown[]; reminders: unknown[]; receiptPages: string[][]; fail: Set<string> };
let finished: { tenantId: string; batchId: string; status: string }[][];
let deletedTokens: string[][];
let savedReceipts: { ticket_id: string; token: string }[];
let requests: Message[][];

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const okTickets = (messages: Message[]) => answer({ data: messages.map(({ to }) => ({ status: "ok", id: `ticket-${to}` })) });
function readBody(init: RequestInit): unknown {
  return JSON.parse(typeof init.body === "string" ? init.body : gunzipSync(init.body as Uint8Array).toString());
}
/** Expo's answer to each send request. */
function expoAnswers(reply: (messages: Message[], call: number) => Response | Promise<Response>) {
  mocks.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    const messages = readBody(init) as Message[];
    requests.push(messages);
    return reply(messages, requests.length);
  });
}
const loggedCodes = () => vi.mocked(console.error).mock.calls.map(([line]) => (JSON.parse(String(line)) as { code: string }).code);

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.stubEnv("EXPO_ACCESS_TOKEN", "test-access-token");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  database = { claims: [], phones: [], reminders: [], receiptPages: [], fail: new Set() };
  finished = []; deletedTokens = []; savedReceipts = []; requests = [];
  expoAnswers(okTickets);
  mocks.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (database.fail.has(name)) return { data: null, error: { code: "XX000" } };
    if (name === "claim_lead_push_events") return { data: { claimToken: "c1", batches: database.claims.shift() ?? [] }, error: null };
    if (name === "list_mobile_push_recipients") return { data: database.phones.filter((row) => (args.p_tenant_ids as string[]).includes((row as { tenantId: string }).tenantId)), error: null };
    if (name === "list_mobile_push_reminders") return { data: database.reminders.filter((row) => (args.p_notification_ids as string[]).includes((row as { id: string }).id)), error: null };
    if (name === "finish_lead_push_events") finished.push(args.p_results as (typeof finished)[number]);
    return { data: 1, error: null };
  });
  mocks.from.mockImplementation((table: string) => ({
    delete: () => ({ in: async (_column: string, tokens: string[]) => { deletedTokens.push(tokens); return { error: null }; } }),
    upsert: async (rows: typeof savedReceipts) => { if (table === "mobile_push_receipts") savedReceipts.push(...rows); return { error: null }; },
    select: () => {
      const query = { lte: () => query, gt: () => query, order: () => query, limit: async () => ({ data: (database.receiptPages.shift() ?? []).map((ticket_id) => ({ ticket_id })), error: null }) };
      return query;
    },
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const load = () => import("@/lib/server/mobile-push-service");

describe("new-lead pushes", () => {
  it("sends the contract's message: web text, high priority, channel, data, one tag per batch, access token", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [phone("u1")];
    await (await load()).sendNewLeadPushes();
    expect(requests).toEqual([[{
      to: "ExponentPushToken[u1]", title: "New lead: Ravi", body: "Facebook", ttl: 3600, priority: "high", sound: "default",
      channelId: "new-leads", tag: "new-lead:b1", data: { kind: "new_lead", url: "/leads" },
    }]]);
    expect(new Headers((mocks.fetch.mock.calls[0][1] as RequestInit).headers).get("authorization")).toBe("Bearer test-access-token");
    expect(finished).toEqual([[{ tenantId: "t1", batchId: "b1", status: "sent" }]]);
    expect(savedReceipts).toEqual([{ ticket_id: "ticket-ExponentPushToken[u1]", token: "ExponentPushToken[u1]" }]);
  });

  it("sends two notifications for two saves claimed together, and one for three leads saved together", async () => {
    database.claims = [[batch("b1", [lead("Ravi")]), batch("b2", [lead("Priya")]), batch("b3", [lead("C"), lead("B"), lead("A")])]];
    database.phones = [phone("u1")];
    await (await load()).sendNewLeadPushes();
    expect(requests.flat().map(({ title, body, tag }) => [title, body, tag])).toEqual([
      ["New lead: Ravi", "Facebook", "new-lead:b1"], ["New lead: Priya", "Facebook", "new-lead:b2"],
      ["3 new leads arrived", "Latest: C (Facebook)", "new-lead:b3"],
    ]);
  });

  it("leaves out the telecaller who added a call-in lead, per lead", async () => {
    const callIn = lead("Walk-in", { lead_source: "telecaller", lead_platform: "facebook", assigned_user_id: "u1" });
    database.claims = [[batch("b1", [callIn]), batch("b2", [callIn, lead(null)])]];
    database.phones = [phone("u1"), phone("u2")];
    await (await load()).sendNewLeadPushes();
    const sent = requests.flat().map(({ to, title, body }) => [to, title, body]);
    expect(sent).toEqual([
      ["ExponentPushToken[u2]", "New lead: Walk-in", "Telecaller"],
      ["ExponentPushToken[u1]", "New lead: Unnamed Lead", "Facebook"],
      ["ExponentPushToken[u2]", "2 new leads arrived", "Latest: Walk-in (Telecaller)"],
    ]);
  });

  it("still tells a member about a platform lead that is assigned to them", async () => {
    database.claims = [[batch("b1", [lead("Ravi", { assigned_user_id: "u1" })])]];
    database.phones = [phone("u1")];
    await (await load()).sendNewLeadPushes();
    expect(requests.flat()).toHaveLength(1);
  });

  it("sends only to members who may enter the CRM", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [
      phone("blocked", { membershipStatus: "blocked" }), phone("suspended", { tenantStatus: "suspended" }),
      phone("expired", { currentPeriodEndsAt: PAST }), phone("trial-over", { subscriptionStatus: "trialing", trialEndsAt: PAST }),
      phone("unpaid", { subscriptionStatus: "blocked" }), phone("trial", { subscriptionStatus: "trialing", trialEndsAt: FUTURE }),
      phone("internal", { subscriptionStatus: "blocked", isInternal: true }),
    ];
    await (await load()).sendNewLeadPushes();
    expect(requests.flat().map(({ to }) => to)).toEqual(["ExponentPushToken[trial]", "ExponentPushToken[internal]"]);
  });

  it("marks a batch nobody has a phone for as skipped, without calling Expo", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    await (await load()).sendNewLeadPushes();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(finished[0][0].status).toBe("skipped");
  });

  it("without the access token skips the waiting leads, sends nothing and logs once", async () => {
    vi.stubEnv("EXPO_ACCESS_TOKEN", "");
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [phone("u1")];
    const service = await load();
    await service.sendNewLeadPushes();
    await service.sendNewLeadPushes();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(finished).toEqual([[{ tenantId: "t1", batchId: "b1", status: "skipped" }]]);
    expect(loggedCodes()).toEqual(["EXPO_ACCESS_TOKEN_MISSING"]);
  });

  it("splits a company's messages into requests of at most 100", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = Array.from({ length: 250 }, (_, index) => phone(`u${index}`));
    await (await load()).sendNewLeadPushes();
    expect(requests.map((messages) => messages.length).sort((a, b) => b - a)).toEqual([100, 100, 50]);
  });

  it("removes a phone Expo says is gone right away and does not keep a ticket for it", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [phone("u1"), phone("u2")];
    expoAnswers(() => answer({ data: [{ status: "error", message: "gone", details: { error: "DeviceNotRegistered" } }, { status: "ok", id: "k2" }] }));
    await (await load()).sendNewLeadPushes();
    expect(deletedTokens).toEqual([["ExponentPushToken[u1]"]]);
    expect(savedReceipts).toEqual([{ ticket_id: "k2", token: "ExponentPushToken[u2]" }]);
    expect(finished[0][0].status).toBe("sent");
  });

  it.each([["Expo answers 503", () => answer({ errors: [{ code: "X", message: "down" }] }, 503)], ["there is no connection", () => Promise.reject(new TypeError("fetch failed"))]])(
    "puts the batch back when %s, and stops the run", async (_name, reply) => {
      database.claims = [[batch("b1", [lead("Ravi")])], [batch("b2", [lead("Priya")])]];
      database.phones = [phone("u1")];
      expoAnswers(reply);
      await (await load()).sendNewLeadPushes();
      expect(finished).toEqual([[{ tenantId: "t1", batchId: "b1", status: "pending" }]]);
      expect(requests).toHaveLength(1);
    });

  it("gives up on an Expo that never answers and puts the batch back", async () => {
    vi.useFakeTimers();
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [phone("u1")];
    expoAnswers(() => new Promise<Response>(() => undefined));
    const service = await load();
    const run = service.sendNewLeadPushes();
    await vi.advanceTimersByTimeAsync(service.EXPO_REQUEST_TIMEOUT_MS + 1);
    await run;
    expect(finished[0][0].status).toBe("pending");
  });

  it("a hanging Expo never holds back a later run, and nothing waits behind it", async () => {
    vi.useFakeTimers();
    const tenants = Array.from({ length: 8 }, (_, index) => `t${index}`);
    database.claims = [tenants.map((tenantId) => batch(`b-${tenantId}`, [lead("Ravi")], tenantId))];
    database.phones = tenants.map((tenantId) => phone(`u-${tenantId}`, { tenantId }));
    expoAnswers(() => new Promise<Response>(() => undefined));
    const service = await load();
    const run = service.sendNewLeadPushes();
    await vi.advanceTimersByTimeAsync(service.EXPO_REQUEST_TIMEOUT_MS + 1);
    await run;
    // Six requests hang; the other two companies were never handed to the SDK.
    expect(requests).toHaveLength(6);
    expect(finished[0].map(({ status }) => status)).toEqual(tenants.map(() => "pending"));

    requests = [];
    expoAnswers(okTickets);
    database.claims = [[batch("b-next", [lead("Priya")], "t0")]];
    await service.sendNewLeadPushes();
    expect(requests.flat().map(({ title }) => title)).toEqual(["New lead: Priya"]);
    expect(finished[1][0].status).toBe("sent");
  });

  it("does not try again when Expo refuses the access token", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [phone("u1")];
    expoAnswers(() => answer({ errors: [{ code: "UNAUTHORIZED", message: "no" }] }, 401));
    await (await load()).sendNewLeadPushes();
    expect(finished[0][0].status).toBe("skipped");
    expect(loggedCodes()).toContain("SEND_FAILED");
  });

  it("removes another Expo project's key and sends to the rest of the company", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [phone("u1"), phone("foreign")];
    expoAnswers((messages, call) => call === 1
      ? answer({ errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS", message: "mixed", details: { "@agentzpros-team/agentzpro": ["ExponentPushToken[u1]"], "@evil/app": ["ExponentPushToken[foreign]"] } }] }, 400)
      : okTickets(messages));
    await (await load()).sendNewLeadPushes();
    expect(deletedTokens).toEqual([["ExponentPushToken[foreign]"]]);
    expect(requests[1].map(({ to }) => to)).toEqual(["ExponentPushToken[u1]"]);
    expect(finished[0][0].status).toBe("sent");
  });

  it("removes no key when Expo's answer does not name our project", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.phones = [phone("u1")];
    expoAnswers(() => answer({ errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS", message: "mixed", details: { "@a/b": ["ExponentPushToken[u1]"] } }] }, 400));
    await (await load()).sendNewLeadPushes();
    expect(deletedTokens).toEqual([]);
    expect(requests).toHaveLength(1);
  });

  it("sends each company in its own request, so one company's failure never stops another's", async () => {
    database.claims = [[batch("b1", [lead("Ravi")], "t1"), batch("b2", [lead("Priya")], "t2")]];
    database.phones = [phone("u1"), phone("u2", { tenantId: "t2" })];
    expoAnswers((messages) => messages[0].to.includes("u1") ? answer({ errors: [{ code: "X", message: "no" }] }, 400) : okTickets(messages));
    await (await load()).sendNewLeadPushes();
    expect(finished[0].map(({ status }) => status)).toEqual(["skipped", "sent"]);
  });

  it("fails the run when the database cannot be used, and puts a claimed batch back", async () => {
    database.claims = [[batch("b1", [lead("Ravi")])]];
    database.fail.add("list_mobile_push_recipients");
    const service = await load();
    await expect(service.sendNewLeadPushes()).rejects.toThrow("RECIPIENTS_QUERY_FAILED");
    expect(finished[0][0].status).toBe("pending");
    database.fail.add("claim_lead_push_events");
    await expect(service.sendNewLeadPushes()).rejects.toThrow("CLAIM_FAILED");
  });

  it("keeps a very long name far below the 4096-byte limit", async () => {
    database.claims = [[batch("b1", [lead("😀".repeat(5000)), lead("B")])]];
    database.phones = [phone("u1")];
    await (await load()).sendNewLeadPushes();
    expect(Buffer.byteLength(JSON.stringify(requests[0][0]))).toBeLessThan(4096);
  });
});

describe("task reminder pushes", () => {
  const row = (id: string, userId: string, kind: string): ReminderRow => ({ id, tenant_id: "t1", user_id: userId, task_id: "k", lead_id: "l", kind });
  const details = (id: string, userId: string, kind: string, over = {}) => ({ id, tenantId: "t1", userId, kind, title: "Call back", leadName: "Ravi", ...over });

  it("sends the web's words with the reminder's id, only to its own member", async () => {
    database.phones = [phone("u1"), phone("u2")];
    database.reminders = [details("n1", "u1", "due_soon"), details("n2", "u1", "due_now", { title: null, leadName: null })];
    await (await load()).sendMobileReminderPushes([row("n1", "u1", "due_soon"), row("n2", "u1", "due_now")]);
    const common = { to: "ExponentPushToken[u1]", priority: "high", sound: "default", channelId: "task-reminders" };
    expect(requests).toEqual([[
      { ...common, title: "Follow up with Ravi in 15 min", body: "Call back", ttl: 900, data: { kind: "due_soon", url: "/tasks", notificationId: "n1" } },
      { ...common, title: "Follow up with this lead now", body: "Task", ttl: 3600, data: { kind: "due_now", url: "/tasks", notificationId: "n2" } },
    ]]);
  });

  it("does nothing, not even a database read, without reminders or without the access token", async () => {
    const service = await load();
    await service.sendMobileReminderPushes([]);
    vi.stubEnv("EXPO_ACCESS_TOKEN", "");
    await service.sendMobileReminderPushes([row("n1", "u1", "due_now")]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["list_mobile_push_recipients", "list_mobile_push_reminders"])("never throws when %s fails", async (name) => {
    database.phones = [phone("u1")];
    database.fail.add(name);
    await expect((await load()).sendMobileReminderPushes([row("n1", "u1", "due_now")])).resolves.toBeUndefined();
    expect(loggedCodes()).toContain("REMINDER_PUSH_FAILED");
  });
});

describe("receipts", () => {
  it("removes gone phones, logs delivery problems, and leaves tickets Expo has no answer for", async () => {
    database.receiptPages = [["r1", "r2", "r3", "r4"]];
    mocks.fetch.mockResolvedValue(answer({ data: {
      r1: { status: "ok" }, r2: { status: "error", message: "x", details: { error: "DeviceNotRegistered" } }, r3: { status: "error", message: "x", details: { error: "InvalidCredentials" } },
    } }));
    await (await load()).checkMobilePushReceipts();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("finish_mobile_push_receipts", { p_handled: ["r1", "r2", "r3"], p_unregistered: ["r2"] });
    expect(JSON.parse(String(vi.mocked(console.error).mock.calls[0][0]))).toMatchObject({ code: "DELIVERY_FAILED", error: "InvalidCredentials", count: 1 });
  });

  it("keeps the tickets when Expo cannot be reached", async () => {
    database.receiptPages = [["r1"]];
    mocks.fetch.mockRejectedValue(new TypeError("fetch failed"));
    await (await load()).checkMobilePushReceipts();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(loggedCodes()).toEqual(["RECEIPTS_FAILED"]);
  });
});
