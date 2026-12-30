import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LeadNeedCard } from "@/features/leads/lead-need-card";

const EMPTY = { need: null, budgetFrom: null, budgetTo: null };
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const stub = (status: number, body: unknown) => { const mock = vi.fn(async () => new Response(JSON.stringify(body), { status })); vi.stubGlobal("fetch", mock); return mock; };
afterEach(() => vi.unstubAllGlobals());

it("saves the need and the budget in whole rupees", async () => {
  const mock = stub(200, { need: "2 BHK, Tambaram", budgetFrom: 5_000_000, budgetTo: 7_550_000 });
  render(<LeadNeedCard leadId="lead-1" details={EMPTY} />);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  type("Need", " 2 BHK, Tambaram "); type("Budget from (lakhs)", "50"); type("Budget to (lakhs)", "75.5");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved");
  const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
  expect([url, init.method, JSON.parse(String(init.body))]).toEqual(["/api/leads/lead-1", "PATCH", { details: { need: "2 BHK, Tambaram", budgetFrom: 5_000_000, budgetTo: 7_550_000 } }]);
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("an emptied budget is removed", async () => {
  const mock = stub(200, EMPTY);
  render(<LeadNeedCard leadId="lead-1" details={{ need: null, budgetFrom: null, budgetTo: 4_000_000 }} />);
  expect(screen.getByRole("textbox", { name: "Budget to (lakhs)" })).toHaveValue("40");
  type("Budget to (lakhs)", "");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mock).toHaveBeenCalled());
  expect(JSON.parse(String((mock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ details: EMPTY });
});

it.each([["abc", "", /number in lakhs/], ["80", "70", /cannot be more/]])("refuses from %j to %j without sending it", (from, to, text) => {
  const mock = stub(200, EMPTY);
  render(<LeadNeedCard leadId="lead-1" details={EMPTY} />);
  type("Budget from (lakhs)", from); type("Budget to (lakhs)", to);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(mock).not.toHaveBeenCalled();
});

it("keeps what was typed when the save fails", async () => {
  stub(500, { error: { message: "The lead could not be updated." } });
  render(<LeadNeedCard leadId="lead-1" details={EMPTY} />);
  type("Need", "Plot");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The lead could not be updated.");
  expect(screen.getByRole("textbox", { name: "Need" })).toHaveValue("Plot");
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});
