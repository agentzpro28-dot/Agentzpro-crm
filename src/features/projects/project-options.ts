import { BUDGET_MAX } from "@/features/leads/lead-details";

// Keep the limits in step with the checks in supabase/migrations/20270101120000_projects_and_units.sql.
export const PROJECT_TYPES = ["flat", "plot"] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];
export const UNIT_STATUSES = ["available", "booked", "sold"] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];
export const STATUS_LABELS: Record<UnitStatus, string> = { available: "Available", booked: "Booked", sold: "Sold" };

export const PROJECT_NAME_MAX = 100;
export const LOCATION_MAX = 200;
export const RERA_MAX = 100;
export const TOWER_NAME_MAX = 40;
export const TOWERS_MAX = 100;
export const FLOOR_MIN = -5;
export const FLOOR_MAX = 200;
export const ROW_LABEL_MAX = 10;
export const UNIT_NUMBER_MAX = 20;
export const UNIT_TYPE_MAX = 40;
export const FACING_MAX = 30;
export const SIZE_MAX = 9_999_999;
/** 1 lakh. 75 typed for "75 lakhs" must never be saved as 75 rupees. */
export const PRICE_MIN = 100_000;
export const PRICE_MAX = BUDGET_MAX;
export const IMPORT_ROWS_MAX = 5_000;
export const IMPORT_FILE_MAX_BYTES = 5 * 1024 * 1024;

export interface StatusCounts { available: number; booked: number; sold: number }
/** id null: the units of this project that have no tower. */
export interface TowerSummary extends StatusCounts { id: string | null; name: string | null }
export interface ProjectSummary {
  id: string; name: string; type: ProjectType; location: string | null; reraNumber: string | null;
  /** False = hidden. Only the owner receives hidden projects. */
  isActive: boolean; updatedAt: string; towers: TowerSummary[];
  /** The newest import that is not undone. Owner only. */
  lastImport: { id: string; fileName: string; unitCount: number; createdAt: string } | null;
}
export interface UnitFields {
  towerId: string | null; floor: number | null; rowLabel: string | null; number: string; type: string;
  sizeSqft: number | null; facing: string | null; price: number;
}
export interface ProjectUnit extends UnitFields { id: string; projectId: string; status: UnitStatus; updatedAt: string }
export interface ProjectFields {
  name: string; type: ProjectType; location: string | null; reraNumber: string | null; towers: { id: string | null; name: string }[];
}
/** One line of the Excel file. row is its number in Excel. */
export interface ImportRow extends Omit<UnitFields, "towerId"> { row: number; tower: string | null; status: UnitStatus }
export interface ImportOutcome {
  /** Excel rows whose unit is already in the project. Nothing is saved while there are any. */
  existing: number[]; newTowers: string[]; added: number;
}

export function countUnits(towers: StatusCounts[]): StatusCounts {
  return towers.reduce<StatusCounts>((sum, tower) => ({
    available: sum.available + tower.available, booked: sum.booked + tower.booked, sold: sum.sold + tower.sold,
  }), { available: 0, booked: 0, sold: 0 });
}

/** "3bhk" and "3-BHK" are "3 BHK", so that the same type is always written the same way. */
export function cleanUnitType(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const rooms = /^(\d(?:\.\d)?)[\s-]*(bhk|rk)$/i.exec(trimmed);
  return rooms ? `${rooms[1]} ${rooms[2].toUpperCase()}` : trimmed;
}
/** How the database compares tower names and unit numbers: capitals and spaces do not count. */
export const nameKey = (text: string) => text.replace(/\s/g, "").toLowerCase();

export function floorName(floor: number): string {
  return floor === 0 ? "ground floor" : floor < 0 ? `basement ${-floor}` : `floor ${floor}`;
}
export const unitTitle = (unit: Pick<ProjectUnit, "floor" | "number">) => `${unit.floor === null ? "Plot" : "Unit"} ${unit.number}`;

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export interface UnitLine { key: string; label: string; units: ProjectUnit[] }
/** Flats: the top floor first. Plots: row A first. Within a line, by number. */
export function unitLines(units: ProjectUnit[]): UnitLine[] {
  const lines = new Map<string, ProjectUnit[]>();
  for (const unit of units) {
    const key = unit.floor === null ? `r${nameKey(unit.rowLabel ?? "")}` : `f${unit.floor}`;
    lines.set(key, [...lines.get(key) ?? [], unit]);
  }
  return [...lines].map(([key, line]) => {
    const { floor, rowLabel } = line[0];
    return { key, label: floor === null ? rowLabel ?? "" : floor === 0 ? "G" : floor < 0 ? `B${-floor}` : String(floor), units: line.sort((a, b) => collator.compare(a.number, b.number)) };
  }).sort((a, b) => {
    const [first, second] = [a.units[0], b.units[0]];
    return first.floor !== null && second.floor !== null ? second.floor - first.floor : collator.compare(a.label, b.label);
  });
}

/** "1 unit", "5,000 units". */
export const unitCount = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "unit" : "units"}`;

/** "53 homes and plots left in 3 projects." */
export function leftText(projects: ProjectSummary[]): string {
  const left = projects.reduce((sum, project) => sum + countUnits(project.towers).available, 0);
  const types = new Set(projects.map((project) => project.type));
  const plural = (count: number, word: string) => (count === 1 ? word : `${word}s`);
  const what = types.size > 1 ? "homes and plots" : plural(left, types.has("plot") ? "plot" : "home");
  return `${left.toLocaleString("en-IN")} ${what} left in ${projects.length} ${plural(projects.length, "project")}.`;
}
