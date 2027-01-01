// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getProjects, importUnits, saveUnit, setUnitStatus, undoImport } from "@/lib/server/project-service";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
const access = (membershipRole = "owner") => ({ tenantId: "tenant-a", userId: "user-1", membershipRole }) as never;
const IDS = { p_tenant_id: "tenant-a", p_actor_user_id: "user-1" };
const UNIT = { towerId: null, floor: 9, rowLabel: null, number: "901", type: "3 BHK", sizeSqft: null, facing: null, price: 7500000 };

beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: [], error: null }); });

describe("project service", () => {
  it("sends the member, not a role: the database decides", async () => {
    expect(await getProjects(access("employee"))).toEqual({ projects: [], isOwner: false });
    expect(mocks.rpc).toHaveBeenCalledWith("get_projects", IDS);
    await setUnitStatus(access(), "unit-1", "available", "sold");
    expect(mocks.rpc).toHaveBeenCalledWith("set_unit_status", { ...IDS, p_unit_id: "unit-1", p_seen_status: "available", p_status: "sold" });
    await saveUnit(access(), "project-1", null, null, UNIT);
    expect(mocks.rpc).toHaveBeenLastCalledWith("save_unit", {
      ...IDS, p_project_id: "project-1", p_unit_id: null, p_seen_updated_at: null, p_tower_id: null, p_floor: 9, p_row_label: null,
      p_number: "901", p_type: "3 BHK", p_size_sqft: null, p_facing: null, p_price: 7500000,
    });
    await importUnits(access(), "project-1", { importId: "i", fileName: "u.xlsx", rows: [], checkOnly: true });
    expect(mocks.rpc).toHaveBeenLastCalledWith("import_units", { ...IDS, p_project_id: "project-1", p_import_id: "i", p_file_name: "u.xlsx", p_rows: [], p_check_only: true });
  });

  it.each([
    ["PJ404", "", 404, "PROJECT_NOT_FOUND"], ["PJ001", "", 409, "PROJECT_CHANGED"], ["PJ003", "", 409, "PROJECT_TYPE_FIXED"], ["PJ004", "", 409, "TOWER_HAS_UNITS"],
    ["PJ005", "", 409, "PROJECT_IN_USE"], ["PJ006", "", 409, "UNIT_NOT_AVAILABLE"], ["PJ008", "", 409, "IMPORT_UNDONE"], ["42501", "", 403, "PROJECT_FORBIDDEN"],
    ["23505", 'duplicate key value violates unique constraint "projects_tenant_name_key"', 409, "PROJECT_NAME_USED"],
    ["23505", 'duplicate key value violates unique constraint "project_towers_name_key"', 409, "TOWER_NAME_USED"],
    ["23505", 'duplicate key value violates unique constraint "project_units_number_key"', 409, "UNIT_NUMBER_USED"],
    ["23514", "", 400, "INVALID_REQUEST"], ["57014", "", 500, "PROJECTS_FAILED"],
  ])("turns %s %s into %i %s", async (code, message, status, name) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message } });
    await expect(setUnitStatus(access(), "unit-1", "available", "sold")).rejects.toMatchObject({ status, code: name });
  });

  it("names the units that stop an undo", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PJ007", details: "101, 102" } });
    await expect(undoImport(access(), "p", "i")).rejects.toThrow("changed later: 101, 102.");
  });
});
