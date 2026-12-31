import { describe, expect, it } from "vitest";
import { whyFirst } from "@/features/today/today-format";
import type { TodayLead } from "@/lib/server/today-service";

const lead = (label: TodayLead["label"]) => ({ label, daysLate: 0, task: null }) as TodayLead;

describe("whyFirst", () => {
  it("names a real label, and leaves out Unlabelled and Not Interested", () => {
    expect(whyFirst(lead("Hot"))).toBe("New lead that arrived today and has not been called yet. This is a Hot lead.");
    for (const label of ["Unlabelled", "Not Interested"] as const) expect(whyFirst(lead(label))).toBe("New lead that arrived today and has not been called yet.");
  });
});
