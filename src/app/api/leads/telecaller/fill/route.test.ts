// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/server/app-error";

const mocks = vi.hoisted(() => ({ context: vi.fn(), fill: vi.fn(), summarise: vi.fn() }));
vi.mock("@/lib/server/tenant-context", () => ({ resolveTenantRequestContext: mocks.context }));
vi.mock("@/lib/server/lead-ai-service", () => ({ readLeadMessage: mocks.fill, summariseNote: mocks.summarise }));

import { POST as summarise } from "@/app/api/leads/[id]/note-summary/route";
import { POST as fill } from "./route";

const CONTEXT = { tenantId: "tenant-a", userId: "user-a" };
const LEAD = "11111111-1111-4111-8111-111111111111";
const request = (body: unknown) => new Request("http://localhost/api/leads", { method: "POST", body: JSON.stringify(body) });
const callFill = (body: unknown) => fill(request(body));
const callSummary = (body: unknown, id = LEAD) => summarise(request(body), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.context.mockResolvedValue(CONTEXT);
  mocks.fill.mockResolvedValue({ leadName: "Ravi" });
  mocks.summarise.mockResolvedValue({ keyPoints: [] });
});

describe("the two AI routes", () => {
  it("pass the trimmed text with the session's tenant", async () => {
    expect((await callFill({ message: " hi " })).status).toBe(200);
    expect(mocks.fill).toHaveBeenCalledWith(CONTEXT, "hi");
    expect((await callSummary({ note: " hi " })).status).toBe(200);
    expect(mocks.summarise).toHaveBeenCalledWith(CONTEXT, LEAD, "hi");
  });
  it("refuse empty, oversized and unknown input", async () => {
    for (const text of ["  ", "x".repeat(2001)]) {
      expect((await callFill({ message: text })).status).toBe(400);
      expect((await callSummary({ note: text })).status).toBe(400);
    }
    expect((await callFill({ message: "x", tenantId: "b" })).status).toBe(400);
    expect((await callSummary({ note: "x" }, "nope")).status).toBe(400);
    expect(mocks.fill).not.toHaveBeenCalled();
    expect(mocks.summarise).not.toHaveBeenCalled();
  });
  it("need a signed-in member", async () => {
    mocks.context.mockRejectedValue(new AppError("Sign in.", { status: 401, code: "UNAUTHENTICATED" }));
    expect((await callFill({ message: "x" })).status).toBe(401);
    expect((await callSummary({ note: "x" })).status).toBe(401);
    expect(mocks.fill).not.toHaveBeenCalled();
  });
});
