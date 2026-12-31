// @vitest-environment node
import { describe, expect, it } from "vitest";
import { findPhones, maskContacts, normaliseDigits, numbersAreWritten, onlyIfWritten, toRupees, unmaskForReading } from "@/lib/server/ai-text";

describe("findPhones", () => {
  it.each([
    ["Call 9876543210 now", ["9876543210"]],
    ["98765 43210", ["98765 43210"]],
    ["+91 98765-43210.", ["+91 98765 43210"]],
    ["+919876543210", ["+919876543210"]],
    ["ph:09876543210", ["09876543210"]],
    ["9876543210 75 lakhs", ["9876543210"]],
    ["9876543210 or +91 98765 43210, wife 9123456780", ["9876543210", "9123456780"]],
    ["Dubai +971501234567", ["+971501234567"]],
    ["044 23456789", ["044 23456789"]],
    ["Ravi,9876543210", ["9876543210"]],
    ["Ph.9876543210", ["9876543210"]],
    ["98765.43210", ["98765 43210"]],
    ["98765 - 43210", ["98765 43210"]],
    ["(044) 24345678", ["044 24345678"]],
    ["(98765) 43210", ["98765 43210"]],
    ["98765 (43210)", ["98765 43210"]],
    ["+91 (98765) 43210", ["+91 98765 43210"]],
    ["+971 (50) 123-4567", ["+971 50 123 4567"]],
    ["98765\u201343210", ["98765 43210"]],
    ["\u202a+91 98765\u200b43210\u202c", ["+91 98765 43210"]],
    ["7.5 cr, 9876543210", ["9876543210"]],
    ["75 9876543210", ["9876543210"]],
  ])("%s", (text, expected) => expect(findPhones(text)).toEqual(expected));

  it.each(["budget 7500000", "75,00,000 to 85,00,000", "7500000-8500000", "1200 sqft, 2 BHK, 600028", "10000000", "28-12-2026 at 11", "7000-8000 sqft", "65.50 to 70.25 lakhs", "50,60,70 lakhs", "70 (75) lakhs, 2 BHK (1200 sqft)", "65\u201370 lakhs"])("never takes a price, area, pincode or date: %s", (text) => {
    expect(findPhones(text)).toEqual([]);
    expect(maskContacts(text)).toBe(text);
  });
});

describe("maskContacts", () => {
  it("hides numbers, emails and every part of the known name, in any script", () => {
    expect(maskContacts("Karthik Raja (karthik.r@mail.co.in, 98765 43210) wants 2 BHK. RAJA will call", { name: "Karthik Raja" })).toBe("[NAME] ([EMAIL], [PHONE]) wants 2 BHK. [NAME] will call");
    expect(maskContacts("கார்த்திக் வருவார்", { name: "கார்த்திக்" })).toBe("[NAME] வருவார்");
  });
  it("leaves longer words and initials alone, and copes with odd names", () => {
    expect(maskContacts("Rajasthan plot, A block", { name: "Raja A" })).toBe("Rajasthan plot, A block");
    expect(maskContacts("ok (test", { name: "(test [a" })).toBe("ok ([NAME]");
    expect(maskContacts("hello", { name: null, phone: null, email: null })).toBe("hello");
  });
  it("hides the lead's own number and email in any form, also a number our rules would not know", () => {
    expect(maskContacts("office 2434 5678, mail RAVI@home", { phone: "24345678", email: "ravi@home" })).toBe("office [PHONE], mail [EMAIL]");
    expect(maskContacts("(98765) 43210 wants 75 lakhs", { phone: "+919876543210" })).toBe("([PHONE] wants 75 lakhs");
    expect(maskContacts("budget 75", { phone: "75" })).toBe("budget 75");
  });
  it("reads Tamil and Hindi digits", () => {
    expect(findPhones(normaliseDigits("௯௮௭௬௫௪௩௨௧௦"))).toEqual(["9876543210"]);
    expect(maskContacts(normaliseDigits("९८७६५ ४३२१०, ७५ lakh"))).toBe("[PHONE], 75 lakh");
  });
  it("turns placeholders the AI repeats into words", () => expect(unmaskForReading("[NAME] gave [PHONE]")).toBe("the buyer gave the phone number"));
});

describe("checking what the AI read", () => {
  it("keeps a name only when it is written in the message", () => {
    expect(onlyIfWritten("priya  sharma", "Hi I am Priya Sharma")).toBe("priya  sharma");
    expect(onlyIfWritten("Priya S", "Hi I am Karthik")).toBeNull();
    expect(onlyIfWritten("[NAME]", "[NAME]")).toBeNull();
    expect(onlyIfWritten(" ", "x")).toBeNull();
  });
  it.each([
    [75, "lakh", "around 75 lakhs", 7_500_000],
    [75, "lakh", "Rs 75,00,000", 7_500_000],
    [1.5, "crore", "1.5 cr", 15_000_000],
    [7_500_000, "rupees", "75L", 7_500_000],
    [80, "lakh", "around 75 lakhs", null],
    [75, "none", "75", null],
    [0, "lakh", "no budget", null],
    [-5, "lakh", "5", null],
    [99_999_999, "crore", "99999999", null],
  ] as const)("reads %s %s in \"%s\" as %s", (amount, unit, text, expected) => expect(toRupees(amount, unit, text, 100_000_000_000)).toBe(expected));
  it("refuses a need with a number nobody wrote", () => {
    expect(numbersAreWritten("2 BHK, Tambaram", "need 2bhk in tambaram")).toBe(true);
    expect(numbersAreWritten("3 BHK", "need 2bhk")).toBe(false);
  });
});
