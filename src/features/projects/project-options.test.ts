import { describe, expect, it } from "vitest";
import { cleanUnitType, leftText, unitLines, type ProjectSummary, type ProjectUnit } from "@/features/projects/project-options";

const unit = (number: string, floor: number | null, rowLabel: string | null = null) => ({ id: number, number, floor, rowLabel }) as ProjectUnit;
const project = (type: "flat" | "plot", available: number) => ({ type, towers: [{ id: null, name: null, available, booked: 1, sold: 2 }] }) as ProjectSummary;

describe("project options", () => {
  it("puts the top floor first, and sorts units by number", () => {
    const lines = unitLines([unit("1002", 10), unit("22", 2), unit("1001", 10), unit("3", 2), unit("G1", 0), unit("P1", -1)]);
    expect(lines.map((line) => [line.label, line.units.map((item) => item.number).join()])).toEqual([["10", "1001,1002"], ["2", "3,22"], ["G", "G1"], ["B1", "P1"]]);
  });
  it("puts plot row A first, and joins rows written differently", () => {
    expect(unitLines([unit("B1", null, "B"), unit("A10", null, "a"), unit("A2", null, "A")]).map((line) => line.units.map((item) => item.number).join())).toEqual(["A2,A10", "B1"]);
  });
  it.each([["3bhk", "3 BHK"], ["2.5-BHK", "2.5 BHK"], [" 1  rk ", "1 RK"], ["Villa  A", "Villa A"], ["3 BHK Duplex", "3 BHK Duplex"]])("writes %s as %s", (text, clean) => expect(cleanUnitType(text)).toBe(clean));
  it("says what is left", () => {
    expect(leftText([project("flat", 40), project("plot", 13), project("flat", 0)])).toBe("53 homes and plots left in 3 projects.");
    expect(leftText([project("flat", 1)])).toBe("1 home left in 1 project.");
    expect(leftText([project("plot", 2)])).toBe("2 plots left in 1 project.");
  });
});
