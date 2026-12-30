// @vitest-environment node
import { expect, it } from "vitest";
import { BUDGET_MAX, budgetOf, formatRupees, fromLakhs, toLakhs } from "@/features/leads/lead-details";

it.each([[0, "₹0"], [50_000, "₹50,000"], [7_500_000, "₹75 L"], [7_550_000, "₹75.5 L"], [9_999_900, "₹1 Cr"], [10_000_000, "₹1 Cr"], [77_400_000, "₹7.74 Cr"]])("shows %i as %s", (value, text) => {
  expect(formatRupees(value)).toBe(text);
});

it.each([["75", 7_500_000], ["75.5", 7_550_000], ["1,250", 125_000_000], [" ", null], ["0", undefined], ["-5", undefined], ["75 L", undefined], ["1000001", undefined]])("reads %j lakhs as %s rupees", (text, value) => {
  expect(fromLakhs(text)).toBe(value);
});

it("a saved amount comes back unchanged from its box", () => {
  for (const value of [1, 50_000, 7_512_345, 9_999_999, BUDGET_MAX]) expect(fromLakhs(toLakhs(value))).toBe(value);
});

it("counts with the upper limit, or the lower one when only that is known", () => {
  expect(budgetOf({ budgetFrom: 1, budgetTo: 2 })).toBe(2);
  expect(budgetOf({ budgetFrom: 1, budgetTo: null })).toBe(1);
  expect(budgetOf({ budgetFrom: null, budgetTo: null })).toBeNull();
});
