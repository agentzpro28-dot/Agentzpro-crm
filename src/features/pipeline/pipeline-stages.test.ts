// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEAD_STATUSES } from "@/features/leads/lead-options";
import { ALL_STAGES, STAGE_ENTRY, nextStatus, previousStatus } from "@/features/pipeline/pipeline-stages";
import { LEAD_STAGES } from "@/features/today/lead-stages";

describe("pipeline stages", () => {
  it("the database function puts every status in the same stage as the app", () => {
    const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "20261231200000_unlabelled_leads.sql"), "utf8");
    const list = /stages \(status, stage\) as \(([\s\S]*?)\n {2}\),/.exec(sql)![1];
    const pairs = [...list.matchAll(/\('((?:[^']|'')+)', '([^']+)'\)/g)].map(([, status, stage]) => [status.replace(/''/g, "'"), stage]);
    expect(pairs).toHaveLength(LEAD_STATUSES.length);
    expect(Object.fromEntries(pairs)).toEqual(LEAD_STAGES);
  });

  it("moving into a stage gives a status of that stage", () => {
    for (const stage of ALL_STAGES) expect(LEAD_STAGES[STAGE_ENTRY[stage]]).toBe(stage);
  });

  it("the right arrow goes one stage on, and a pending visit is done first", () => {
    expect(nextStatus("New Lead")).toBe("Didn't pick the call");
    expect(nextStatus("Not reachable")).toBe("Details send via WhatsApp");
    expect(nextStatus("Site visit pending")).toBe("Site visit done");
    expect(nextStatus("Site visit done")).toBe("Final call");
    expect(nextStatus("Next project")).toBe("Sale");
    expect(nextStatus("Sale")).toBeNull();
    expect(nextStatus("Archived")).toBeNull();
  });

  it("the left arrow goes one step back, to Working instead of New Lead", () => {
    expect(previousStatus("Working")).toBeNull();
    expect(previousStatus("Didn't pick the call")).toBe("Working");
    expect(previousStatus("Site visit done")).toBe("Site visit pending");
    expect(previousStatus("Closed")).toBe("Final call");
    expect(previousStatus("Disqualified")).toBeNull();
  });
});
