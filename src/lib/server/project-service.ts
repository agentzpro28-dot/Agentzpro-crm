import "server-only";

import type { ImportOutcome, ImportRow, ProjectFields, ProjectSummary, ProjectUnit, UnitFields, UnitStatus } from "@/features/projects/project-options";
import { AppError } from "@/lib/server/app-error";
import type { CrmAccessGranted } from "@/lib/server/auth/access";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";

export interface ProjectPage { projects: ProjectSummary[]; isOwner: boolean }

/**
 * The database functions work out what this member may see and change from their own membership; the ids passed here come
 * from the verified session. See supabase/migrations/20270101120000_projects_and_units.sql.
 */
async function call<T>(access: CrmAccessGranted, name: string, args: Record<string, unknown>, failure: string): Promise<T> {
  const { data, error } = await getSupabaseAdminClient().rpc(name, { p_tenant_id: access.tenantId, p_actor_user_id: access.userId, ...args });
  if (error) throw toAppError(error, failure);
  return data as T;
}
const NOT_SAVED = "This could not be saved. Try again.";

export async function getProjects(access: CrmAccessGranted): Promise<ProjectPage> {
  return { projects: await call<ProjectSummary[]>(access, "get_projects", {}, "Projects could not be loaded."), isOwner: access.membershipRole === "owner" };
}
export function getUnits(access: CrmAccessGranted, projectId: string, towerId: string | null): Promise<ProjectUnit[]> {
  return call(access, "get_project_units", { p_project_id: projectId, p_tower_id: towerId }, "Units could not be loaded.");
}
/** projectId null adds a project. Returns its id. */
export function saveProject(access: CrmAccessGranted, projectId: string | null, seenUpdatedAt: string | null, project: ProjectFields): Promise<string> {
  return call(access, "save_project", {
    p_project_id: projectId, p_seen_updated_at: seenUpdatedAt, p_name: project.name, p_type: project.type,
    p_location: project.location, p_rera_number: project.reraNumber, p_towers: project.towers,
  }, NOT_SAVED);
}
export function setProjectActive(access: CrmAccessGranted, projectId: string, isActive: boolean): Promise<void> {
  return call(access, "set_project_active", { p_project_id: projectId, p_is_active: isActive }, NOT_SAVED);
}
export function deleteProject(access: CrmAccessGranted, projectId: string): Promise<void> {
  return call(access, "delete_project", { p_project_id: projectId }, "The project could not be deleted. Try again.");
}
/** unitId null adds an available unit. */
export function saveUnit(access: CrmAccessGranted, projectId: string, unitId: string | null, seenUpdatedAt: string | null, unit: UnitFields): Promise<ProjectUnit> {
  return call(access, "save_unit", {
    p_project_id: projectId, p_unit_id: unitId, p_seen_updated_at: seenUpdatedAt, p_tower_id: unit.towerId, p_floor: unit.floor,
    p_row_label: unit.rowLabel, p_number: unit.number, p_type: unit.type, p_size_sqft: unit.sizeSqft, p_facing: unit.facing, p_price: unit.price,
  }, NOT_SAVED);
}
/** seen: the status this person had on the screen. If it is not that any more, nothing is saved. */
export function setUnitStatus(access: CrmAccessGranted, unitId: string, seen: UnitStatus, status: UnitStatus): Promise<ProjectUnit> {
  return call(access, "set_unit_status", { p_unit_id: unitId, p_seen_status: seen, p_status: status }, NOT_SAVED);
}
export function deleteUnit(access: CrmAccessGranted, unitId: string): Promise<void> {
  return call(access, "delete_unit", { p_unit_id: unitId }, "The unit could not be deleted. Try again.");
}
export function importUnits(access: CrmAccessGranted, projectId: string, file: { importId: string; fileName: string; rows: ImportRow[]; checkOnly: boolean }): Promise<ImportOutcome> {
  return call(access, "import_units", {
    p_project_id: projectId, p_import_id: file.importId, p_file_name: file.fileName, p_rows: file.rows, p_check_only: file.checkOnly,
  }, "The units could not be imported. Nothing was saved. Try again.");
}
/** Returns how many units were removed. */
export function undoImport(access: CrmAccessGranted, projectId: string, importId: string): Promise<number> {
  return call(access, "undo_unit_import", { p_project_id: projectId, p_import_id: importId }, "The import could not be undone. Try again.");
}

function toAppError(error: { code?: string; message?: string; details?: string | null }, failure: string): AppError {
  const conflict = (message: string, code: string) => new AppError(message, { status: 409, code });
  switch (error.code) {
    case "PJ404": return new AppError("This is not there any more. The page now shows the latest.", { status: 404, code: "PROJECT_NOT_FOUND" });
    case "PJ001": return conflict("This was just changed by someone else. Check the new values and try again.", "PROJECT_CHANGED");
    case "PJ003": return conflict("Flat or plot cannot be changed once the project has units.", "PROJECT_TYPE_FIXED");
    case "PJ004": return conflict("A tower with units cannot be removed.", "TOWER_HAS_UNITS");
    case "PJ005": return conflict("A project with units or leads cannot be deleted. Hide it instead.", "PROJECT_IN_USE");
    case "PJ006": return conflict("Only an available unit can be deleted.", "UNIT_NOT_AVAILABLE");
    case "PJ007": return conflict(`This import cannot be undone, because some of its units were changed later: ${error.details ?? ""}.`, "IMPORT_CHANGED");
    case "PJ008": return conflict("This import was already undone.", "IMPORT_UNDONE");
    case "23505": return error.message?.includes("projects_") ? conflict("A project with this name already exists.", "PROJECT_NAME_USED")
      : error.message?.includes("towers_") ? conflict("Two towers cannot have the same name.", "TOWER_NAME_USED")
        : conflict("This unit number is already used here.", "UNIT_NUMBER_USED");
    case "42501": return new AppError("Only the company owner can change projects and units.", { status: 403, code: "PROJECT_FORBIDDEN" });
    case "22023": case "23514": case "23502": return new AppError("Request data is invalid.", { status: 400, code: "INVALID_REQUEST" });
    default: return new AppError(failure, { status: 500, code: "PROJECTS_FAILED", retryable: true });
  }
}
