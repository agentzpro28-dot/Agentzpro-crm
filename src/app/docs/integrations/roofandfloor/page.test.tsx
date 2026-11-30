import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/services/crm-api-client", () => ({ getRoofandFloorOverview: vi.fn() }));

const { default: RoofandFloorDocsPage } = await import("./page");
const { ROOFANDFLOOR_DOCS_PLACEHOLDER_URL } = await import("./roofandfloor-docs-url");
const api = await import("@/services/crm-api-client");

const OWNER_URL = "https://crm.agentzpro.com/api/webhooks/roofandfloor/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

beforeEach(() => {
  // Signed out (the public view): the owner-only API refuses.
  vi.mocked(api.getRoofandFloorOverview).mockReset().mockRejectedValue(new Error("Sign in to continue."));
});
afterEach(cleanup);

it("is RoofandFloor's own spec page: the owner sends the URL and this page, and asks for a test lead", () => {
  render(<RoofandFloorDocsPage />);
  expect(screen.getByRole("heading", { level: 1, name: "RoofandFloor" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 3, name: "Generate your webhook URL" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 3, name: "Send it to RoofandFloor" })).toBeInTheDocument();
  expect(screen.getByText(/Send RoofandFloor your webhook URL and the link to this page yourself\./)).toHaveTextContent("Send RoofandFloor your webhook URL and the link to this page yourself. Ask them to push your leads to this URL as per this spec and send a test lead.");
  expect(screen.getByRole("heading", { level: 3, name: "Check that leads arrive" })).toBeInTheDocument();
  expect(screen.getByText(/Requires an active RoofandFloor package/)).toBeInTheDocument();
  expect(screen.queryByText(/account manager/)).not.toBeInTheDocument();
  expect(screen.queryByText(/99acres|MagicBricks|Sulekha|Housing|NoBroker|OLX/)).not.toBeInTheDocument();
});

it("gives the endpoint: POST, JSON, the optional API-Key header, one lead, the limits; the placeholder URL when not the signed-in owner", async () => {
  render(<RoofandFloorDocsPage />);
  const section = screen.getByRole("heading", { level: 2, name: "Endpoint and method" }).closest("section")!;
  expect(within(section).getByText(ROOFANDFLOOR_DOCS_PLACEHOLDER_URL)).toBeInTheDocument();
  expect(ROOFANDFLOOR_DOCS_PLACEHOLDER_URL).toBe("https://<your-domain>/api/webhooks/roofandfloor/<YOUR_TOKEN>");
  expect(section).toHaveTextContent("Method: POST");
  expect(section).toHaveTextContent("Header: Content-Type: application/json");
  expect(section).toHaveTextContent("Optional header: API-Key: <token>. The token is the last part of the webhook URL. If it is sent, it must match, or the lead is refused (401).");
  expect(section).toHaveTextContent("One lead per request, up to 64 KB and 100 fields.");
  expect(section).toHaveTextContent("Every lead needs a mobile number or an email.");
  expect(section).toHaveTextContent("Also accepted: form data (normal or multipart), and GET with the fields as URL parameters.");
  await Promise.resolve();
  expect(screen.queryByText(OWNER_URL)).not.toBeInTheDocument();
});

it("shows the signed-in owner their own webhook URL, from the owner-only API", async () => {
  vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ canManage: true, hasIntegration: true, disconnected: false, integration: { url: OWNER_URL, apiKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", lastLeadAt: null, previousUrl: null, paused: false, failedRequests: [] } });
  render(<RoofandFloorDocsPage />);
  expect(await screen.findByText(OWNER_URL)).toBeInTheDocument();
  expect(screen.getByText("(your company's own URL, shown only to you as the signed-in owner)")).toBeInTheDocument();
  expect(screen.queryByText(ROOFANDFLOOR_DOCS_PLACEHOLDER_URL)).not.toBeInTheDocument();
});

it("keeps the placeholder for a signed-in employee (no URL in the answer)", async () => {
  vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ canManage: false, hasIntegration: true, disconnected: false, integration: null });
  render(<RoofandFloorDocsPage />);
  await Promise.resolve();
  expect(await screen.findByText(ROOFANDFLOOR_DOCS_PLACEHOLDER_URL)).toBeInTheDocument();
});

