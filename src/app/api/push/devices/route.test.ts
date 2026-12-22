// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, POST } from "@/app/api/push/devices/route";
import { POST as STATUS } from "@/app/api/push/devices/status/route";
import { AppError } from "@/lib/server/app-error";

const TOKEN = "ExponentPushToken[abc123]";
const mocks = vi.hoisted(() => ({ context: vi.fn(), upsert: vi.fn(), remove: vi.fn(), find: vi.fn() }));
vi.mock("@/lib/server/tenant-context", () => ({ resolveTenantRequestContext: mocks.context }));
vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ from: (table: string) => {
  const filters: Record<string, string> = {};
  const removal = { eq: (column: string, value: string) => { filters[column] = value; return removal; }, then: (resolve: (value: unknown) => void) => resolve(mocks.remove(table, filters)) };
  return {
    upsert: (row: unknown, options: unknown) => mocks.upsert(table, row, options),
    delete: () => removal,
    select: () => ({ eq: (_column: string, value: string) => ({ maybeSingle: () => mocks.find(table, value) }) }),
  };
} }) }));

const request = (method: string, body: unknown) => new Request("http://localhost/api/push/devices", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.context.mockResolvedValue({ tenantId: "t", userId: "u" });
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.remove.mockReturnValue({ error: null });
  mocks.find.mockResolvedValue({ data: null, error: null });
});

describe("/api/push/devices", () => {
  it.each([TOKEN, "ExpoPushToken[abc]", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"])("saves %s for the signed-in member, moving it from whoever held it", async (token) => {
    const response = await POST(request("POST", { token, platform: "android" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(mocks.upsert).toHaveBeenCalledWith("mobile_push_tokens", { tenant_id: "t", user_id: "u", token, platform: "android" }, { onConflict: "token" });
  });

  it.each([
    { token: "https://evil.example.com", platform: "android" }, { token: `ExponentPushToken[${"a".repeat(200)}]`, platform: "android" },
    { token: "ExponentPushToken[a\u0000b]", platform: "android" }, { token: TOKEN, platform: "web" }, { token: TOKEN }, { token: TOKEN, platform: "ios", userId: "someone-else" },
  ])("refuses %j", async (body) => {
    const response = await POST(request("POST", body));
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe("Request data is invalid.");
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("removes only this member's own row", async () => {
    const response = await DELETE(request("DELETE", { token: TOKEN }));
    expect(await response.json()).toEqual({ ok: true });
    expect(mocks.remove).toHaveBeenCalledWith("mobile_push_tokens", { tenant_id: "t", user_id: "u", token: TOKEN });
  });

  it.each([[{ id: "x" }, true], [null, false]])("answers whether the key is saved (%j)", async (data, registered) => {
    mocks.find.mockResolvedValue({ data, error: null });
    const response = await STATUS(request("POST", { token: TOKEN }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ registered });
  });

  it("answers 401 to all three without a sign-in, and touches nothing", async () => {
    mocks.context.mockRejectedValue(new AppError("Authentication is required.", { status: 401, code: "UNAUTHENTICATED" }));
    const answers = await Promise.all([POST(request("POST", { token: TOKEN, platform: "ios" })), DELETE(request("DELETE", { token: TOKEN })), STATUS(request("POST", { token: TOKEN }))]);
    expect(answers.map(({ status }) => status)).toEqual([401, 401, 401]);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.find).not.toHaveBeenCalled();
  });

  it("answers 500 with a plain message when the database fails", async () => {
    mocks.upsert.mockResolvedValue({ error: { code: "XX000" } });
    mocks.find.mockResolvedValue({ data: null, error: { code: "XX000" } });
    const save = await POST(request("POST", { token: TOKEN, platform: "ios" }));
    expect(save.status).toBe(500);
    expect((await save.json()).error.message).toBe("Notifications could not be enabled.");
    expect((await STATUS(request("POST", { token: TOKEN }))).status).toBe(500);
  });
});
