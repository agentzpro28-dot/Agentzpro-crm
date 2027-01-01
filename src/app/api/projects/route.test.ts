// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/projects/route";
import * as project from "@/app/api/projects/[id]/route";
import * as units from "@/app/api/projects/[id]/units/route";
import * as imports from "@/app/api/projects/[id]/import/route";
import * as unit from "@/app/api/units/[id]/route";
import { AppError } from "@/lib/server/app-error";

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  service: { getProjects: vi.fn(), getUnits: vi.fn(), saveProject: vi.fn(), setProjectActive: vi.fn(), deleteProject: vi.fn(), saveUnit: vi.fn(), setUnitStatus: vi.fn(), deleteUnit: vi.fn(), importUnits: vi.fn(), undoImport: vi.fn() },
}));
vi.mock("@/lib/server/auth/access", () => ({ requireCrmAccess: mocks.access }));
vi.mock("@/lib/server/project-service", () => mocks.service);

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const SEEN = "2026-12-31T12:00:00.123456+00:00";
const ME = { tenantId: "a" };
const PROJECT = { name: "Tambaram Flats", type: "flat", location: null, reraNumber: null, towers: [{ id: null, name: "A" }] };
const UNIT = { towerId: null, floor: 9, rowLabel: null, number: "901", type: "3 BHK", sizeSqft: 1420, facing: "West", price: 7500000 };
const ROW = { row: 2, tower: "A", floor: 9, rowLabel: null, number: "901", type: "3 BHK", sizeSqft: null, facing: null, price: 7500000, status: "available" };
const request = (method: string, body?: unknown, query = "") => new Request(`http://localhost/x${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const at = (id = ID) => ({ params: Promise.resolve({ id }) });
const saved = () => Object.values(mocks.service).some((call) => call.mock.calls.length > 0);

beforeEach(() => { vi.clearAllMocks(); mocks.access.mockResolvedValue(ME); for (const call of Object.values(mocks.service)) call.mockResolvedValue({}); });

describe("projects API", () => {
  it("sends each request for the signed-in member only", async () => {
    expect((await GET(request("GET", undefined, "?tenantId=b"))).status).toBe(200);
    expect(mocks.service.getProjects).toHaveBeenCalledWith(ME);
    expect((await POST(request("POST", { ...PROJECT, name: " Tambaram Flats ", location: " " }))).status).toBe(201);
    expect(mocks.service.saveProject).toHaveBeenLastCalledWith(ME, null, null, PROJECT);
    await project.PATCH(request("PATCH", { action: "save", seenUpdatedAt: SEEN, project: PROJECT }), at());
    expect(mocks.service.saveProject).toHaveBeenLastCalledWith(ME, ID, SEEN, PROJECT);
    await project.PATCH(request("PATCH", { action: "active", isActive: false }), at());
    expect(mocks.service.setProjectActive).toHaveBeenCalledWith(ME, ID, false);
    await project.DELETE(request("DELETE"), at());
    expect(mocks.service.deleteProject).toHaveBeenCalledWith(ME, ID);
    await units.GET(request("GET", undefined, `?tower=${OTHER}`), at());
    expect(mocks.service.getUnits).toHaveBeenLastCalledWith(ME, ID, OTHER);
    await units.GET(request("GET"), at());
    expect(mocks.service.getUnits).toHaveBeenLastCalledWith(ME, ID, null);
    await units.POST(request("POST", { ...UNIT, type: "3bhk" }), at());
    expect(mocks.service.saveUnit).toHaveBeenLastCalledWith(ME, ID, null, null, UNIT);
    await unit.PATCH(request("PATCH", { action: "save", projectId: OTHER, seenUpdatedAt: SEEN, unit: UNIT }), at());
    expect(mocks.service.saveUnit).toHaveBeenLastCalledWith(ME, OTHER, ID, SEEN, UNIT);
    await unit.PATCH(request("PATCH", { action: "status", seen: "available", status: "sold" }), at());
    expect(mocks.service.setUnitStatus).toHaveBeenCalledWith(ME, ID, "available", "sold");
    await unit.DELETE(request("DELETE"), at());
    expect(mocks.service.deleteUnit).toHaveBeenCalledWith(ME, ID);
    const file = { importId: OTHER, fileName: "u.xlsx", checkOnly: false, rows: [ROW] };
    expect((await imports.POST(request("POST", file), at())).status).toBe(200);
    expect(mocks.service.importUnits).toHaveBeenCalledWith(ME, ID, file);
    await imports.DELETE(request("DELETE", undefined, `?import=${OTHER}`), at());
    expect(mocks.service.undoImport).toHaveBeenCalledWith(ME, ID, OTHER);
  });

  it.each([
    [{ ...UNIT, price: 75 }], [{ ...UNIT, price: 7500000.5 }], [{ ...UNIT, floor: null }], [{ ...UNIT, rowLabel: "A" }], [{ ...UNIT, floor: 201 }],
    [{ ...UNIT, number: " " }], [{ ...UNIT, towerId: "1" }], [{ ...UNIT, sizeSqft: 0 }], [{ ...UNIT, status: "sold" }], [{ ...UNIT, tenantId: "b" }],
  ])("refuses the unit %j", async (body) => { expect((await units.POST(request("POST", body), at())).status).toBe(400); expect(saved()).toBe(false); });

  it.each([
    [{ ...PROJECT, name: "" }], [{ ...PROJECT, type: "villa" }], [{ ...PROJECT, towers: [{ id: null, name: "" }] }], [{ ...PROJECT, towers: Array.from({ length: 101 }, () => ({ id: null, name: "A" })) }],
  ])("refuses the project %#", async (body) => { expect((await POST(request("POST", body))).status).toBe(400); expect(saved()).toBe(false); });

  it.each([[[]], [Array.from({ length: 5001 }, () => ROW)], [[{ ...ROW, price: 75 }]], [[{ ...ROW, status: "held" }]], [[{ ...ROW, extra: 1 }]]])("refuses import rows %#", async (rows) => {
    expect((await imports.POST(request("POST", { importId: OTHER, fileName: "u.xlsx", checkOnly: true, rows }), at())).status).toBe(400);
    expect(saved()).toBe(false);
  });

  it("refuses bad ids and unknown actions", async () => {
    const answers = await Promise.all([
      project.PATCH(request("PATCH", { action: "active", isActive: true }), at("1 or 1=1")), project.DELETE(request("DELETE"), at("x")), units.GET(request("GET", undefined, "?tower=x"), at()),
      imports.DELETE(request("DELETE"), at()), unit.DELETE(request("DELETE"), at("x")), unit.PATCH(request("PATCH", { action: "hold" }), at()),
      unit.PATCH(request("PATCH", { action: "status", status: "sold" }), at()), project.PATCH(request("PATCH", { action: "save", seenUpdatedAt: "now", project: PROJECT }), at()),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 400));
    expect(saved()).toBe(false);
  });

  it("does nothing without access", async () => {
    mocks.access.mockRejectedValue(new AppError("Sign in.", { status: 401, code: "UNAUTHENTICATED" }));
    const answers = await Promise.all([
      GET(request("GET")), POST(request("POST", PROJECT)), project.DELETE(request("DELETE"), at()), units.GET(request("GET"), at()), units.POST(request("POST", UNIT), at()),
      imports.POST(request("POST", {}), at()), imports.DELETE(request("DELETE", undefined, `?import=${OTHER}`), at()), unit.PATCH(request("PATCH", {}), at()), unit.DELETE(request("DELETE"), at()),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 401));
    expect(saved()).toBe(false);
  });
});
