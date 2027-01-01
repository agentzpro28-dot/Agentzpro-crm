// @vitest-environment node
import { readFileSync } from "node:fs";
import { readSheet } from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import { readUnitSheet, type SheetCell } from "@/features/projects/unit-sheet";

const FLAT = ["Tower", "Floor", "Unit number", "Type", "Size sq ft", "Facing", "Price in rupees", "Status"];
const PLOT = ["Row", "Unit number", "Type", "Size sq ft", "Facing", "Price in rupees", "Status"];
const flats = (...rows: SheetCell[][]) => readUnitSheet([FLAT, ...rows], "flat");
const good: SheetCell[] = ["A", 9, "901", "3bhk", 1420, "West", 7500000, "Available"];

describe("readUnitSheet", () => {
  it("reads numbers, text numbers and an empty status", () => {
    expect(flats(good, ["A", "Ground", 1, "2 BHK", "1,050.5", null, "₹ 54,00,000", null])).toEqual({
      problem: null, errors: [], rows: [
        { row: 2, tower: "A", floor: 9, rowLabel: null, number: "901", type: "3 BHK", sizeSqft: 1420, facing: "West", price: 7500000, status: "available" },
        { row: 3, tower: "A", floor: 0, rowLabel: null, number: "1", type: "2 BHK", sizeSqft: 1050.5, facing: null, price: 5400000, status: "available" },
      ],
    });
  });

  it("skips empty rows but keeps the numbers Excel shows", () => {
    const { rows, errors } = flats(good, [null, null, "  "], ["A", 9, "902", "3 BHK", null, null, 75, null]);
    expect(rows.map((row) => row.row)).toEqual([2]);
    expect(errors).toEqual([{ row: 4, message: "Price is too low. Write it in full rupees: 75 lakhs is 7500000." }]);
  });

  it.each([
    [["A", 9.5, "1", "2 BHK", 1, null, 5000000, null], /Floor must be a whole number/],
    [["A", 201, "1", "2 BHK", 1, null, 5000000, null], /Floor must be a whole number/],
    [["A", null, null, null, null, null, null, null], "Floor is missing. Unit number is missing. Type is missing. Price in rupees is missing."],
    [["A", 9, "1", "2 BHK", "big", null, 5000000, null], /Size sq ft must be a number/],
    [["A", 9, "1", "2 BHK", -5, null, 5000000, null], /Size sq ft must be a number/],
    [["A", 9, "1", "2 BHK", 1, null, "75 L", null], /Price in rupees must be a number/],
    [["A", 9, "1", "2 BHK", 1, null, 5000000, "Held"], /Status must be Available, Booked or Sold/],
    [["A", 9, "x".repeat(21), "2 BHK", 1, null, 5000000, null], /longer than 20/],
  ] as [SheetCell[], string | RegExp][])("explains the row %j", (row, message) => {
    const { rows, errors } = flats(row);
    expect(rows).toEqual([]);
    expect(errors[0].message).toMatch(message);
  });

  it("finds a unit written twice, whatever the capitals and spaces, but allows it in another tower", () => {
    const at = (tower: string | null, number: string): SheetCell[] => [tower, 9, number, "2 BHK", null, null, 5000000, null];
    expect(flats(at("A", "9A"), at("a", "9 a"), at("B", "9A"), at(null, "9A")).errors).toEqual([{ row: 3, message: "Unit 9 a is also in row 2." }]);
  });

  it("refuses a file that cannot be used", () => {
    expect(readUnitSheet([["Floor", "Price"]], "flat").problem).toBe("These columns are missing in the first sheet: Unit number, Type. Use the template.");
    expect(readUnitSheet([], "plot").problem).toMatch(/Row, Unit number, Price in rupees/);
    expect(flats().problem).toMatch(/no units/);
    expect(flats(...Array.from({ length: 5001 }, () => good)).problem).toMatch(/5,001 units. The limit is 5,000/);
  });

  it("reads plots by row, with Plot as the usual type", () => {
    expect(readUnitSheet([PLOT, ["A", "A3", null, 1200, "East", 3700000, "sold"]], "plot").rows[0]).toMatchObject({ floor: null, rowLabel: "A", number: "A3", type: "Plot", status: "sold" });
  });

  it("counts an empty row in a real Excel file, so that the row numbers match Excel", async () => {
    const { rows, errors } = readUnitSheet(await readSheet(readFileSync("src/test/fixtures/units-empty-row.xlsx")), "flat");
    expect([rows.map((row) => row.row), errors.map((error) => error.row)]).toEqual([[2], [4]]);
  });

  it.each([["units-flats.xlsx", "flat", 3], ["units-plots.xlsx", "plot", 3]] as const)("reads our own template %s", async (name, type, examples) => {
    const file = readFileSync(`public/templates/${name}`);
    expect(readUnitSheet(await readSheet(file), type).problem).toMatch(/no units/);
    const example = readUnitSheet(await readSheet(file, "Example"), type);
    expect([example.rows.length, example.errors, example.problem]).toEqual([examples, [], null]);
    if (type === "flat") expect(example.rows[2]).toMatchObject({ number: "001", floor: 0 });
  });
});
