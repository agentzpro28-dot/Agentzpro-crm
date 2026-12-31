// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FINAL_LEAD_STATUSES } from "@/features/leads/lead-options";
import { getTodayOverview } from "@/lib/server/today-service";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), timezone: vi.fn() }));
vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/server/lead-query-service", () => ({ resolveTenantTimezone: mocks.timezone }));

const access = (membershipRole: string) => ({ tenantId: "tenant-a", userId: "user-1", membershipRole }) as never;
const PAYLOAD = { calls: [], visits: [], cold: [], callsTotal: 0, visitsTotal: 0, coldTotal: 0, hotOpen: 2, sales: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.timezone.mockResolvedValue("Asia/Kolkata");
  mocks.rpc.mockResolvedValue({ data: PAYLOAD, error: null });
});

describe("getTodayOverview", () => {
  it("shows the company owner everyone's leads", async () => {
    expect(await getTodayOverview(access("owner"))).toEqual({ ...PAYLOAD, timezone: "Asia/Kolkata", isOwner: true });
    expect(mocks.rpc).toHaveBeenCalledWith("get_today_overview", { p_tenant_id: "tenant-a", p_owner_user_id: null, p_limit: 50 });
  });

  it.each(["employee", "admin"])("pins a member with the role %s to their own leads", async (role) => {
    expect((await getTodayOverview(access(role))).isOwner).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith("get_today_overview", expect.objectContaining({ p_owner_user_id: "user-1" }));
  });

  it("reports a failed read instead of an empty day", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(getTodayOverview(access("owner"))).rejects.toMatchObject({ code: "TODAY_QUERY_FAILED", status: 500 });
  });

  it("the database function leaves out the same final statuses as the app", () => {
    const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "20261231200000_unlabelled_leads.sql"), "utf8");
    const list = /l\.status in \(([^)]*)\) as is_final/.exec(sql)?.[1].match(/'([^']+)'/g)?.map((item) => item.slice(1, -1));
    expect(list?.sort()).toEqual([...FINAL_LEAD_STATUSES].sort());
  });
});
