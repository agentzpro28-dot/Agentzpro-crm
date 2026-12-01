import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { docToText } from "@/features/docs/doc-to-text";

// The RoofandFloor page asks the owner-only API for the owner's URL; signed out by default (the public view).
vi.mock("@/services/crm-api-client", () => ({ getRoofandFloorOverview: vi.fn() }));

const api = await import("@/services/crm-api-client");
const { ROOFANDFLOOR_DOCS_PLACEHOLDER_URL } = await import("./roofandfloor/roofandfloor-docs-url");

/** Every integration doc page, in the sidebar's order. */
const PAGES: ReadonlyArray<readonly [string, () => Promise<{ default: () => React.ReactElement }>]> = [
  ["facebook", () => import("./facebook/page")],
  ["google-ads", () => import("./google-ads/page")],
  ["webhook", () => import("./webhook/page")],
  ["99acres", () => import("./99acres/page")],
  ["magicbricks", () => import("./magicbricks/page")],
  ["housing", () => import("./housing/page")],
  ["sulekha", () => import("./sulekha/page")],
  ["nobroker", () => import("./nobroker/page")],
  ["olx-home", () => import("./olx-home/page")],
  ["roofandfloor", () => import("./roofandfloor/page")],
];

const OWNER_URL = "https://crm.agentzpro.com/api/webhooks/roofandfloor/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** The words a reader gets: decorative icons (aria-hidden, like the ⚠ on the warning headings) are left out. */
function textOf(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((decoration) => decoration.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

beforeEach(() => {
  vi.mocked(api.getRoofandFloorOverview).mockReset().mockRejectedValue(new Error("Sign in to continue."));
});
afterEach(cleanup);

describe("Copy page copies every integration doc in full", () => {
  it.each(PAGES)("%s", async (slug, load) => {
    const { default: Page } = await load();
    const { container } = render(<Page />);
    const article = container.querySelector("article")!;
    const source = `https://crm.agentzpro.com/docs/integrations/${slug}`;
    const text = docToText(article, source);

    expect(text.startsWith(`# ${textOf(article.querySelector("h1")!)}\n\nSource: ${source}\n\n`)).toBe(true);
    for (const heading of Array.from(article.querySelectorAll("h2"))) {
      expect(text).toContain(`\n## ${textOf(heading)}\n`);
    }
    for (const heading of Array.from(article.querySelectorAll("h3"))) {
      expect(text).toContain(`**${textOf(heading)}**`);
    }
    for (const sample of Array.from(article.querySelectorAll("pre"))) {
      expect(text).toContain(`\`\`\`\n${(sample.textContent ?? "").trim()}\n\`\`\``);
    }
    const tableRules = text.split("\n").filter((line) => /^\| --- (\| --- )*\|$/.test(line));
    expect(tableRules).toHaveLength(article.querySelectorAll("table").length);
    expect(text).not.toMatch(/\[object |undefined/);
  });
});

it("RoofandFloor: the signed-in owner sees their own URL, but Copy page copies the placeholder instead", async () => {
  vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ integration: { url: OWNER_URL } } as never);
  const { default: Page } = await import("./roofandfloor/page");
  const { container } = render(<Page />);
  expect(await screen.findByText(OWNER_URL)).toBeInTheDocument();

  const text = docToText(container.querySelector("article")!, "https://crm.agentzpro.com/docs/integrations/roofandfloor");
  expect(text).toContain(`- URL: \`${ROOFANDFLOOR_DOCS_PLACEHOLDER_URL}\`\n`);
  expect(text).not.toContain(OWNER_URL);
  expect(text).not.toContain("shown only to you");
});
