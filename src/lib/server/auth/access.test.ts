import { describe, expect, it, vi } from "vitest";
import type { LoginState } from "@/lib/server/auth/login-state";

const READY_BASE = {
  status: "ready" as const,
  tenantId: "10000000-0000-0000-0000-000000000001",
  tenantName: "Tenant A",
  fullName: "Owner A",
  membershipRole: "owner",
  membershipStatus: "active",
  tenantStatus: "active",
  timezone: "Asia/Kolkata" as string | null,
  currentPeriodEndsAt: null as string | null,
  isInternal: false,
};

const ONE_HOUR_MS = 60 * 60 * 1000;
const future = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const past = (offsetMs: number) => new Date(Date.now() - offsetMs).toISOString();

vi.mock("@/lib/server/auth/session", () => ({
  verifySession: vi.fn(),
}));
vi.mock("@/lib/server/auth/login-state", () => ({
  resolveLoginState: vi.fn(),
}));

const { evaluateCrmAccess, requireCrmAccess, requireBillingMember, requireBillingOwner } = await import("@/lib/server/auth/access");
const { verifySession } = await import("@/lib/server/auth/session");
const { resolveLoginState } = await import("@/lib/server/auth/login-state");

describe("evaluateCrmAccess", () => {
  it("grants access for a valid trial before trial_ends_at", () => {
    const state: LoginState = { ...READY_BASE, subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) };
    expect(evaluateCrmAccess(state)).toBe(true);
  });

  it("denies access for the same trial immediately after trial_ends_at", () => {
    const state: LoginState = { ...READY_BASE, subscriptionStatus: "trialing", trialEndsAt: past(1000) };
    expect(evaluateCrmAccess(state)).toBe(false);
  });

  it("grants access for a paid subscription before current_period_ends_at", () => {
    const state: LoginState = { ...READY_BASE, subscriptionStatus: "active", trialEndsAt: null, currentPeriodEndsAt: future(ONE_HOUR_MS) };
    expect(evaluateCrmAccess(state)).toBe(true);
  });

  it("denies access for a paid subscription after current_period_ends_at", () => {
    const state: LoginState = { ...READY_BASE, subscriptionStatus: "active", trialEndsAt: null, currentPeriodEndsAt: past(1000) };
    expect(evaluateCrmAccess(state)).toBe(false);
  });

  it("never grants access when subscription_status is blocked, even with a future trial_ends_at", () => {
    const state: LoginState = { ...READY_BASE, subscriptionStatus: "blocked", trialEndsAt: future(ONE_HOUR_MS) };
    expect(evaluateCrmAccess(state)).toBe(false);
  });

  it("denies access for a suspended tenant even with a valid trial", () => {
    const state: LoginState = { ...READY_BASE, tenantStatus: "suspended", subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) };
    expect(evaluateCrmAccess(state)).toBe(false);
  });

  it("denies access for a blocked membership even with a valid trial", () => {
    const state: LoginState = { ...READY_BASE, membershipStatus: "blocked", subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) };
    expect(evaluateCrmAccess(state)).toBe(false);
  });

  it("grants access to the internal company even after its trial has ended", () => {
    const state: LoginState = { ...READY_BASE, isInternal: true, subscriptionStatus: "trialing", trialEndsAt: past(1000) };
    expect(evaluateCrmAccess(state)).toBe(true);
  });

  it("grants access to the internal company even when its status is blocked", () => {
    const state: LoginState = { ...READY_BASE, isInternal: true, subscriptionStatus: "blocked", trialEndsAt: past(1000) };
    expect(evaluateCrmAccess(state)).toBe(true);
  });

  it("still denies a blocked member of the internal company", () => {
    const state: LoginState = { ...READY_BASE, isInternal: true, membershipStatus: "blocked", subscriptionStatus: "trialing", trialEndsAt: past(1000) };
    expect(evaluateCrmAccess(state)).toBe(false);
  });

  it("still denies the internal company when the tenant is suspended", () => {
    const state: LoginState = { ...READY_BASE, isInternal: true, tenantStatus: "suspended", subscriptionStatus: "trialing", trialEndsAt: past(1000) };
    expect(evaluateCrmAccess(state)).toBe(false);
  });

  it("denies access when the login state is needs_onboarding", () => {
    expect(evaluateCrmAccess({ status: "needs_onboarding" })).toBe(false);
  });

  it("denies access when the person no longer belongs to a company", () => {
    expect(evaluateCrmAccess({ status: "no_company" })).toBe(false);
  });

  it("denies access when the login state is integrity_error", () => {
    expect(evaluateCrmAccess({ status: "integrity_error", reason: "TENANT_MISSING" })).toBe(false);
  });
});

