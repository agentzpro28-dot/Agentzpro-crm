// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { getPipelineBoard } from "@/lib/server/pipeline-service";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), timezone: vi.fn() }));
vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/server/lead-query-service", () => ({ resolveTenantTimezone: mocks.timezone }));

const access = (membershipRole: string) => ({ tenantId: "tenant-a", userId: "user-1", membershipRole }) as never;
const COLUMNS = { New: { count: 1, budget: 5, cards: [] } };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.timezone.mockResolvedValue("Asia/Kolkata");
  mocks.rpc.mockResolvedValue({ data: COLUMNS, error: null });
});

it("shows the company owner everyone's leads", async () => {
  expect(await getPipelineBoard(access("owner"), { includeLost: true, limits: { New: 100 } })).toEqual({ columns: COLUMNS, timezone: "Asia/Kolkata", isOwner: true });
  expect(mocks.rpc).toHaveBeenCalledWith("get_pipeline_board", { p_tenant_id: "tenant-a", p_owner_user_id: null, p_include_lost: true, p_limits: { New: 100 } });
});

it.each(["employee", "admin"])("pins a member with the role %s to their own leads", async (role) => {
  expect((await getPipelineBoard(access(role), { includeLost: false, limits: {} })).isOwner).toBe(false);
  expect(mocks.rpc).toHaveBeenCalledWith("get_pipeline_board", expect.objectContaining({ p_owner_user_id: "user-1" }));
});

it("reports a failed read instead of an empty board", async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
  await expect(getPipelineBoard(access("owner"), { includeLost: false, limits: {} })).rejects.toMatchObject({ code: "PIPELINE_QUERY_FAILED", status: 500 });
});
