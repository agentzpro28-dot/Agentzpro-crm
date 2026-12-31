// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/server/app-error";

const mocks = vi.hoisted(() => ({ context: vi.fn(), stats: vi.fn() }));
vi.mock("@/lib/server/tenant-context", () => ({ resolveTenantRequestContext: mocks.context }));
vi.mock("@/lib/server/dashboard-service", () => ({ getDashboardStats: mocks.stats }));

import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/dashboard/stats", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/dashboard/stats", () => {
  it("takes the tenant only from the verified session and forwards the filters", async () => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    mocks.stats.mockResolvedValue({ tenantId: "tenant-a", total: 3 });
    const filters = { quickFilter: "all", status: "Sale", label: "Hot", adId: "unattributed", dateFrom: "2026-09-01", dateTo: "2026-09-10", pageRecordId: "00000000-0000-4000-8000-000000000001" };
    const response = await POST(post(filters));
    expect(response.status).toBe(200);
    // No platform sent: the default Facebook view.
    expect(mocks.stats).toHaveBeenCalledWith({ tenantId: "tenant-a", userId: "user-a" }, { ...filters, platform: "facebook" });
    expect(response.headers.get("cache-control")).toMatch(/no-store/);
    expect(await response.json()).toMatchObject({ total: 3 });
  });

  it.each([
    ["a client-supplied tenant id", { tenantId: "tenant-b" }],
    ["a client-supplied tenant_id", { tenant_id: "tenant-b" }],
    ["paging fields the dashboard does not accept", { page: 1, pageSize: 25 }],
    ["an unknown status", { status: "Nonsense" }],
    ["a non-uuid page id", { pageRecordId: "not-a-uuid" }],
    ["a search field, which the dashboard no longer accepts", { search: "Ravi" }],
    ["an unknown platform", { platform: "myspace" }],
    ["a Page filter on the Google Ads view", { platform: "google_ads", pageRecordId: "00000000-0000-4000-8000-000000000001" }],
    ["an Ad filter on the Telecaller view", { platform: "telecaller", adId: "unattributed" }],
    ["a Campaign filter on the Facebook view", { platform: "facebook", campaignId: "22334455" }],
    ["a Campaign filter on the Telecaller view", { platform: "telecaller", campaignId: "unattributed" }],
    ["a non-numeric campaign id", { platform: "google_ads", campaignId: "1,lead_name.eq.x" }],
    ["an Ad filter on the Google Ads view", { platform: "google_ads", adId: "6301" }],
  ])("rejects %s with a 400 before touching data", async (_name, body) => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    const response = await POST(post(body));
    expect(response.status).toBe(400);
    expect(mocks.stats).not.toHaveBeenCalled();
  });

  it.each(["22334455", "unattributed"])("accepts the Campaign filter %s on the Google Ads view", async (campaignId) => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    mocks.stats.mockResolvedValue({ tenantId: "tenant-a", platform: "google_ads", total: 0 });
    const response = await POST(post({ platform: "google_ads", campaignId, status: "Sale" }));
    expect(response.status).toBe(200);
    expect(mocks.stats).toHaveBeenCalledWith({ tenantId: "tenant-a", userId: "user-a" }, { platform: "google_ads", campaignId, status: "Sale" });
  });

  it.each(["facebook", "google_ads", "telecaller"])("accepts the %s platform with the common filters", async (platform) => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    mocks.stats.mockResolvedValue({ tenantId: "tenant-a", platform, total: 0 });
    const response = await POST(post({ platform, status: "Sale", label: "Hot", quickFilter: "month" }));
    expect(response.status).toBe(200);
    expect(mocks.stats).toHaveBeenCalledWith({ tenantId: "tenant-a", userId: "user-a" }, { platform, status: "Sale", label: "Hot", quickFilter: "month" });
  });

  it("filters by Unlabelled, the label of a lead AI has not scored yet", async () => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    mocks.stats.mockResolvedValue({ tenantId: "tenant-a", platform: "facebook", total: 0 });
    expect((await POST(post({ platform: "facebook", label: "Unlabelled" }))).status).toBe(200);
    expect(mocks.stats).toHaveBeenCalledWith(expect.anything(), { platform: "facebook", label: "Unlabelled" });
  });

  it("returns 401 JSON, not a redirect, when the session is missing or idle-expired", async () => {
    mocks.context.mockRejectedValue(new AppError("Authentication is required.", { status: 401, code: "UNAUTHENTICATED" }));
    const response = await POST(post({}));
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("UNAUTHENTICATED");
    expect(mocks.stats).not.toHaveBeenCalled();
  });

  it("does not leak internals when the aggregate fails", async () => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    mocks.stats.mockRejectedValue(new Error("connection string postgres://secret"));
    const response = await POST(post({}));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("secret");
  });
});

describe("POST /api/dashboard/stats on the Webhook view", () => {
  it("accepts the custom_webhook platform with the common filters", async () => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    mocks.stats.mockResolvedValue({ tenantId: "tenant-a", platform: "custom_webhook", total: 0 });
    const response = await POST(post({ platform: "custom_webhook", status: "Sale", label: "Hot", quickFilter: "month" }));
    expect(response.status).toBe(200);
    expect(mocks.stats).toHaveBeenCalledWith({ tenantId: "tenant-a", userId: "user-a" }, { platform: "custom_webhook", status: "Sale", label: "Hot", quickFilter: "month" });
  });

  it.each([
    ["a Page filter", { pageRecordId: "00000000-0000-4000-8000-000000000001" }],
    ["an Ad filter", { adId: "unattributed" }],
    ["a Campaign filter", { campaignId: "22334455" }],
  ])("rejects %s on the Webhook view before touching data", async (_name, filter) => {
    mocks.context.mockResolvedValue({ tenantId: "tenant-a", userId: "user-a" });
    const response = await POST(post({ platform: "custom_webhook", ...filter }));
    expect(response.status).toBe(400);
    expect(mocks.stats).not.toHaveBeenCalled();
  });
});