describe("requireCrmAccess", () => {
  it("throws UNAUTHENTICATED (401) when there is no session", async () => {
    vi.mocked(verifySession).mockResolvedValue(null);

    await expect(requireCrmAccess()).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
  });

  it("throws ONBOARDING_REQUIRED (403) when onboarding has not been completed", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "user-1" });
    vi.mocked(resolveLoginState).mockResolvedValue({ status: "needs_onboarding" });

    await expect(requireCrmAccess()).rejects.toMatchObject({ status: 403, code: "ONBOARDING_REQUIRED" });
  });

  it("throws NO_COMPANY (403) when the owner removed the person from their company", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "user-1" });
    vi.mocked(resolveLoginState).mockResolvedValue({ status: "no_company" });

    await expect(requireCrmAccess()).rejects.toMatchObject({ status: 403, code: "NO_COMPANY" });
  });

  it("resolves the company only from the verified session's user", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "user-1" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) });

    await requireCrmAccess();

    expect(resolveLoginState).toHaveBeenLastCalledWith("user-1");
  });

  it("accepts a phone app's bearer token as well as the web session", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "user-1" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) });

    await requireCrmAccess();

    expect(verifySession).toHaveBeenLastCalledWith("cookie-or-bearer");
  });

  it("throws ACCOUNT_INTEGRITY_ERROR (403) on a partial/contradictory record set", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "user-1" });
    vi.mocked(resolveLoginState).mockResolvedValue({ status: "integrity_error", reason: "TENANT_MISSING" });

    await expect(requireCrmAccess()).rejects.toMatchObject({ status: 403, code: "ACCOUNT_INTEGRITY_ERROR" });
  });

  it("throws CRM_ACCESS_DENIED (403) for a ready state whose subscription is expired", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "user-1" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, subscriptionStatus: "blocked", trialEndsAt: null });

    await expect(requireCrmAccess()).rejects.toMatchObject({ status: 403, code: "CRM_ACCESS_DENIED" });
  });

  it("returns the userId and tenantId (and the timezone the login check read) for a valid, active session", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "user-1" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) });

    await expect(requireCrmAccess()).resolves.toEqual({
      userId: "user-1",
      tenantId: READY_BASE.tenantId,
      tenantName: READY_BASE.tenantName,
      fullName: READY_BASE.fullName,
      membershipRole: READY_BASE.membershipRole,
      timezone: "Asia/Kolkata",
    });
  });
});

describe("billing access", () => {
  it("lets the owner of a BLOCKED company reach billing, because that is who needs to pay", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "owner-a" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, subscriptionStatus: "blocked", trialEndsAt: past(ONE_HOUR_MS) });

    await expect(requireBillingOwner()).resolves.toMatchObject({
      tenantId: READY_BASE.tenantId,
      membershipRole: "owner",
      hasCrmAccess: false,
    });
  });

  it("refuses an employee from changing billing but still lets them read status", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "employee-a" });
    vi.mocked(resolveLoginState).mockResolvedValue({
      ...READY_BASE,
      membershipRole: "employee",
      subscriptionStatus: "trialing",
      trialEndsAt: future(ONE_HOUR_MS),
    });

    await expect(requireBillingOwner()).rejects.toMatchObject({ status: 403, code: "BILLING_OWNER_REQUIRED" });
    await expect(requireBillingMember()).resolves.toMatchObject({ membershipRole: "employee", hasCrmAccess: true });
  });

  it("resolves the tenant only from the verified session's user", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "owner-a" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) });

    await requireBillingOwner();
    expect(resolveLoginState).toHaveBeenLastCalledWith("owner-a");
  });

  it("keeps billing on the web session only, never a bearer token", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "owner-a" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, subscriptionStatus: "trialing", trialEndsAt: future(ONE_HOUR_MS) });

    await requireBillingMember();

    expect(verifySession).toHaveBeenLastCalledWith();
  });

  it("refuses a removed person or a missing session", async () => {
    vi.mocked(verifySession).mockResolvedValue(null);
    await expect(requireBillingMember()).rejects.toMatchObject({ status: 401 });

    vi.mocked(verifySession).mockResolvedValue({ userId: "removed" });
    vi.mocked(resolveLoginState).mockResolvedValue({ status: "no_company" });
    await expect(requireBillingMember()).rejects.toMatchObject({ code: "NO_COMPANY" });
  });

  it("passes the internal flag to billing", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "owner-a" });
    vi.mocked(resolveLoginState).mockResolvedValue({ ...READY_BASE, isInternal: true, subscriptionStatus: "trialing", trialEndsAt: past(ONE_HOUR_MS) });

    await expect(requireBillingOwner()).resolves.toMatchObject({ isInternal: true, hasCrmAccess: true });
  });

  it("refuses a suspended tenant", async () => {
    vi.mocked(verifySession).mockResolvedValue({ userId: "owner-a" });
    vi.mocked(resolveLoginState).mockResolvedValue({
      ...READY_BASE,
      tenantStatus: "suspended",
      subscriptionStatus: "blocked",
      trialEndsAt: null,
    });
    await expect(requireBillingOwner()).rejects.toMatchObject({ code: "BILLING_NOT_ALLOWED" });
  });
});
