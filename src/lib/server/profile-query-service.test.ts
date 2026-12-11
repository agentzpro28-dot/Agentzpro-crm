import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";

const requireCrmAccess = vi.fn();
const getUser = vi.fn();
const maybeSingle = vi.fn();
const mocks = vi.hoisted(() => ({
  authorization: null as string | null,
  bearerGetUser: vi.fn(),
  bearerMaybeSingle: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@/lib/server/auth/access", () => ({ requireCrmAccess }));
// The request's headers: none by default (a web request), or the phone app's Authorization header.
vi.mock("next/headers", () => ({
  headers: async () => new Headers(mocks.authorization === null ? {} : { authorization: mocks.authorization }),
}));
vi.mock("@/lib/server/auth/supabase-auth-client", () => ({
  createAuthClient: async () => ({
    auth: { getUser },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle })),
      })),
    })),
  }),
}));
vi.mock("@/lib/server/env", () => ({
  getSupabaseEnv: () => ({
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "publishable-key-for-tests",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests",
  }),
}));
// Only createClient (the phone app's token client) is replaced; the real error classes stay in use.
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/supabase-js")>()),
  createClient: mocks.createClient,
}));

const { getCurrentProfileDetails } = await import("@/lib/server/profile-query-service");

function segment(value: unknown): string {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

const PHONE_TOKEN = `${segment({ alg: "ES256", kid: "key-1", typ: "JWT" })}.${segment({ sub: "user-1" })}.${segment("signature")}`;

describe("getCurrentProfileDetails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authorization = null;
    requireCrmAccess.mockResolvedValue({
      userId: "user-1",
      tenantId: "tenant-1",
      tenantName: "AgentzPro Realty",
      fullName: "Nithish Kumar",
    });
    getUser.mockResolvedValue({
      data: { user: { id: "user-1", email: "nithish@example.com" } },
      error: null,
    });
    maybeSingle.mockResolvedValue({
      data: {
        user_id: "user-1",
        full_name: "Nithish Kumar",
        phone_number: "919876543210",
        professional_role: "Real Estate Agent",
      },
      error: null,
    });
    mocks.createClient.mockImplementation(() => ({
      auth: { getUser: mocks.bearerGetUser },
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({ maybeSingle: mocks.bearerMaybeSingle })),
        })),
      })),
    }));
    mocks.bearerGetUser.mockResolvedValue({
      data: { user: { id: "user-1", email: "nithish@example.com" } },
      error: null,
    });
    mocks.bearerMaybeSingle.mockResolvedValue({
      data: {
        user_id: "user-1",
        full_name: "Nithish Kumar",
        phone_number: "919876543210",
        professional_role: "Real Estate Agent",
      },
      error: null,
    });
  });

  it("returns only the five approved profile fields", async () => {
    await expect(getCurrentProfileDetails()).resolves.toEqual({
      fullName: "Nithish Kumar",
      phoneNumber: "919876543210",
      emailAddress: "nithish@example.com",
      companyName: "AgentzPro Realty",
      professionalRole: "Real Estate Agent",
    });
  });

  it("rejects an authenticated user mismatch", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "user-2", email: "other@example.com" } }, error: null });

    await expect(getCurrentProfileDetails()).rejects.toMatchObject({
      status: 401,
      code: "PROFILE_AUTHENTICATION_FAILED",
    });
  });

  it("returns a retryable error when the profile query fails", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: "database unavailable" } });

    await expect(getCurrentProfileDetails()).rejects.toMatchObject({
      status: 500,
      code: "PROFILE_LOAD_FAILED",
      retryable: true,
    });
  });

  it("on the web, reads the user from the cookie session exactly as before", async () => {
    await getCurrentProfileDetails();

    expect(getUser).toHaveBeenCalledWith();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("on the web, still answers 401 when Supabase Auth cannot be reached (the web's message is unchanged)", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError("fetch failed", 0) });

    await expect(getCurrentProfileDetails()).rejects.toMatchObject({ status: 401, code: "PROFILE_AUTHENTICATION_FAILED" });
  });

  describe("with the phone app's bearer token", () => {
    beforeEach(() => {
      mocks.authorization = `Bearer ${PHONE_TOKEN}`;
    });

    it("reads the profile and checks exactly that token with Supabase Auth, never the cookie session", async () => {
      await expect(getCurrentProfileDetails()).resolves.toEqual({
        fullName: "Nithish Kumar",
        phoneNumber: "919876543210",
        emailAddress: "nithish@example.com",
        companyName: "AgentzPro Realty",
        professionalRole: "Real Estate Agent",
      });

      expect(mocks.bearerGetUser).toHaveBeenCalledWith(PHONE_TOKEN);
      expect(getUser).not.toHaveBeenCalled();
      expect(maybeSingle).not.toHaveBeenCalled();
    });

    it("answers 401 when Supabase Auth rejects the token", async () => {
      mocks.bearerGetUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("Session not found", 403, "session_not_found") });

      await expect(getCurrentProfileDetails()).rejects.toMatchObject({ status: 401, code: "PROFILE_AUTHENTICATION_FAILED" });
    });

    it("answers 503 (try again), not a sign-out, when Supabase Auth cannot be reached", async () => {
      mocks.bearerGetUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError("fetch failed", 0) });

      await expect(getCurrentProfileDetails()).rejects.toMatchObject({ status: 503, code: "AUTH_UNAVAILABLE", retryable: true });
    });

    it("rejects a token whose user is not the one the access check verified", async () => {
      mocks.bearerGetUser.mockResolvedValue({ data: { user: { id: "user-2", email: "other@example.com" } }, error: null });

      await expect(getCurrentProfileDetails()).rejects.toMatchObject({ status: 401, code: "PROFILE_AUTHENTICATION_FAILED" });
    });
  });
});
