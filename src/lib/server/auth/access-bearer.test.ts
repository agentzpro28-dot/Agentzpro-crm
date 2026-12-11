import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginState } from "@/lib/server/auth/login-state";

/**
 * Runs the real access checks with the real session check, so the same request header is judged by both: the CRM
 * routes (and Profile) accept the phone app's token, billing never does.
 */

const PHONE_USER = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  authorization: null as string | null,
  cookieGetClaims: vi.fn(),
  tokenGetClaims: vi.fn(),
  resolveLoginState: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(mocks.authorization === null ? {} : { authorization: mocks.authorization }),
}));
vi.mock("@/lib/server/auth/supabase-auth-client", () => ({
  createAuthClient: async () => ({ auth: { getClaims: mocks.cookieGetClaims } }),
}));
vi.mock("@/lib/server/auth/login-state", () => ({ resolveLoginState: mocks.resolveLoginState }));
vi.mock("@/lib/server/env", () => ({
  getSupabaseEnv: () => ({
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "publishable-key-for-tests",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests",
  }),
}));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/supabase-js")>()),
  createClient: () => ({ auth: { getClaims: mocks.tokenGetClaims } }),
}));

const { requireCrmAccess, requireBillingMember } = await import("@/lib/server/auth/access");

function segment(value: unknown): string {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

const PHONE_TOKEN = `${segment({ alg: "ES256", kid: "key-1", typ: "JWT" })}.${segment({ sub: PHONE_USER, exp: 4102444800 })}.${segment("signature")}`;

const READY: LoginState = {
  status: "ready",
  tenantId: "10000000-0000-0000-0000-000000000001",
  tenantName: "Phone Co",
  fullName: "Phone Person",
  membershipRole: "owner",
  membershipStatus: "active",
  tenantStatus: "active",
  timezone: "Asia/Kolkata",
  subscriptionStatus: "trialing",
  trialEndsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  currentPeriodEndsAt: null,
  isInternal: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorization = `Bearer ${PHONE_TOKEN}`;
  // The phone sends no cookie.
  mocks.cookieGetClaims.mockResolvedValue({ data: null, error: null });
  mocks.tokenGetClaims.mockResolvedValue({ data: { claims: { sub: PHONE_USER } }, error: null });
  mocks.resolveLoginState.mockResolvedValue(READY);
});

describe("the phone app's bearer token, with no cookie", () => {
  it("passes the CRM access check", async () => {
    await expect(requireCrmAccess()).resolves.toMatchObject({ userId: PHONE_USER, tenantName: "Phone Co" });
    expect(mocks.tokenGetClaims).toHaveBeenCalledWith(PHONE_TOKEN);
  });

  it("is still refused by billing (401): billing reads only the web session", async () => {
    await expect(requireBillingMember()).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(mocks.tokenGetClaims).not.toHaveBeenCalled();
    expect(mocks.resolveLoginState).not.toHaveBeenCalled();
  });
});