it("lists the spec fields: mobile or email required, the rest optional, with the other names accepted", () => {
  render(<RoofandFloorDocsPage />);
  const section = screen.getByRole("heading", { level: 2, name: "Fields" }).closest("section")!;
  const row = (field: string) => within(section).getByRole("rowheader", { name: field }).closest("tr")!;
  for (const field of ["enquiry_id", "name", "project", "city", "locality", "budget", "property_type", "message", "submitted_at"]) {
    expect(row(field)).toHaveTextContent("Optional");
  }
  expect(row("mobile")).toHaveTextContent("Required if no email");
  expect(row("email")).toHaveTextContent("Required if no mobile");
  expect(row("name")).toHaveTextContent("lead_name, customer_name, full_name, user_name");
  expect(row("mobile")).toHaveTextContent("phone, phone_number, mobile_number, contact_number, contact");
  expect(row("email")).toHaveTextContent("email_id, customer_email, user_email");
  expect(row("project")).toHaveTextContent("project_name, property_name, listing_name, title");
  expect(row("locality")).toHaveTextContent("location, area, micro_market, sub_locality");
  expect(row("budget")).toHaveTextContent("price, max_budget, budget_range");
  expect(row("property_type")).toHaveTextContent("bhk, configuration, unit_type, category");
  expect(row("message")).toHaveTextContent("comments, query, remarks, description, notes");
  expect(row("enquiry_id")).toHaveTextContent("lead_id, id, reference_id, inquiry_id");
  expect(row("submitted_at")).toHaveTextContent("created_at, lead_date, timestamp, date");
  expect(section).toHaveTextContent("any field not in this table is kept with the lead under its own name, so no data is lost.");
  expect(section).toHaveTextContent("Idempotency: Send the same enquiry_id on retries so duplicate leads are not created.");
});

it("shows the spec's sample request exactly", () => {
  render(<RoofandFloorDocsPage />);
  const section = screen.getByRole("heading", { level: 2, name: "Sample request" }).closest("section")!;
  expect(JSON.parse(section.querySelector("pre")!.textContent!)).toEqual({
    enquiry_id: "RF123456", name: "Ravi Kumar", mobile: "9876543210", email: "ravi@example.com", project: "Green Valley Phase 2", city: "Chennai",
    locality: "OMR", budget: "80L-1Cr", property_type: "2BHK", message: "Interested in site visit", submitted_at: "2026-11-30T10:15:00+05:30",
  });
});

it("lists every reply code with its reason, and says a lead is saved only on 200 with accepted 1", () => {
  render(<RoofandFloorDocsPage />);
  const section = screen.getByRole("heading", { level: 2, name: "What AgentzPro replies" }).closest("section")!;
  const row = (code: string) => within(section).getByRole("rowheader", { name: code }).closest("tr")!;
  expect(within(section).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["200", "400", "401", "404", "413", "415", "429", "500"]);
  expect(row("200")).toHaveTextContent('Lead saved ("success": true, "accepted": 1). A retry with the same enquiry_id, or a phone number already saved as a lead, also gets this, with "duplicate": true; no second lead is created.');
  expect(row("400")).toHaveTextContent('"Mobile number or email not found."');
  expect(row("401")).toHaveTextContent('"Wrong API key."');
  expect(row("404")).toHaveTextContent("invalid webhook URL or token");
  expect(row("404")).toHaveTextContent('"Unknown webhook."');
  expect(row("413")).toHaveTextContent('"Payload too large."');
  expect(row("415")).toHaveTextContent('"The body is not JSON, form data or URL parameters."');
  expect(row("429")).toHaveTextContent("rate limit exceeded. Retry later");
  expect(row("500")).toHaveTextContent("server error. Retry.");
  expect(section).toHaveTextContent('A lead is saved only when the reply is 200 with "accepted": 1.');
  expect(section).toHaveTextContent('An empty request (a URL check) gets 200 with "accepted": 0 and "message": "Webhook ready".');
});

it("warns clearly not to click Regenerate URL without a real reason: old URL and API key 7 days, then leads are lost", () => {
  render(<RoofandFloorDocsPage />);
  const heading = screen.getByRole("heading", { level: 2, name: /Warning: Do not click "Regenerate URL" without a real reason/ });
  const warning = heading.closest<HTMLElement>("[role='note']")!;
  expect(warning).toHaveTextContent("When you click it, a new webhook URL and a new API key are created.");
  expect(warning).toHaveTextContent("Your old webhook URL and API key keep working for only 7 days from the time you create the new URL. After 7 days, the old URL will not accept any leads.");
  expect(warning).toHaveTextContent("Within these 7 days, send RoofandFloor the new URL and the new API key.");
  expect(warning).toHaveTextContent("If the new URL is not connected within 7 days, your RoofandFloor leads will be lost. AgentzPro is not responsible for these lost leads. It is fully your responsibility.");
});

it("explains Disconnect: at once with no confirmation, every lead refused (old URL too), old leads stay, new URL to connect again", () => {
  render(<RoofandFloorDocsPage />);
  const note = screen.getByRole("heading", { level: 2, name: /Disconnect RoofandFloor/ }).closest<HTMLElement>("[role='note']")!;
  expect(note).toHaveTextContent("Click Disconnect on the RoofandFloor card to stop receiving RoofandFloor leads. It works at once, with no confirmation.");
  expect(note).toHaveTextContent("This includes your old URL during its 7 days after a Regenerate.");
  expect(note).toHaveTextContent("To receive RoofandFloor leads again, click Generate new webhook URL and send the new URL to RoofandFloor. The disconnected URL never works again.");
  expect(screen.getAllByRole("note")).toHaveLength(2);
});
