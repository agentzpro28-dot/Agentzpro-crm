// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/pipeline/route";
import { AppError } from "@/lib/server/app-error";

const mocks = vi.hoisted(() => ({ access: vi.fn(), board: vi.fn() }));
vi.mock("@/lib/server/auth/access", () => ({ requireCrmAccess: mocks.access }));
vi.mock("@/lib/server/pipeline-service", () => ({ getPipelineBoard: mocks.board }));
const get = (params: Record<string, string>) => GET(new Request(`http://localhost/api/pipeline?${new URLSearchParams(params)}`));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ tenantId: "a" });
  mocks.board.mockResolvedValue({ columns: {} });
});

it("reads for the signed-in member only", async () => {
  expect((await get({ tenantId: "b", lost: "1", limits: '{"Site visit":100}' })).status).toBe(200);
  expect(mocks.board).toHaveBeenCalledWith({ tenantId: "a" }, { includeLost: true, limits: { "Site visit": 100 } });
});

it.each(["nonsense", '{"New":5000}', '{"Other":10}', "[]", '{"New":"50; drop"}'])("refuses the limits %s", async (limits) => {
  expect((await get({ limits })).status).toBe(400);
  expect(mocks.board).not.toHaveBeenCalled();
});

it("reads nothing without access", async () => {
  mocks.access.mockRejectedValue(new AppError("Sign in.", { status: 401, code: "UNAUTHENTICATED" }));
  expect((await get({})).status).toBe(401);
  expect(mocks.board).not.toHaveBeenCalled();
});
