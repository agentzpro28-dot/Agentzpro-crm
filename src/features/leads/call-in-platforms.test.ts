// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CALL_IN_PLATFORMS, LEAD_SOURCES } from "@/features/leads/lead-options";

/**
 * Guard for the "+" form's "Came from": every lead platform (every lead source except Telecaller) must be offered once
 * the company has it connected. The app takes CALL_IN_PLATFORMS from LEAD_SOURCES, but the database decides which ones
 * are connected and which may be saved. This reads the newest migration that defines each of the three database parts
 * and fails, naming the platform, when a platform is missing from one of them (Webhook and the seven portals once were).
 */

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const FILES = readdirSync(MIGRATIONS).filter((file) => file.endsWith(".sql")).sort();

/** The SQL from `start` to the first `end` after it, in the newest migration that has `start`. */
function newestDefinition(start: RegExp, end: string): { file: string; sql: string } {
  for (const file of [...FILES].reverse()) {
    const text = readFileSync(join(MIGRATIONS, file), "utf8");
    const match = start.exec(text);
    if (!match) continue;
    const stop = text.indexOf(end, match.index);
    return { file, sql: text.slice(match.index, stop === -1 ? undefined : stop) };
  }
  throw new Error(`No migration matches ${start}`);
}

const PLATFORMS_FN = newestDefinition(/function public\.call_in_platforms\(\)/, "$$;");
const CONNECTED_FN = newestDefinition(/function public\.call_in_platform_connected\(/, "$$;");
const CAME_FROM_CHECK = newestDefinition(/add constraint lead_data_came_from_check check/, "not valid;");

describe("call-in \"Came from\" platforms", () => {
  it("are every lead source except Telecaller, in Source-filter order", () => {
    expect(CALL_IN_PLATFORMS).toEqual(LEAD_SOURCES.filter((source) => source !== "telecaller"));
  });

  it.each(CALL_IN_PLATFORMS)("%s is listed by call_in_platforms(), in the same order", (platform) => {
    const array = /array\[([^\]]*)\]/.exec(PLATFORMS_FN.sql)?.[1] ?? "";
    const listed = [...array.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(listed, PLATFORMS_FN.file).toContain(platform);
    expect(listed.indexOf(platform), PLATFORMS_FN.file).toBe(CALL_IN_PLATFORMS.indexOf(platform));
  });

  it.each(CALL_IN_PLATFORMS)("%s has its own connected check in call_in_platform_connected()", (platform) => {
    expect(CONNECTED_FN.sql, CONNECTED_FN.file).toContain(`when '${platform}' then exists (`);
  });

  it.each(CALL_IN_PLATFORMS)("%s may be saved by lead_data_came_from_check", (platform) => {
    expect(CAME_FROM_CHECK.sql, CAME_FROM_CHECK.file).toContain(`'${platform}'`);
  });
});
