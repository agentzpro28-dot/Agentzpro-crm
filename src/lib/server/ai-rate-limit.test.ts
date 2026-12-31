// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ limits: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: class {
    static slidingWindow = vi.fn();
    static fixedWindow = vi.fn();
    limit: ReturnType<typeof vi.fn>;
    constructor({ prefix }: { prefix: string }) { this.limit = mocks.limits[prefix]; }
  },
}));

import { assertAiAllowed, resetAiRateLimitersForTests } from "@/lib/server/ai-rate-limit";

const context = { tenantId: "tenant-a", userId: "user-a" };
const user = () => mocks.limits["ratelimit:ai-user"];
const company = () => mocks.limits["ratelimit:ai-company"];

beforeEach(() => {
  resetAiRateLimitersForTests();
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.limits = { "ratelimit:ai-user": vi.fn().mockResolvedValue({ success: true }), "ratelimit:ai-company": vi.fn().mockResolvedValue({ success: true }) };
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("assertAiAllowed", () => {
  it("counts the person and the company", async () => {
    await assertAiAllowed(context);
    expect(user()).toHaveBeenCalledWith("user-a");
    expect(company()).toHaveBeenCalledWith("tenant-a");
  });
  it("refuses a person who asks too often, without counting it for the company", async () => {
    user().mockResolvedValue({ success: false });
    await expect(assertAiAllowed(context)).rejects.toMatchObject({ status: 429, code: "AI_RATE_LIMITED" });
    expect(company()).not.toHaveBeenCalled();
  });
  it("refuses when the company's day is used up", async () => {
    company().mockResolvedValue({ success: false });
    await expect(assertAiAllowed(context)).rejects.toMatchObject({ status: 429, code: "AI_DAILY_LIMIT_REACHED" });
  });
  it("lets the request through when Redis fails or is not set up", async () => {
    user().mockRejectedValue(new Error("down"));
    await expect(assertAiAllowed(context)).resolves.toBeUndefined();
    resetAiRateLimitersForTests();
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    await expect(assertAiAllowed(context)).resolves.toBeUndefined();
  });
});
