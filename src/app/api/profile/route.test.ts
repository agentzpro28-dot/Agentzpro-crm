import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthInvalidJwtError } from "@supabase/supabase-js";
import type { LoginState } from "@/lib/server/auth/login-state";

/**
 * Runs the real /api/profile route with the real Profile services, request client, session check and CRM access
 * check. Only the outside world is faked: the request's headers, Supabase (the web's cookie client and the phone's
 * token client) and the stored login state.
 */

const PHONE_USER = "11111111-1111-4111-8111-111111111111";
const COOKIE_USER = "22222222-2222-4222-8222-222222222222";

interface FakeSide {
  getClaims: ReturnType<typeof vi.fn>;
  getUser: ReturnType<typeof vi.fn>;
  selectEq: ReturnType<typeof vi.fn>;
  selectMaybeSingle: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  updateEq: ReturnType<typeof vi.fn>;
  updateMaybeSingle: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => {
  const side = (): FakeSide => ({
    getClaims: vi.fn(),
    getUser: vi.fn(),
    selectEq: vi.fn(),
    selectMaybeSingle: vi.fn(),
    update: vi.fn(),
    updateEq: vi.fn(),
    updateMaybeSingle: vi.fn(),
  });
  return {
    authorization: null as string | null,
    cookie: side(),
    phone: side(),
    tokenGetClaims: vi.fn(),
    createAuthClient: vi.fn(),
    /** The Authorization header of every phone token client created. */
    tokenClientsSent: [] as string[],
    resolveLoginState: vi.fn(),
  };
});

function fakeDataClient(side: FakeSide) {
  return {
    auth: { getClaims: side.getClaims, getUser: side.getUser },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn((column: string, value: string) => {
          side.selectEq(column, value);
          return { maybeSingle: side.selectMaybeSingle };
        }),
      })),
      update: vi.fn((changes: unknown) => {
        side.update(changes);
        return {
          eq: vi.fn((column: string, value: string) => {
            side.updateEq(column, value);
            return { select: vi.fn(() => ({ maybeSingle: side.updateMaybeSingle })) };
          }),
        };
      }),
    })),
  };
}

vi.mock("next/headers", () => ({
  headers: async () => new Headers(mocks.authorization === null ? {} : { authorization: mocks.authorization }),
}));
vi.mock("@/lib/server/auth/supabase-auth-client", () => ({ createAuthClient: mocks.createAuthClient }));
vi.mock("@/lib/server/auth/login-state", () => ({ resolveLoginState: mocks.resolveLoginState }));
vi.mock("@/lib/server/env", () => ({
  getSupabaseEnv: () => ({
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "publishable-key-for-tests",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests",
  }),
}));
// Two kinds of client come from createClient: the session check's token verifier (no Authorization header; kept by
// session.ts across tests) and the Profile token client (sends the phone's token). The header tells them apart.
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supabase/supabase-js")>()),
  createClient: vi.fn((_url: string, _key: string, options?: { global?: { headers?: { Authorization?: string } } }) => {
    const authorization = options?.global?.headers?.Authorization;
    if (authorization === undefined) return { auth: { getClaims: mocks.tokenGetClaims } };
    mocks.tokenClientsSent.push(authorization);
    return fakeDataClient(mocks.phone);
  }),
}));

const { GET, PATCH } = await import("@/app/api/profile/route");

