// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetaClient } from "@/lib/server/meta-client";
import { MetaTokenHealthService } from "@/lib/server/meta-token-health-service";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";

vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/lib/server/token-crypto", () => ({ decryptToken: () => "user-token" }));
vi.mock("@/lib/server/env", () => ({ getMetaEnv: vi.fn() }));

const connection = {
  id: "connection-1",
  tenant_id: "tenant-1",
  connection_status: "active",
  user_token_status: "active",
  long_lived_user_access_token_encrypted: "ciphertext",
};
const update = vi.fn();

// Chainable stand-in for the Supabase builder: the batch read ends in .limit(); each write is
// update().eq().neq() awaited directly.
function mockSupabase(): void {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "neq", "order", "eq"]) builder[method] = vi.fn(() => builder);
  builder.limit = vi.fn().mockResolvedValue({ data: [connection], error: null });
  builder.update = vi.fn((values: unknown) => { update(values); return builder; });
  builder.then = (onFulfilled: (value: { error: null }) => unknown) => Promise.resolve({ error: null }).then(onFulfilled);
  vi.mocked(getSupabaseAdminClient).mockReturnValue({ from: vi.fn(() => builder) } as unknown as ReturnType<typeof getSupabaseAdminClient>);
}

beforeEach(() => {
  mockSupabase();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); update.mockReset(); });

describe("MetaTokenHealthService", () => {
  it("keeps a valid connection active when Meta's 90-day data access date has passed, and saves the date", async () => {
    vi.spyOn(MetaClient.prototype, "inspectUserToken").mockResolvedValue({
      status: "active",
      metaUserId: "meta-user",
      grantedPermissions: ["leads_retrieval"],
      userTokenExpiresAt: null,
      dataAccessExpiresAt: "2020-01-01T00:00:00.000Z",
    });

    await expect(new MetaTokenHealthService().revalidateActiveConnections()).resolves.toEqual({ checked: 1, healthy: 1, flagged: 0, indeterminate: 0 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      connection_status: "active",
      user_token_status: "active",
      data_access_expires_at: "2020-01-01T00:00:00.000Z",
    }));
  });

  it("still flags a token Meta reports as invalid", async () => {
    vi.spyOn(MetaClient.prototype, "inspectUserToken").mockResolvedValue({ status: "invalid" });

    await expect(new MetaTokenHealthService().revalidateActiveConnections()).resolves.toEqual({ checked: 1, healthy: 0, flagged: 1, indeterminate: 0 });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ connection_status: "reauthorization_required", user_token_status: "invalid" }));
  });
});
