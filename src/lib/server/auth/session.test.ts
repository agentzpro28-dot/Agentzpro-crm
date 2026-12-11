import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthApiError, AuthInvalidJwtError, AuthRetryableFetchError } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => {
  const tokenGetClaims = vi.fn();
  return {
    authorization: null as string | null,
    cookieGetClaims: vi.fn(),
    tokenGetClaims,
    createClient: vi.fn<(url: string, key: string, options: unknown) => { auth: { getClaims: typeof tokenGetClaims } }>(() => ({
      auth: { getClaims: tokenGetClaims },
    })),
  };
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers(mocks.authorization === null ? {} : { authorization: mocks.authorization }),
}));
vi.mock("@/lib/server/auth/supabase-auth-client", () => ({
  createAuthClient: async () => ({ auth: { getClaims: mocks.cookieGetClaims } }),
}));
vi.mock("@/lib/server/env", () => ({
  getSupabaseEnv: () => ({
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "publishable-key-for-tests",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests",
  }),
}));
// Only createClient is replaced; the real error classes and isAuthRetryableFetchError stay in use.
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/supabase-js")>()),
  createClient: mocks.createClient,
}));

const { verifySession, readRequestBearer } = await import("@/lib/server/auth/session");

const APP_USER = "11111111-1111-4111-8111-111111111111";
const COOKIE_USER = "22222222-2222-4222-8222-222222222222";

