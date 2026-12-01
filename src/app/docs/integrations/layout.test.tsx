import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import DocsIntegrationsLayout from "./layout";

vi.mock("next/navigation", () => ({ usePathname: () => "/docs/integrations/facebook" }));

afterEach(cleanup);

it("puts the logo and doc links in the left sidebar, the buttons in the top bar and the doc in main", () => {
  render(
    <DocsIntegrationsLayout>
      <article>Doc body</article>
    </DocsIntegrationsLayout>,
  );

  const sidebar = screen.getByRole("complementary");
  expect(within(sidebar).getByRole("link", { name: "AgentzPro home" })).toHaveAttribute("href", "/");
  expect(within(sidebar).getAllByRole("link", { name: "RoofandFloor" })[0]).toHaveAttribute(
    "href",
    "/docs/integrations/roofandfloor",
  );

  const topBar = screen.getByRole("banner");
  expect(within(topBar).getByRole("link", { name: "Docs" })).toHaveAttribute("href", "/docs");
  expect(within(topBar).getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
  expect(within(topBar).getByRole("link", { name: "Login" })).toHaveAttribute("href", "/login");
  // The logo is in the sidebar only, not repeated in the top bar.
  expect(within(topBar).queryByRole("link", { name: "AgentzPro home" })).toBeNull();

  expect(within(screen.getByRole("main")).getByText("Doc body")).toBeInTheDocument();
  expect(within(sidebar).queryByText("Doc body")).toBeNull();

  // The Copy page button sits with the doc, under the top bar; the top bar keeps only Docs / Pricing / Login.
  expect(within(screen.getByRole("main")).getByRole("button", { name: "Copy page" })).toBeInTheDocument();
  expect(within(topBar).queryByRole("button", { name: "Copy page" })).toBeNull();

  expect(within(screen.getByRole("contentinfo")).getByRole("link", { name: "Privacy Policy" })).toBeInTheDocument();
});
