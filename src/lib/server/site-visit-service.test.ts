// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeSiteVisit, getSiteVisits } from "@/lib/server/site-visit-service";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), timezone: vi.fn() }));
vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/server/lead-query-service", () => ({ resolveTenantTimezone: mocks.timezone }));

const access = (membershipRole = "employee") => ({ tenantId: "tenant-a", userId: "user-1", membershipRole }) as never;
const IDS = { p_tenant_id: "tenant-a", p_lead_id: "lead-1", p_actor_user_id: "user-1" };
const DUE = { dueDate: "2027-01-02", dueTime: "16:00" };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-31T05:00:00Z"), toFake: ["Date"] });
  vi.clearAllMocks();
  mocks.timezone.mockResolvedValue("Asia/Kolkata");
  mocks.rpc.mockResolvedValue({ data: null, error: null });
});
afterEach(() => vi.useRealTimers());

describe("getSiteVisits", () => {
  it("passes the member, not a role: the database works out what they may see", async () => {
    mocks.rpc.mockResolvedValue({ data: { planned: [] }, error: null });
    expect(await getSiteVisits(access(), { planned: 100 })).toEqual({ planned: [], timezone: "Asia/Kolkata", isOwner: false });
    expect(mocks.rpc).toHaveBeenCalledWith("get_site_visits", { p_tenant_id: "tenant-a", p_actor_user_id: "user-1", p_limits: { planned: 100 } });
    expect((await getSiteVisits(access("owner"), {})).isOwner).toBe(true);
  });

  it("reports a failed read instead of an empty page", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "57014" } });
    await expect(getSiteVisits(access(), {})).rejects.toMatchObject({ status: 500, code: "SITE_VISITS_QUERY_FAILED" });
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    await expect(getSiteVisits(access(), {})).rejects.toMatchObject({ status: 403 });
  });
});

describe("changeSiteVisit", () => {
  it("saves a fixed result without a status or a next task from the browser", async () => {
    await changeSiteVisit(access(), "lead-1", { action: "result", taskId: "task-1", result: "loved_it" });
    expect(mocks.rpc).toHaveBeenCalledWith("record_site_visit_result", { ...IDS, p_task_id: "task-1", p_result: "loved_it", p_next_title: null, p_next_due_at: null });
  });

  it("reads dates on the company clock", async () => {
    await changeSiteVisit(access(), "lead-1", { action: "result", taskId: "task-1", result: "no_show", next: { title: "Site Visit", ...DUE } });
    expect(mocks.rpc).toHaveBeenLastCalledWith("record_site_visit_result", expect.objectContaining({ p_next_title: "Site Visit", p_next_due_at: "2027-01-02T10:30:00.000Z" }));
    await changeSiteVisit(access(), "lead-1", { action: "reschedule", taskId: "task-1", due: DUE });
    expect(mocks.rpc).toHaveBeenLastCalledWith("reschedule_site_visit", { ...IDS, p_task_id: "task-1", p_due_at: "2027-01-02T10:30:00.000Z" });
    mocks.timezone.mockResolvedValue("America/New_York");
    await changeSiteVisit(access(), "lead-1", { action: "set_date", due: DUE });
    expect(mocks.rpc).toHaveBeenLastCalledWith("set_site_visit_date", { ...IDS, p_due_at: "2027-01-02T21:00:00.000Z" });
  });

  it("saves pickup details", async () => {
    await changeSiteVisit(access(), "lead-1", { action: "pickup", taskId: "task-1", pickup: { pickupType: "pickup_booked", driverName: "Ravi", driverPhone: "900", pickupTime: "10:15", pickupPlace: "Gate" } });
    expect(mocks.rpc).toHaveBeenCalledWith("save_site_visit_pickup", { ...IDS, p_task_id: "task-1", p_pickup_type: "pickup_booked", p_driver_name: "Ravi", p_driver_phone: "900", p_pickup_time: "10:15", p_pickup_place: "Gate" });
  });

  it("refuses a time that has passed before asking the database", async () => {
    await expect(changeSiteVisit(access(), "lead-1", { action: "set_date", due: { dueDate: "2026-12-31", dueTime: "10:00" } })).rejects.toMatchObject({ status: 422, code: "DUE_IN_PAST" });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["SV404", 404, "SITE_VISIT_NOT_FOUND"], ["SV001", 409, "SITE_VISIT_RECORDED"], ["SV002", 409, "LEAD_CLOSED"], ["SV003", 409, "SITE_VISIT_TOO_EARLY"],
    ["SV004", 409, "OPEN_TASK_EXISTS"], ["23505", 409, "OPEN_TASK_EXISTS"], ["SV005", 409, "SITE_VISIT_EXISTS"], ["SV006", 409, "REPEATING_TASK_OPEN"],
    ["SV007", 409, "SITE_VISIT_CLOSED"], ["55000", 409, "SITE_VISIT_CLOSED"], ["42501", 403, "SITE_VISIT_FORBIDDEN"], ["22023", 400, "INVALID_REQUEST"],
    ["23514", 400, "INVALID_REQUEST"], ["40001", 500, "SITE_VISIT_SAVE_FAILED"],
  ])("answers database code %s with %i %s and never the database's own words", async (code, status, appCode) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "secret detail" } });
    const failure = await changeSiteVisit(access(), "lead-1", { action: "result", taskId: "task-1", result: "loved_it" }).catch((error) => error);
    expect(failure).toMatchObject({ status, code: appCode });
    expect(failure.message).not.toContain("secret");
  });
});