function segment(value: unknown): string {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

function token(header: unknown = { alg: "ES256", kid: "key-1", typ: "JWT" }, payload: unknown = { sub: APP_USER, exp: 4102444800 }): string {
  return `${segment(header)}.${segment(payload)}.${segment("signature")}`;
}

function claimsFor(sub: unknown) {
  return { data: { claims: { sub }, header: {}, signature: new Uint8Array() }, error: null };
}

beforeEach(() => {
  mocks.authorization = null;
  mocks.cookieGetClaims.mockReset().mockResolvedValue(claimsFor(COOKIE_USER));
  mocks.tokenGetClaims.mockReset().mockResolvedValue(claimsFor(APP_USER));
});

describe("verifySession on the web session (default source)", () => {
  it("reads only the cookie session, even when a Bearer header is sent", async () => {
    mocks.authorization = `Bearer ${token()}`;

    await expect(verifySession()).resolves.toEqual({ userId: COOKIE_USER });
    expect(mocks.cookieGetClaims).toHaveBeenCalledWith();
    expect(mocks.tokenGetClaims).not.toHaveBeenCalled();
  });

  it("returns null when there is no cookie session", async () => {
    mocks.cookieGetClaims.mockResolvedValue({ data: null, error: null });

    await expect(verifySession()).resolves.toBeNull();
  });
});

describe('verifySession("cookie-or-bearer")', () => {
  it("uses the cookie session when no Authorization header is sent", async () => {
    await expect(verifySession("cookie-or-bearer")).resolves.toEqual({ userId: COOKIE_USER });
    expect(mocks.cookieGetClaims).toHaveBeenCalledWith();
    expect(mocks.tokenGetClaims).not.toHaveBeenCalled();
  });

  it("ignores a non-Bearer scheme and keeps the cookie session", async () => {
    mocks.authorization = "Basic dXNlcjpwYXNz";

    await expect(verifySession("cookie-or-bearer")).resolves.toEqual({ userId: COOKIE_USER });
    expect(mocks.tokenGetClaims).not.toHaveBeenCalled();
  });

  it("verifies exactly the bearer token and never reads the cookie session", async () => {
    const accessToken = token();
    mocks.authorization = `Bearer ${accessToken}`;

    await expect(verifySession("cookie-or-bearer")).resolves.toEqual({ userId: APP_USER });
    expect(mocks.tokenGetClaims).toHaveBeenCalledTimes(1);
    expect(mocks.tokenGetClaims).toHaveBeenCalledWith(accessToken);
    expect(mocks.cookieGetClaims).not.toHaveBeenCalled();
  });

  it("accepts the scheme in any letter case", async () => {
    const accessToken = token();
    mocks.authorization = `bearer ${accessToken}`;

    await expect(verifySession("cookie-or-bearer")).resolves.toEqual({ userId: APP_USER });
    expect(mocks.tokenGetClaims).toHaveBeenCalledWith(accessToken);
  });

  it.each([
    ["no token", "Bearer"],
    ["an empty token", "Bearer "],
    ["two parts", `Bearer ${segment({ alg: "ES256", kid: "key-1" })}.${segment({ sub: APP_USER })}`],
    ["four parts", `Bearer ${token()}.${segment("extra")}`],
    ["text after the token", `Bearer ${token()} extra`],
    ["characters outside base64url", `Bearer ${token()}=`],
    ["an over-long but well-formed token", `Bearer ${token(undefined, { sub: APP_USER, padding: "x".repeat(8200) })}`],
    ["a header that is not JSON", `Bearer ${segment("not json")}.${segment({ sub: APP_USER })}.${segment("signature")}`],
    ["a payload that is not JSON", `Bearer ${segment({ alg: "ES256", kid: "key-1" })}.${segment("not json")}.${segment("signature")}`],
    ["a payload that is a JSON array", `Bearer ${token(undefined, [APP_USER])}`],
    ["alg HS256", `Bearer ${token({ alg: "HS256", kid: "key-1" })}`],
    ["alg none", `Bearer ${token({ alg: "none", kid: "key-1" })}`],
    ["no alg", `Bearer ${token({ kid: "key-1" })}`],
    ["no kid", `Bearer ${token({ alg: "ES256" })}`],
    ["an empty kid", `Bearer ${token({ alg: "ES256", kid: "" })}`],
  ])("refuses a Bearer header with %s without calling Supabase", async (_case, authorization) => {
    mocks.authorization = authorization;

    await expect(verifySession("cookie-or-bearer")).resolves.toBeNull();
    expect(mocks.tokenGetClaims).not.toHaveBeenCalled();
    expect(mocks.cookieGetClaims).not.toHaveBeenCalled();
  });

  it("never falls back to a valid cookie session when the bearer token is refused", async () => {
    mocks.authorization = `Bearer ${token()}`;
    mocks.tokenGetClaims.mockResolvedValue({ data: null, error: new AuthInvalidJwtError("Invalid JWT signature") });

    await expect(verifySession("cookie-or-bearer")).resolves.toBeNull();
    expect(mocks.cookieGetClaims).not.toHaveBeenCalled();
  });

  it("returns null for an expired token", async () => {
    mocks.authorization = `Bearer ${token()}`;
    mocks.tokenGetClaims.mockResolvedValue({ data: null, error: new AuthInvalidJwtError("JWT has expired") });

    await expect(verifySession("cookie-or-bearer")).resolves.toBeNull();
  });

  it("returns null when Supabase rejects the token", async () => {
    mocks.authorization = `Bearer ${token()}`;
    mocks.tokenGetClaims.mockResolvedValue({ data: null, error: new AuthApiError("invalid JWT", 403, "bad_jwt") });

    await expect(verifySession("cookie-or-bearer")).resolves.toBeNull();
  });

  it("answers 503, not a sign-out, when Supabase cannot be reached", async () => {
    mocks.authorization = `Bearer ${token()}`;
    mocks.tokenGetClaims.mockResolvedValue({ data: null, error: new AuthRetryableFetchError("fetch failed", 0) });

    await expect(verifySession("cookie-or-bearer")).rejects.toMatchObject({ status: 503, code: "AUTH_UNAVAILABLE", retryable: true });
  });

  it("returns null, and logs without the token, when verification throws", async () => {
    const accessToken = token();
    mocks.authorization = `Bearer ${accessToken}`;
    mocks.tokenGetClaims.mockRejectedValue(new SyntaxError("Unexpected token"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await expect(verifySession("cookie-or-bearer")).resolves.toBeNull();
      expect(consoleError).toHaveBeenCalledTimes(1);
      const logged = String(consoleError.mock.calls[0]?.[0]);
      expect(logged).toContain("VERIFY_THREW");
      expect(logged).not.toContain(accessToken);
    } finally {
      consoleError.mockRestore();
    }
  });

  it.each([
    ["no sub", undefined],
    ["an empty sub", ""],
    ["a non-string sub", 42],
  ])("returns null for verified claims with %s", async (_case, sub) => {
    mocks.authorization = `Bearer ${token()}`;
    mocks.tokenGetClaims.mockResolvedValue(claimsFor(sub));

    await expect(verifySession("cookie-or-bearer")).resolves.toBeNull();
  });

  it("verifies with one stateless client built from the publishable key, reused across requests", async () => {
    mocks.authorization = `Bearer ${token()}`;
    await verifySession("cookie-or-bearer");
    await verifySession("cookie-or-bearer");

    expect(mocks.createClient).toHaveBeenCalledTimes(1);
    expect(mocks.createClient).toHaveBeenCalledWith("https://project.supabase.co", "publishable-key-for-tests", {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
  });
});

describe("readRequestBearer (shared with the Profile database client)", () => {
  it('is "none" when no Authorization header is sent (the web)', async () => {
    await expect(readRequestBearer()).resolves.toEqual({ kind: "none" });
  });

  it('is "none" for a scheme other than Bearer', async () => {
    mocks.authorization = "Basic dXNlcjpwYXNz";

    await expect(readRequestBearer()).resolves.toEqual({ kind: "none" });
  });

  it("returns exactly the token of a well-formed Bearer header, without calling Supabase", async () => {
    const accessToken = token();
    mocks.authorization = `Bearer ${accessToken}`;

    await expect(readRequestBearer()).resolves.toEqual({ kind: "token", token: accessToken });
    expect(mocks.tokenGetClaims).not.toHaveBeenCalled();
    expect(mocks.cookieGetClaims).not.toHaveBeenCalled();
  });

  it('is "malformed" for a Bearer header that is not a well-formed access token', async () => {
    mocks.authorization = `Bearer ${token({ alg: "HS256", kid: "key-1" })}`;

    await expect(readRequestBearer()).resolves.toEqual({ kind: "malformed" });
  });
});