function segment(value: unknown): string {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

const PHONE_TOKEN = `${segment({ alg: "ES256", kid: "key-1", typ: "JWT" })}.${segment({ sub: PHONE_USER, exp: 4102444800 })}.${segment("signature")}`;

function readyState(tenantName: string): LoginState {
  return {
    status: "ready",
    tenantId: "10000000-0000-0000-0000-000000000001",
    tenantName,
    fullName: "Someone",
    membershipRole: "employee",
    membershipStatus: "active",
    tenantStatus: "active",
    timezone: "Asia/Kolkata",
    subscriptionStatus: "trialing",
    trialEndsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    currentPeriodEndsAt: null,
    isInternal: false,
  };
}

function profileRow(userId: string, fullName: string) {
  return { user_id: userId, full_name: fullName, phone_number: "919876543210", professional_role: "Sales Executive" };
}

function patchRequest(body: unknown, extraHeaders: Record<string, string> = {}): Request {
  return new Request("http://localhost:3000/api/profile", {
    method: "PATCH",
    headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorization = null;
  mocks.tokenClientsSent.length = 0;
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  mocks.createAuthClient.mockImplementation(async () => fakeDataClient(mocks.cookie));
  mocks.resolveLoginState.mockImplementation(async (userId: string) => readyState(userId === PHONE_USER ? "Phone Co" : "Web Co"));

  // A valid web session for COOKIE_USER is always present, so a test can prove a phone request never falls back to it.
  mocks.cookie.getClaims.mockResolvedValue({ data: { claims: { sub: COOKIE_USER } }, error: null });
  mocks.cookie.getUser.mockResolvedValue({ data: { user: { id: COOKIE_USER, email: "web@example.com" } }, error: null });
  mocks.cookie.selectMaybeSingle.mockResolvedValue({ data: profileRow(COOKIE_USER, "Web Person"), error: null });
  mocks.cookie.updateMaybeSingle.mockResolvedValue({ data: { user_id: COOKIE_USER }, error: null });

  mocks.tokenGetClaims.mockResolvedValue({ data: { claims: { sub: PHONE_USER } }, error: null });
  mocks.phone.getUser.mockResolvedValue({ data: { user: { id: PHONE_USER, email: "phone@example.com" } }, error: null });
  mocks.phone.selectMaybeSingle.mockResolvedValue({ data: profileRow(PHONE_USER, "Phone Person"), error: null });
  mocks.phone.updateMaybeSingle.mockResolvedValue({ data: { user_id: PHONE_USER }, error: null });
});

describe("/api/profile with the phone app's bearer token", () => {
  beforeEach(() => {
    mocks.authorization = `Bearer ${PHONE_TOKEN}`;
  });

  it("GET answers 200 with the five profile values of the token's own person", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      fullName: "Phone Person",
      phoneNumber: "919876543210",
      emailAddress: "phone@example.com",
      companyName: "Phone Co",
      professionalRole: "Sales Executive",
    });
    expect(mocks.tokenGetClaims).toHaveBeenCalledWith(PHONE_TOKEN);
    expect(mocks.phone.getUser).toHaveBeenCalledWith(PHONE_TOKEN);
    expect(mocks.phone.selectEq).toHaveBeenCalledWith("user_id", PHONE_USER);
    expect(mocks.tokenClientsSent).toEqual([`Bearer ${PHONE_TOKEN}`]);
    expect(mocks.createAuthClient).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("PATCH saves through the token client and answers with the refreshed profile", async () => {
    const response = await PATCH(patchRequest({ professionalRole: "Sales Manager" }));

    expect(response.status).toBe(200);
    expect(mocks.phone.update).toHaveBeenCalledWith({ professional_role: "Sales Manager" });
    expect(mocks.phone.updateEq).toHaveBeenCalledWith("user_id", PHONE_USER);
    // One token client for the save and one for the refreshed read; each sends the phone's own token.
    expect(mocks.tokenClientsSent).toEqual([`Bearer ${PHONE_TOKEN}`, `Bearer ${PHONE_TOKEN}`]);
    expect(mocks.phone.getUser).toHaveBeenCalledWith(PHONE_TOKEN);
    expect(mocks.createAuthClient).not.toHaveBeenCalled();
    expect(mocks.cookie.update).not.toHaveBeenCalled();
  });

  it("PATCH from a foreign web origin is still refused (403) and writes nothing", async () => {
    const response = await PATCH(patchRequest({ fullName: "Other Name" }, { host: "localhost:3000", origin: "https://evil.example" }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "CROSS_ORIGIN_REQUEST" } });
    expect(mocks.phone.update).not.toHaveBeenCalled();
    expect(mocks.cookie.update).not.toHaveBeenCalled();
  });

  it.each([
    ["an invalid", "Invalid JWT signature"],
    ["an expired", "JWT has expired"],
  ])("%s token gets 401 on GET and PATCH, never the valid web session also present", async (_case, message) => {
    mocks.tokenGetClaims.mockResolvedValue({ data: null, error: new AuthInvalidJwtError(message) });

    const read = await GET();
    const save = await PATCH(patchRequest({ fullName: "Other Name" }));

    expect(read.status).toBe(401);
    expect(save.status).toBe(401);
    await expect(read.json()).resolves.toMatchObject({ error: { code: "UNAUTHENTICATED" } });
    await expect(save.json()).resolves.toMatchObject({ error: { code: "UNAUTHENTICATED" } });
    expect(mocks.createAuthClient).not.toHaveBeenCalled();
    expect(mocks.tokenClientsSent).toEqual([]);
    expect(mocks.phone.update).not.toHaveBeenCalled();
    expect(mocks.cookie.update).not.toHaveBeenCalled();
  });

  it("never logs the token", async () => {
    mocks.tokenGetClaims.mockResolvedValue({ data: null, error: new AuthInvalidJwtError("Invalid JWT signature") });

    await GET();

    const logged = consoleError.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).not.toContain(PHONE_TOKEN);
  });
});

describe("/api/profile on the web (cookie session), exactly as before", () => {
  it("GET reads through the cookie client and creates no token client", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      fullName: "Web Person",
      phoneNumber: "919876543210",
      emailAddress: "web@example.com",
      companyName: "Web Co",
      professionalRole: "Sales Executive",
    });
    expect(mocks.cookie.getUser).toHaveBeenCalledWith();
    expect(mocks.cookie.selectEq).toHaveBeenCalledWith("user_id", COOKIE_USER);
    expect(mocks.tokenGetClaims).not.toHaveBeenCalled();
    expect(mocks.tokenClientsSent).toEqual([]);
  });

  it("PATCH from the same origin saves through the cookie client", async () => {
    const response = await PATCH(patchRequest({ fullName: "Web Person" }, { host: "localhost:3000", origin: "http://localhost:3000" }));

    expect(response.status).toBe(200);
    expect(mocks.cookie.update).toHaveBeenCalledWith({ full_name: "Web Person" });
    expect(mocks.cookie.updateEq).toHaveBeenCalledWith("user_id", COOKIE_USER);
    expect(mocks.tokenClientsSent).toEqual([]);
  });

  it("GET without any sign-in answers 401", async () => {
    mocks.cookie.getClaims.mockResolvedValue({ data: null, error: null });

    const response = await GET();

    expect(response.status).toBe(401);
    expect(mocks.tokenClientsSent).toEqual([]);
  });
});
