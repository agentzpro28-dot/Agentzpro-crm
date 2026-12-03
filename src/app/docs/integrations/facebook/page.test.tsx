import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import FacebookDocsPage from "./page";

afterEach(cleanup);

it("explains the Page requirements and that leads arrive on their own", () => {
  render(<FacebookDocsPage />);
  expect(screen.getByRole("heading", { level: 1, name: "Facebook Lead Ads" })).toBeInTheDocument();
  expect(screen.getByText(/advertising access/)).toBeInTheDocument();
  expect(screen.getByText("Create content")).toBeInTheDocument();
  expect(screen.getByText(/Only the company owner can connect or disconnect/)).toBeInTheDocument();
});

it("explains Meta's 90-day data access, how to keep receiving leads, and links Meta's official guide", () => {
  render(<FacebookDocsPage />);
  const heading = screen.getByRole("heading", { level: 2, name: "Keep receiving leads: Meta's 90-day data access" });
  expect(heading.closest("section")).toHaveAttribute("id", "data-access");
  expect(screen.getByText(/The expiration period for data access is 90 days, based on when the user was last active/)).toBeInTheDocument();
  expect(screen.getByText(/Data access expires only if your account is not active for more than 90 days/)).toBeInTheDocument();
  expect(screen.getByText("To keep receiving leads, keep your account active and receiving leads within every 90-day window.", { normalizer: (text) => text.replace(/\s+/g, " ").trim() })).toBeInTheDocument();
  expect(screen.getByText(/AgentzPro shows a red warning at the top of every page/)).toBeInTheDocument();
  const metaLink = screen.getByRole("link", { name: "Authentication versus data access" });
  expect(metaLink).toHaveAttribute("href", "https://developers.facebook.com/documentation/facebook-login/auth-vs-data");
  expect(metaLink).toHaveAttribute("target", "_blank");
  expect(metaLink).toHaveAttribute("rel", "noopener noreferrer");
});
