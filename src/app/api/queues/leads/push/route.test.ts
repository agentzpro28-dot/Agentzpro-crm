// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as LEADS } from "@/app/api/queues/leads/push/route";
import { POST as RECEIPTS } from "@/app/api/queues/push/receipts/route";

const SECRET = "s".repeat(40);
const mocks = vi.hoisted(() => ({ verify: vi.fn(), leads: vi.fn(), receipts: vi.fn() }));
vi.mock("@/lib/server/qstash-service", () => ({ verifyQstashRequest: mocks.verify }));
vi.mock("@/lib/server/env", () => ({ getAuthEnv: () => ({ SUBSCRIPTION_CRON_SECRET: SECRET }) }));
vi.mock("@/lib/server/mobile-push-service", () => ({ sendNewLeadPushes: mocks.leads, checkMobilePushReceipts: mocks.receipts }));

const call = (secret: string) => new Request("http://localhost/api/queues", { method: "POST", headers: { "x-cron-secret": secret }, body: "{}" });

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe.each([["lead push", LEADS, mocks.leads], ["receipt", RECEIPTS, mocks.receipts]])("%s worker", (_name, route, work) => {
  it("refuses a wrong secret without doing anything", async () => {
    expect((await route(call("wrong"))).status).toBe(403);
    expect(work).not.toHaveBeenCalled();
  });

  it("runs for the timer's secret and answers 500 when the run fails", async () => {
    work.mockResolvedValueOnce(undefined);
    expect((await route(call(SECRET))).status).toBe(200);
    work.mockRejectedValueOnce(new Error("CLAIM_FAILED"));
    expect((await route(call(SECRET))).status).toBe(500);
  });
});
