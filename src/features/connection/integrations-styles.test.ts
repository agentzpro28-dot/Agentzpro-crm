import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard for the Integrations page (/connection). It reads the cards' source and their CSS and fails, naming the file
 * and the class, when:
 *  - a class name used in a className has no CSS (rows of buttons once shipped with no spacing because button-group,
 *    and the Facebook Page list, never had any CSS);
 *  - a styles.X used by a card is missing from the CSS module that card imports;
 *  - a filled button (not button--secondary) has no colour class of its own, or that class has no fixed background
 *    readable behind white text (buttons once fell back to the theme's pale dark-mode blue and red).
 */

const ROOT = process.cwd();
const DIR = join(ROOT, "src", "features", "connection");
const CARD_FILES = readdirSync(DIR).filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx")).sort();
const GLOBAL_CSS = stripComments(readFileSync(join(ROOT, "src", "app", "globals.css"), "utf8"));
const MODULE_CSS = readdirSync(DIR).filter((file) => file.endsWith(".cssModule.css")).map((file) => stripComments(readFileSync(join(DIR, file), "utf8")));

type ClassName = { file: string; staticTokens: string[]; moduleRefs: string[]; raw: string };

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when the CSS has a selector for exactly this class (".name" not followed by more of a class name). */
function hasClassSelector(css: string, name: string): boolean {
  return new RegExp(`\\.${escapeRegExp(name)}(?![\\w-])`).test(css);
}

/** A template literal's text split into its static text (each ${...} replaced by a marker) and its expressions. */
function splitTemplate(template: string): { text: string; expressions: string[] } {
  let text = "";
  const expressions: string[] = [];
  for (let index = 0; index < template.length; index += 1) {
    if (template[index] === "$" && template[index + 1] === "{") {
      let depth = 1;
      let end = index + 2;
      while (end < template.length && depth > 0) {
        if (template[end] === "{") depth += 1;
        if (template[end] === "}") depth -= 1;
        end += 1;
      }
      expressions.push(template.slice(index + 2, end - 1));
      text += "\u0000";
      index = end - 1;
    } else {
      text += template[index];
    }
  }
  return { text, expressions };
}

/** Every className in a card: static class names (partial names built with ${...} are skipped) and styles.X used. */
function classNames(file: string): ClassName[] {
  const source = readFileSync(join(DIR, file), "utf8");
  const found: ClassName[] = [];
  for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{(styles\.\w+)\})/g)) {
    const [raw, plain, template, moduleRef] = match;
    if (plain !== undefined) found.push({ file, staticTokens: plain.split(/\s+/).filter(Boolean), moduleRefs: [], raw });
    else if (moduleRef !== undefined) found.push({ file, staticTokens: [], moduleRefs: [moduleRef.slice("styles.".length)], raw });
    else {
      const { text, expressions } = splitTemplate(template);
      const staticTokens = text.split(/\s+/).filter((token) => token && !token.includes("\u0000"));
      const moduleRefs = expressions.flatMap((expression) => [...expression.matchAll(/styles\.(\w+)/g)].map((ref) => ref[1]));
      found.push({ file, staticTokens, moduleRefs, raw });
    }
  }
  return found;
}

/** The CSS module a card imports as `styles`, or null when it has none. */
function importedModule(file: string): { name: string; css: string } | null {
  const match = readFileSync(join(DIR, file), "utf8").match(/import styles from "(?:\.\/|@\/features\/connection\/)([\w-]+\.module\.css)"/);
  return match ? { name: match[1], css: stripComments(readFileSync(join(DIR, match[1]), "utf8")) } : null;
}

/** Hex backgrounds set by rules whose selector names this class. */
function hexBackgrounds(css: string, name: string): string[] {
  const colours: string[] = [];
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!hasClassSelector(rule[1], name)) continue;
    for (const declaration of rule[2].matchAll(/background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,8})\b/g)) colours.push(declaration[1]);
  }
  return colours;
}

function contrastWithWhite(hex: string): number {
  const digits = hex.slice(1);
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits.slice(0, 6);
  const [red, green, blue] = [0, 2, 4].map((start) => parseInt(full.slice(start, start + 2), 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return 1.05 / (luminance + 0.05);
}

const ALL = CARD_FILES.flatMap(classNames);

describe("Integrations page styles", () => {
  it("reads the cards' class names (the guard itself works)", () => {
    expect(CARD_FILES).toEqual(expect.arrayContaining(["connection-page-client.tsx", "google-ads-connection-card.tsx", "custom-webhook-connection-card.tsx", "portal-integration-card.tsx"]));
    expect(ALL.length).toBeGreaterThan(100);
    expect(ALL.some((entry) => entry.moduleRefs.length > 0)).toBe(true);
    // The dark theme's pale blue / red must fail the readability check; the fixed blue / red must pass.
    expect(contrastWithWhite("#6aa5ff")).toBeLessThan(4.5);
    expect(contrastWithWhite("#ff8080")).toBeLessThan(4.5);
    expect(contrastWithWhite("#1f6feb")).toBeGreaterThanOrEqual(4.5);
    expect(contrastWithWhite("#c62828")).toBeGreaterThanOrEqual(4.5);
  });

  it("gives every class name used on the page a CSS rule", () => {
    const missing = new Set<string>();
    for (const entry of ALL) {
      for (const token of entry.staticTokens) {
        const styled = hasClassSelector(GLOBAL_CSS, token) || MODULE_CSS.some((css) => new RegExp(`:global\\(\\.${escapeRegExp(token)}(?![\\w-])`).test(css));
        if (!styled) missing.add(`${entry.file}: "${token}" has no CSS`);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });

  it("finds every styles.X a card uses in the CSS module that card imports", () => {
    const missing = new Set<string>();
    for (const file of CARD_FILES) {
      const cssModule = importedModule(file);
      for (const entry of ALL.filter((item) => item.file === file)) {
        for (const ref of entry.moduleRefs) {
          if (!cssModule) missing.add(`${file}: styles.${ref} but no CSS module is imported`);
          else if (!hasClassSelector(cssModule.css, ref)) missing.add(`${file}: styles.${ref} is not in ${cssModule.name}`);
        }
      }
    }
    expect([...missing].sort()).toEqual([]);
  });

  it("gives every filled button its own fixed colour that stays readable behind white text", () => {
    const problems: string[] = [];
    for (const entry of ALL) {
      if (!entry.staticTokens.includes("button") || entry.staticTokens.includes("button--secondary")) continue;
      const globalColours = entry.staticTokens.filter((token) => token !== "button" && token !== "button--danger");
      if (globalColours.length === 0 && entry.moduleRefs.length === 0) {
        problems.push(`${entry.file}: ${entry.raw} has no colour class (it falls back to the theme colour, pale in dark mode)`);
        continue;
      }
      const cssModule = importedModule(entry.file);
      const colours = [
        ...globalColours.map((name) => ({ name, backgrounds: hexBackgrounds(GLOBAL_CSS, name) })),
        ...entry.moduleRefs.map((name) => ({ name, backgrounds: cssModule ? hexBackgrounds(cssModule.css, name) : [] })),
      ];
      for (const { name, backgrounds } of colours) {
        if (backgrounds.length === 0) problems.push(`${entry.file}: "${name}" sets no fixed background colour`);
        for (const hex of backgrounds) {
          const ratio = contrastWithWhite(hex);
          if (ratio < 4.5) problems.push(`${entry.file}: "${name}" background ${hex} is only ${ratio.toFixed(2)}:1 behind white text`);
        }
      }
    }
    expect([...new Set(problems)].sort()).toEqual([]);
  });
});
