import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorization: null as string | null,
  cookieClient: { kind: "cookie-client" },
  createAuthClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(mocks.authorization === null ? {} : { authorization: mocks.authorization }),
}));
vi.mock("@/lib/server/auth/supabase-auth-client", () => ({ createAuthClient: mocks.createAuthClient }));
vi.mock("@/lib/server/env", () => ({
  getSupabaseEnv: () => ({
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "publishable-key-for-tests",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests",
  }),
}));
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/supabase-js")>()),
  createClient: mocks.createClient,
}));

const { createRequestUserClient } = await import("@/lib/server/auth/request-user-client");

function segment(value: unknown): string {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

function token(sub: string): string {
  return `${segment({ alg: "ES256", kid: "key-1", typ: "JWT" })}.${segment({ sub, exp: 4102444800 })}.${segment("signature")}`;
}

const STATELESS_AUTH = { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false };

beforeEach(() => {
  mocks.authorization = null;
  mocks.createAuthClient.mockReset().mockResolvedValue(mocks.cookieClient);
  mocks.createClient.mockReset().mockImplementation((_url: string, _key: string, options: { global: { headers: { Authorization: string } } }) => ({
    kind: "token-client",
    sends: options.global.headers.Authorization,
  }));
});

describe("createRequestUserClient", () => {
  it("gives the web its cookie-bound client, unchanged, and creates no token client", async () => {
    await expect(createRequestUserClient()).resolves.toEqual({ supabase: mocks.cookieClient, bearerToken: null });
    expect(mocks.createAuthClient).toHaveBeenCalledTimes(1);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("keeps the web client when the Authorization header uses another scheme", async () => {
    mocks.authorization = "Basic dXNlcjpwYXNz";

    await expect(createRequestUserClient()).resolves.toEqual({ supabase: mocks.cookieClient, bearerToken: null });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("gives the phone app a stateless client that sends its own token, and never touches the cookie session", async () => {
    const accessToken = token("user-1");
    mocks.authorization = `Bearer ${accessToken}`;

    const result = await createRequestUserClient();

    expect(result.bearerToken).toBe(accessToken);
    expect(result.supabase).toEqual({ kind: "token-client", sends: `Bearer ${accessToken}` });
    expect(mocks.createClient).toHaveBeenCalledWith("https://project.supabase.co", "publishable-key-for-tests", {
      auth: STATELESS_AUTH,
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
    expect(mocks.createAuthClient).not.toHaveBeenCalled();
  });

  it.each([
    ["no token", "Bearer"],
    ["a token that is not a JWT", "Bearer not-a-token"],
    ["an HS256 token", `Bearer ${segment({ alg: "HS256", kid: "key-1" })}.${segment({ sub: "user-1" })}.${segment("signature")}`],
  ])("refuses a Bearer header with %s (401), never falling back to the cookie session", async (_case, authorization) => {
    mocks.authorization = authorization;

    await expect(createRequestUserClient()).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(mocks.createAuthClient).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("creates a separate client for every request, so one person's token is never sent for another", async () => {
    const firstToken = token("user-1");
    const secondToken = token("user-2");

    mocks.authorization = `Bearer ${firstToken}`;
    const first = await createRequestUserClient();
    mocks.authorization = `Bearer ${secondToken}`;
    const second = await createRequestUserClient();

    expect(mocks.createClient).toHaveBeenCalledTimes(2);
    expect(first.supabase).not.toBe(second.supabase);
    expect(first.supabase).toEqual({ kind: "token-client", sends: `Bearer ${firstToken}` });
    expect(second.supabase).toEqual({ kind: "token-client", sends: `Bearer ${secondToken}` });
  });
});
