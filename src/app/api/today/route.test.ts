// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/today/route";
import { AppError } from "@/lib/server/app-error";

const mocks = vi.hoisted(() => ({ access: vi.fn(), overview: vi.fn() }));
vi.mock("@/lib/server/auth/access", () => ({ requireCrmAccess: mocks.access }));
vi.mock("@/lib/server/today-service", () => ({ getTodayOverview: mocks.overview }));

beforeEach(() => vi.clearAllMocks());

describe("GET /api/today", () => {
  it("reads for the signed-in member only", async () => {
    mocks.access.mockResolvedValue({ tenantId: "a" });
    mocks.overview.mockResolvedValue({ calls: [] });
    const response = await GET(new Request("http://localhost/api/today?tenantId=b"));
    expect(response.status).toBe(200);
    expect(mocks.overview).toHaveBeenCalledWith({ tenantId: "a" });
  });

  it("reads nothing without access", async () => {
    mocks.access.mockRejectedValue(new AppError("Sign in.", { status: 401, code: "UNAUTHENTICATED" }));
    expect((await GET(new Request("http://localhost/api/today"))).status).toBe(401);
    expect(mocks.overview).not.toHaveBeenCalled();
  });
});
