import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocsBackToTop } from "./docs-back-to-top";

function setScrollY(y: number) {
  Object.defineProperty(window, "scrollY", { configurable: true, value: y });
}

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: reduce }));
}

beforeEach(() => {
  setScrollY(0);
  stubReducedMotion(false);
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setScrollY(0);
});

it("is hidden at the top of the page", () => {
  render(<DocsBackToTop />);
  expect(screen.queryByRole("button", { name: "Back to top" })).toBeNull();
});

it("appears after scrolling down and hides again back at the top", () => {
  render(<DocsBackToTop />);
  act(() => {
    setScrollY(900);
    fireEvent.scroll(window);
  });
  expect(screen.getByRole("button", { name: "Back to top" })).toBeInTheDocument();

  act(() => {
    setScrollY(0);
    fireEvent.scroll(window);
  });
  expect(screen.queryByRole("button", { name: "Back to top" })).toBeNull();
});

it("shows straight away when the page opens already scrolled down", () => {
  setScrollY(1200);
  render(<DocsBackToTop />);
  expect(screen.getByRole("button", { name: "Back to top" })).toBeInTheDocument();
});

it("scrolls smoothly to the top when clicked", () => {
  setScrollY(900);
  render(<DocsBackToTop />);
  fireEvent.click(screen.getByRole("button", { name: "Back to top" }));
  expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
});

it("jumps to the top without animation when the reader prefers reduced motion", () => {
  stubReducedMotion(true);
  setScrollY(900);
  render(<DocsBackToTop />);
  fireEvent.click(screen.getByRole("button", { name: "Back to top" }));
  expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
});

it("stops listening to scrolling once the page is left", () => {
  const removeListener = vi.spyOn(window, "removeEventListener");
  const { unmount } = render(<DocsBackToTop />);
  unmount();
  expect(removeListener).toHaveBeenCalledWith("scroll", expect.any(Function));
});
