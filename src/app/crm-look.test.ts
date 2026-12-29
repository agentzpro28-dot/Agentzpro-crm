import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard for the CRM look in globals.css. Its light and dark colour blocks weigh the same as the base dark palette, so a
 * colour set in the light block but missing from the dark one would silently keep its light value in dark mode.
 */
const CSS = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function tokens(selector: string): Map<string, string> {
  const start = CSS.indexOf(`${selector} {`);
  expect(start, `${selector} is in globals.css`).toBeGreaterThan(-1);
  const body = CSS.slice(CSS.indexOf("{", start) + 1, CSS.indexOf("}", start));
  return new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
}

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, two: string): number {
  const [light, dark] = [luminance(one), luminance(two)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const LIGHT = tokens(":root:has(.mvp-shell)");
const DARK = tokens(':root[data-theme="dark"]:has(.mvp-shell)');
// The gold main button is the same in both modes on purpose.
const SAME_IN_BOTH = ["--action", "--action-hover", "--on-action"];

describe("CRM look colours", () => {
  it("restates every light colour for dark mode", () => {
    const missing = [...LIGHT].filter(([name, value]) => value.startsWith("#") && !SAME_IN_BOTH.includes(name) && !DARK.has(name)).map(([name]) => name);
    expect(missing).toEqual([]);
  });

  it.each([["light", LIGHT], ["dark", new Map([...LIGHT, ...DARK])]] as const)("keeps text and filled buttons readable in %s mode", (_mode, palette) => {
    const pairs = [["--text", "--surface"], ["--text-muted", "--surface"], ["--text-muted", "--bg"], ["--primary", "--surface"], ["--danger", "--surface"], ["--success", "--success-bg"],
      ["--on-action", "--action"], ["--on-action", "--action-hover"], ["--on-solid", "--solid"], ["--on-solid", "--solid-hover"]];
    const faint = pairs.filter(([front, back]) => contrast(palette.get(front)!, palette.get(back)!) < 4.5).map((pair) => pair.join(" on "));
    expect(faint).toEqual([]);
  });
});
