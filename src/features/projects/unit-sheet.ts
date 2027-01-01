import {
  cleanUnitType, FACING_MAX, FLOOR_MAX, FLOOR_MIN, IMPORT_ROWS_MAX, nameKey, PRICE_MAX, PRICE_MIN, ROW_LABEL_MAX, SIZE_MAX,
  TOWER_NAME_MAX, UNIT_NUMBER_MAX, UNIT_STATUSES, UNIT_TYPE_MAX, type ImportRow, type ProjectType,
} from "@/features/projects/project-options";

export type SheetCell = string | number | boolean | Date | null | undefined;
export interface RowError { row: number; message: string }
export interface SheetResult { rows: ImportRow[]; errors: RowError[]; /** The file as a whole cannot be used. */ problem: string | null }

const COLUMNS = {
  tower: { title: "Tower", names: ["tower", "block", "wing"] },
  floor: { title: "Floor", names: ["floor", "floornumber", "floorno"] },
  rowLabel: { title: "Row", names: ["row"] },
  number: { title: "Unit number", names: ["unitnumber", "unitno", "unit", "number", "plotnumber", "plotno", "flatnumber", "flatno"] },
  type: { title: "Type", names: ["type", "unittype"] },
  sizeSqft: { title: "Size sq ft", names: ["sizesqft", "size", "areasqft", "area"] },
  facing: { title: "Facing", names: ["facing"] },
  price: { title: "Price in rupees", names: ["priceinrupees", "price", "pricers", "priceinrs"] },
  status: { title: "Status", names: ["status"] },
} as const;
type Column = keyof typeof COLUMNS;

const headerKey = (cell: SheetCell) => String(cell ?? "").toLowerCase().replace(/[^a-z]/g, "");
const textOf = (cell: SheetCell) => (cell === null || cell === undefined ? "" : String(cell).trim().replace(/\s+/g, " "));

/** undefined = not a number. */
function numberOf(cell: SheetCell): number | null | undefined {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : undefined;
  const text = textOf(cell).replace(/^(₹|rs\.?)\s*/i, "").replace(/,/g, "");
  if (!text) return null;
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : undefined;
}

/** Reads the first sheet of the units file. Every row is either usable or explained, by its number in Excel. */
export function readUnitSheet(sheet: SheetCell[][], projectType: ProjectType): SheetResult {
  const failed = (problem: string): SheetResult => ({ rows: [], errors: [], problem });
  const place = projectType === "flat" ? "floor" : "rowLabel";
  const header = (sheet[0] ?? []).map(headerKey);
  const at = Object.fromEntries((Object.keys(COLUMNS) as Column[]).map((column) =>
    [column, header.findIndex((name) => (COLUMNS[column].names as readonly string[]).includes(name))])) as Record<Column, number>;
  const missing = ([place, "number", ...(projectType === "flat" ? ["type"] as const : []), "price"] as Column[]).filter((column) => at[column] < 0);
  if (missing.length > 0) return failed(`These columns are missing in the first sheet: ${missing.map((column) => COLUMNS[column].title).join(", ")}. Use the template.`);

  const filled = sheet.map((cells, index) => ({ cells, row: index + 1 })).slice(1).filter(({ cells }) => cells.some((cell) => textOf(cell) !== ""));
  if (filled.length === 0) return failed("The file has no units in its first sheet.");
  if (filled.length > IMPORT_ROWS_MAX) return failed(`The file has ${filled.length.toLocaleString("en-IN")} units. The limit is ${IMPORT_ROWS_MAX.toLocaleString("en-IN")} in one file.`);

  const rows: ImportRow[] = [];
  const errors: RowError[] = [];
  const seen = new Map<string, number>();
  for (const { cells, row } of filled) {
    const wrong: string[] = [];
    const cell = (column: Column) => (at[column] < 0 ? null : cells[at[column]]);
    const words = (column: Column, max: number, required: boolean): string | null => {
      const text = textOf(cell(column));
      if (!text && required) wrong.push(`${COLUMNS[column].title} is missing`);
      if (text.length > max) wrong.push(`${COLUMNS[column].title} is longer than ${max} characters`);
      return text || null;
    };
    const tower = words("tower", TOWER_NAME_MAX, false);
    if (tower && projectType === "plot") wrong.push("A plot project has no towers");
    let floor: number | null = null;
    if (projectType === "flat") {
      const given = /^(g|gf|ground|ground floor)$/i.test(textOf(cell("floor"))) ? 0 : numberOf(cell("floor"));
      if (given === null) wrong.push("Floor is missing");
      else if (given === undefined || !Number.isInteger(given) || given < FLOOR_MIN || given > FLOOR_MAX) wrong.push(`Floor must be a whole number from ${FLOOR_MIN} to ${FLOOR_MAX}, or Ground`);
      else floor = given;
    }
    const rowLabel = projectType === "plot" ? words("rowLabel", ROW_LABEL_MAX, true) : null;
    const number = words("number", UNIT_NUMBER_MAX, true);
    const type = projectType === "plot" ? words("type", UNIT_TYPE_MAX, false) ?? "Plot" : words("type", UNIT_TYPE_MAX, true);
    const size = numberOf(cell("sizeSqft"));
    if (size === undefined || (size !== null && (size <= 0 || size > SIZE_MAX))) wrong.push("Size sq ft must be a number above 0");
    const facing = words("facing", FACING_MAX, false);
    const price = numberOf(cell("price"));
    if (price === null) wrong.push("Price in rupees is missing");
    else if (price === undefined || price > PRICE_MAX) wrong.push("Price in rupees must be a number, for example 7500000");
    else if (price < PRICE_MIN) wrong.push("Price is too low. Write it in full rupees: 75 lakhs is 7500000");
    const given = textOf(cell("status")).toLowerCase() || "available";
    const status = UNIT_STATUSES.find((name) => name === given);
    if (!status) wrong.push("Status must be Available, Booked or Sold");
    if (number) {
      const key = `${nameKey(tower ?? "")}|${nameKey(number)}`;
      const first = seen.get(key);
      if (first === undefined) seen.set(key, row); else wrong.push(`Unit ${number} is also in row ${first}`);
    }
    if (wrong.length > 0 || !number || !type || !status || price === null || price === undefined) { errors.push({ row, message: `${wrong.join(". ")}.` }); continue; }
    rows.push({
      row, tower, floor, rowLabel, number, type: cleanUnitType(type), sizeSqft: size === null || size === undefined ? null : Math.round(size * 100) / 100,
      facing, price: Math.round(price), status,
    });
  }
  return { rows, errors, problem: null };
}
