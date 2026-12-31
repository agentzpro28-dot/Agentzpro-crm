// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEAD_STATUSES } from "@/features/leads/lead-options";
import { canGiveFeedback, pickupClock, visitWhen } from "@/features/site-visits/visit-format";
import { PICKUP_TYPES, VISIT_RESULTS, needsNextStep } from "@/features/site-visits/visit-options";
import { VISIT_TITLE } from "@/features/today/today-actions";

const TZ = "Asia/Kolkata";
const NOW = new Date("2026-12-31T05:00:00Z"); // 10:30 in India

it.each([
  ["2026-12-31T05:00:00Z", "Today, 10:30 AM"], ["2027-01-01T10:30:00Z", "Tomorrow, 4:00 PM"], ["2026-12-30T10:30:00Z", "Yesterday, 4:00 PM"],
  ["2026-12-26T10:30:00Z", "Sat, 26 Dec, 4:00 PM"], ["2027-01-04T10:30:00Z", "Mon, 4 Jan 2027, 4:00 PM"],
])("shows %s as %s", (value, text) => {
  expect(visitWhen(value, TZ, NOW)).toBe(text);
});

it("feedback opens on the visit's day on the company clock, not the browser's", () => {
  // 11:30 PM on 31 December in India, then 12:15 AM on 1 January.
  expect(canGiveFeedback("2026-12-31T18:00:00Z", TZ, NOW)).toBe(true);
  expect(canGiveFeedback("2026-12-31T18:45:00Z", TZ, NOW)).toBe(false);
  expect(canGiveFeedback("2026-12-31T18:45:00Z", "America/New_York", NOW)).toBe(true);
  expect(canGiveFeedback("2026-12-20T10:00:00Z", TZ, NOW)).toBe(true);
});

it.each([["00:05", "12:05 AM"], ["10:15", "10:15 AM"], ["12:00", "12:00 PM"], ["17:30", "5:30 PM"]])("pickup %s is %s", (time, text) => {
  expect(pickupClock(time)).toBe(text);
});

describe("the migration and the app agree", () => {
  const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "20261231120000_site_visits.sql"), "utf8");
  const listed = (column: string) => [...new RegExp(`check \\(${column} in \\(([^)]*)\\)`).exec(sql)![1].matchAll(/'([^']+)'/g)].map((match) => match[1]);

  it("on pickup types and results", () => {
    expect(listed("pickup_type")).toEqual([...PICKUP_TYPES]);
    expect(listed("result")).toEqual([...VISIT_RESULTS]);
  });
  it("on which results have a fixed next step", () => {
    const fixed = /if p_result in \(([^)]*)\)/.exec(sql)![1];
    for (const result of VISIT_RESULTS) expect(fixed.includes(`'${result}'`)).toBe(!needsNextStep(result));
  });
  it("on what a site visit task is called, and on real statuses", () => {
    expect(sql).toContain(`= '${VISIT_TITLE.toLowerCase()}'`);
    expect(sql).toContain(`'${VISIT_TITLE}', p_due_at`);
    const statuses = [...sql.matchAll(/v_next_status := '([^']+)'/g)].map((match) => match[1]);
    expect(statuses).toHaveLength(4);
    for (const status of statuses) expect(LEAD_STATUSES).toContain(status);
  });
});
