import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocsCopyPage } from "./docs-copy-page";

const writeText = vi.fn<(text: string) => Promise<void>>();

function stubClipboard(clipboard: unknown) {
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
}

function renderDoc() {
  render(
    <DocsCopyPage>
      <article>
        <span>Integrations</span>
        <h1>99acres</h1>
        <p>Leads arrive on their own.</p>
      </article>
    </DocsCopyPage>,
  );
}

/** Lets the clipboard promise settle. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockReset().mockResolvedValue(undefined);
  stubClipboard({ writeText });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("copies the whole doc as text with its title and link, shows Copied, then goes back to Copy page", async () => {
  renderDoc();
  fireEvent.click(screen.getByRole("button", { name: "Copy page" }));
  await settle();

  const source = `${window.location.origin}${window.location.pathname}`;
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(writeText).toHaveBeenCalledWith(`# 99acres\n\nSource: ${source}\n\nLeads arrive on their own.\n`);
  expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();

  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(screen.getByRole("button", { name: "Copy page" })).toBeInTheDocument();
});

it("shows Copy failed when the browser refuses the copy, then goes back to Copy page", async () => {
  writeText.mockRejectedValue(new Error("Write permission denied."));
  renderDoc();
  fireEvent.click(screen.getByRole("button", { name: "Copy page" }));
  await settle();

  expect(screen.getByRole("button", { name: "Copy failed" })).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(screen.getByRole("button", { name: "Copy page" })).toBeInTheDocument();
});

it("shows Copy failed when the browser has no clipboard at all", async () => {
  stubClipboard(undefined);
  renderDoc();
  fireEvent.click(screen.getByRole("button", { name: "Copy page" }));
  await settle();

  expect(screen.getByRole("button", { name: "Copy failed" })).toBeInTheDocument();
});

it("keeps Copied for a full 2 seconds after a second click", async () => {
  renderDoc();
  fireEvent.click(screen.getByRole("button", { name: "Copy page" }));
  await settle();
  act(() => {
    vi.advanceTimersByTime(1500);
  });
  fireEvent.click(screen.getByRole("button", { name: "Copied" }));
  await settle();
  act(() => {
    vi.advanceTimersByTime(1500);
  });

  expect(writeText).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(screen.getByRole("button", { name: "Copy page" })).toBeInTheDocument();
});
