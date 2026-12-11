import { beforeEach, describe, expect, it, vi } from "vitest";

const requireCrmAccess = vi.fn();
const getCurrentProfileDetails = vi.fn();
const update = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();
const mocks = vi.hoisted(() => ({
  authorization: null as string | null,
  bearerUpdate: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth/access", () => ({ requireCrmAccess }));
vi.mock("@/lib/server/profile-query-service", () => ({ getCurrentProfileDetails }));
// The request's headers: none by default (a web request), or the phone app's Authorization header.
vi.mock("next/headers", () => ({
  headers: async () => new Headers(mocks.authorization === null ? {} : { authorization: mocks.authorization }),
}));
vi.mock("@/lib/server/auth/supabase-auth-client", () => ({
  createAuthClient: async () => ({
    from: vi.fn(() => ({ update })),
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

const { updateCurrentProfile } = await import("@/lib/server/profile-update-service");

function segment(value: unknown): string {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

const PHONE_TOKEN = `${segment({ alg: "ES256", kid: "key-1", typ: "JWT" })}.${segment({ sub: "user-1" })}.${segment("signature")}`;

const PROFILE = {
  fullName: "Ravi Kumar",
  phoneNumber: "919123456780",
  emailAddress: "ravi@example.com",
  companyName: "AgentzPro Realty",
  professionalRole: "Sales Executive",
};

describe("updateCurrentProfile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authorization = null;
    requireCrmAccess.mockResolvedValue({ userId: "user-1", tenantId: "tenant-1", tenantName: "AgentzPro Realty" });
    update.mockReturnValue({ eq });
    eq.mockReturnValue({ select: vi.fn(() => ({ maybeSingle })) });
    maybeSingle.mockResolvedValue({ data: { user_id: "user-1" }, error: null });
    getCurrentProfileDetails.mockResolvedValue(PROFILE);
    mocks.createClient.mockImplementation(() => ({ from: vi.fn(() => ({ update: mocks.bearerUpdate })) }));
    mocks.bearerUpdate.mockReturnValue({ eq });
  });

  it("updates only the signed-in person's name, tidied, and returns the refreshed profile", async () => {
    await expect(updateCurrentProfile({ fullName: "  Ravi   Kumar " })).resolves.toEqual(PROFILE);

    expect(update).toHaveBeenCalledWith({ full_name: "Ravi Kumar" });
    expect(eq).toHaveBeenCalledWith("user_id", "user-1");
  });

  it("stores the phone in the same 91-prefixed form as sign-up", async () => {
    await updateCurrentProfile({ phoneNumber: "9123456780" });

    expect(update).toHaveBeenCalledWith({ phone_number: "919123456780" });
  });

  it("updates the professional role, tidied, with the same rules as sign-up", async () => {
    await updateCurrentProfile({ professionalRole: "  Sales   Manager " });

    expect(update).toHaveBeenCalledWith({ professional_role: "Sales Manager" });
    expect(eq).toHaveBeenCalledWith("user_id", "user-1");
  });

  it("rejects an invalid professional role without writing", async () => {
    await expect(updateCurrentProfile({ professionalRole: "R2" })).rejects.toMatchObject({
      status: 400,
      code: "INVALID_PROFILE_UPDATE",
      details: { fieldErrors: { professionalRole: expect.any(String) } },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    { companyName: "Other Co" },
    { fullName: "Ravi Kumar", companyName: "Other Co" },
    { emailAddress: "x@example.com" },
  ])("refuses to change anything but name, phone and professional role: %o", async (input) => {
    await expect(updateCurrentProfile(input)).rejects.toMatchObject({ status: 400, code: "INVALID_PROFILE_UPDATE" });
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects an empty or missing body", async () => {
    await expect(updateCurrentProfile({})).rejects.toMatchObject({ status: 400 });
    await expect(updateCurrentProfile(null)).rejects.toMatchObject({ status: 400 });
    expect(update).not.toHaveBeenCalled();
  });

  it("applies the sign-up validation rules with field errors", async () => {
    await expect(updateCurrentProfile({ phoneNumber: "5123456780" })).rejects.toMatchObject({
      status: 400,
      details: { fieldErrors: { phoneNumber: "Enter a valid Indian mobile number starting with 6, 7, 8 or 9." } },
    });
    await expect(updateCurrentProfile({ fullName: "R2D2" })).rejects.toMatchObject({ status: 400 });
    expect(update).not.toHaveBeenCalled();
  });

  it("reports a retryable failure when the row was not updated", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(updateCurrentProfile({ fullName: "Ravi Kumar" })).rejects.toMatchObject({
      status: 500,
      code: "PROFILE_UPDATE_FAILED",
      retryable: true,
    });
    expect(getCurrentProfileDetails).not.toHaveBeenCalled();
  });

  it("on the web, writes through the cookie session exactly as before", async () => {
    await updateCurrentProfile({ fullName: "Ravi Kumar" });

    expect(update).toHaveBeenCalledWith({ full_name: "Ravi Kumar" });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("with the phone app's bearer token, writes through a client that sends that token, never the cookie session", async () => {
    mocks.authorization = `Bearer ${PHONE_TOKEN}`;

    await expect(updateCurrentProfile({ professionalRole: "Sales Manager" })).resolves.toEqual(PROFILE);

    expect(mocks.createClient).toHaveBeenCalledTimes(1);
    expect(mocks.createClient).toHaveBeenCalledWith("https://project.supabase.co", "publishable-key-for-tests", {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${PHONE_TOKEN}` } },
    });
    expect(mocks.bearerUpdate).toHaveBeenCalledWith({ professional_role: "Sales Manager" });
    expect(eq).toHaveBeenCalledWith("user_id", "user-1");
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses a malformed bearer header without writing, and never falls back to the cookie session", async () => {
    mocks.authorization = "Bearer not-a-token";

    await expect(updateCurrentProfile({ fullName: "Ravi Kumar" })).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(update).not.toHaveBeenCalled();
    expect(mocks.bearerUpdate).not.toHaveBeenCalled();
  });
});
