import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toReadableLabel } from "@/lib/date-utils";
import { displayValue } from "@/components/ui";
import { LEAD_STATUSES } from "@/features/leads/lead-options";
import { LeadsPageClient } from "@/features/leads/leads-page-client";
import { LEADS_CHANGED_EVENT } from "@/components/task-bell";
import { SHOW_NEW_LEADS_EVENT } from "@/lib/live-events";

// The Source filter's connection checks (useLeadSources). By default the company uses every source.
const sourceChecks = vi.hoisted(() => ({ connection: vi.fn(), google: vi.fn(), webhook: vi.fn(), portals: vi.fn(), magicbricks: vi.fn(), housing: vi.fn(), sulekha: vi.fn(), nobroker: vi.fn(), olxHome: vi.fn(), roofandfloor: vi.fn() }));
vi.mock("@/services/crm-api-client", () => ({ getConnectionOverview: sourceChecks.connection, getGoogleAdsOverview: sourceChecks.google, getCustomWebhookOverview: sourceChecks.webhook, getPortalIntegrationStatuses: sourceChecks.portals, getMagicbricksStatus: sourceChecks.magicbricks, getHousingStatus: sourceChecks.housing, getSulekhaStatus: sourceChecks.sulekha, getNoBrokerStatus: sourceChecks.nobroker, getOlxHomeStatus: sourceChecks.olxHome, getRoofandFloorStatus: sourceChecks.roofandfloor }));
beforeEach(() => {
  sourceChecks.connection.mockReset().mockResolvedValue({ connectionStatus: "active", pages: [{ id: "page-1", status: "active" }] });
  sourceChecks.google.mockReset().mockResolvedValue({ connection: null, hasWebhook: true, webhookStopped: false, needsReconnect: false });
  sourceChecks.webhook.mockReset().mockResolvedValue({ canManage: true, hasWebhook: true, webhookStopped: false, webhook: null });
  sourceChecks.portals.mockReset().mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: false }] });
  sourceChecks.magicbricks.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  sourceChecks.housing.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  sourceChecks.sulekha.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  sourceChecks.nobroker.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  sourceChecks.olxHome.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  sourceChecks.roofandfloor.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
});

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe("lead display helpers", () => {
  it("shows missing values as an em dash", () => {
    expect(displayValue(null)).toBe("—");
    expect(displayValue("")).toBe("—");
    expect(displayValue("Kumar")).toBe("Kumar");
  });

  it("renders readable dynamic lead fields without raw JSON", () => {
    render(
      <dl>
        <dt>{toReadableLabel("preferred_location")}</dt>
        <dd>Anna Nagar</dd>
      </dl>,
    );

    expect(screen.getByText("Preferred Location")).toBeInTheDocument();
    expect(screen.queryByText(/{"preferred_location"/)).not.toBeInTheDocument();
  });
});

const PAGE_ID = "11111111-1111-4111-8111-111111111111";
const FILTER_OPTIONS = {
  pages: [{ id: PAGE_ID, name: "Chennai Homes" }],
  // Two ads on the same Page, the case the Ad filter exists for.
  ads: [{ id: "6301-karuvi", name: "karuvi" }, { id: "6302-aruvi", name: "aruvi" }],
  defaultAdId: null,
  // The Google Ads Campaign filter's choices, shaped as list_google_lead_campaigns returns them.
  campaigns: [{ id: "22334455", name: "Chennai Villas" }, { id: "99887766", name: "Coimbatore Plots" }],
  hasUnattributedCampaign: true,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * Stands in for the three lead endpoints and records the body of every request, so a test can
 * assert exactly which filters the Download button sent.
 *
 * The export stub rejects a body carrying `page`/`pageSize` the way the real route does — its
 * schema is strict and holds no pagination fields, because an export returns every matching row.
 * Sending one there is what used to 400 every download, so the stub reproduces that contract
 * rather than accepting anything: put a pagination field back and these tests fail.
 */
type DummyLead = { id: string; leadgenId?: string; leadName: string | null; phone: string | null; facebookPage: string; adName: string; leadDate: string; status: string; label: string; labelSource?: string; source?: string };

/** `filterOptions` may be a list: the n-th filters load gets the n-th entry (the last one repeats). */
/** The cursor the real query route returns: the newest lead's created_at exactly as Postgres writes it. */
const CURSOR = "2026-11-05T09:30:12.123456+00:00";

function stubLeadApi(dummyLeads: DummyLead[] = [], patchOptions: { fail?: boolean } = {}, filterOptions: Record<string, unknown> | Array<Record<string, unknown>> = FILTER_OPTIONS) {
  const sent = {
    query: [] as Array<Record<string, unknown>>, export: [] as Array<Record<string, unknown>>, deletes: [] as string[], patches: [] as Array<{ id: string; body: Record<string, unknown> }>, filterLoads: 0,
    // The "new leads" bar: the query route's cursor (undefined = the route left it out because it could not be read),
    // and the reply of /api/leads/new-count, whose request bodies are recorded.
    cursor: CURSOR as string | null | undefined, newCountReply: { status: 200, count: 0 }, newCounts: [] as Array<Record<string, unknown>>,
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/leads/filters")) {
      sent.filterLoads += 1;
      return jsonResponse(Array.isArray(filterOptions) ? filterOptions[Math.min(sent.filterLoads, filterOptions.length) - 1] : filterOptions);
    }
    if (url === "/api/leads/query") {
      sent.query.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      const remaining = dummyLeads.filter((lead) => !sent.deletes.includes(lead.id)).map((lead) => sent.patches.filter((patch) => patch.id === lead.id).reduce((current, patch) => ({ ...current, ...patch.body, labelSource: "telecaller" }), lead));
      return jsonResponse({ items: remaining, total: remaining.length, timezone: "Asia/Kolkata", ...(sent.cursor === undefined ? {} : { cursor: sent.cursor }) });
    }
    if (url === "/api/leads/new-count") {
      sent.newCounts.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      const { status, count } = sent.newCountReply;
      return status === 200 ? jsonResponse({ count }) : jsonResponse({ error: { message: "New leads could not be checked." } }, status);
    }
    if (url === "/api/leads/export") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if ("pageSize" in body || "page" in body) return jsonResponse({ error: { message: "Request data is invalid." } }, 400);
      sent.export.push(body);
      return new Response("Lead Name,Email,Phone\r\nKumar,kumar@example.com,9999999999", { status: 200, headers: { "content-type": "text/csv" } });
    }
    const patchMatch = /^\/api\/leads\/([^/]+)$/.exec(url);
    if (patchMatch && init?.method === "PATCH") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (patchOptions.fail) return jsonResponse({ error: { message: `The ${"status" in body ? "status" : "label"} could not be updated.` } }, 500);
      sent.patches.push({ id: patchMatch[1], body });
      return jsonResponse({ id: patchMatch[1], status: body.status ?? "New Lead", label: body.label ?? "Warm", labelSource: "telecaller" });
    }
    if (url === "/api/leads/bulk-delete" && init?.method === "POST") {
      const { ids } = JSON.parse(String(init.body)) as { ids: string[] };
      sent.deletes.push(...ids);
      return jsonResponse({ deletedIds: ids });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  return sent;
}

/** What the table adds to the filters of every load. */
const TABLE = { pageSize: 50, sortField: "strength", withDetails: true };

const downloadedFiles: string[] = [];

async function chooseFilter(field: string, option: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: field }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

function clickDownload() {
  fireEvent.click(screen.getByRole("button", { name: "Download" }));
}

/** Renders the page and waits for its first lead load, so later assertions read settled state. */
async function renderLeadsPage(sent: ReturnType<typeof stubLeadApi>) {
  render(<LeadsPageClient />);
  await waitFor(() => expect(sent.query).toHaveLength(1));
  await screen.findByRole("button", { name: "Ad" });
}

describe("downloading leads as CSV", () => {
  beforeEach(() => {
    downloadedFiles.length = 0;
    URL.createObjectURL = vi.fn(() => "blob:leads");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function mockClick(this: HTMLAnchorElement) {
      downloadedFiles.push(this.download);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("downloads every lead when no filter is applied", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    // Filters only: no pagination field, and nothing that would narrow the export.
    expect(sent.export[0]).toEqual({ quickFilter: "all" });
    expect(downloadedFiles).toEqual(["agentzpro-leads.csv"]);
    expect(screen.queryByText("Leads could not be exported.")).not.toBeInTheDocument();
  });

  it("downloads only the selected ad's leads when one ad is filtered", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    await chooseFilter("Ad", /karuvi/);
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ adId: "6301-karuvi" }));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "all", adId: "6301-karuvi" });
    expect(sent.export[0]).not.toHaveProperty("adId", "6302-aruvi");
    expect(downloadedFiles).toEqual(["agentzpro-leads.csv"]);
  });

  it("downloads today's leads only while the quick range is on", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("button", { name: "Today's Leads" }));
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ quickFilter: "today" }));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "today" });
  });

  it("downloads the exact intersection when Page, Ad, Status and a date range are combined", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    await chooseFilter("Page", "Chennai Homes");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ pageRecordId: PAGE_ID }));
    await chooseFilter("Ad", /karuvi/);
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ adId: "6301-karuvi" }));
    await chooseFilter("Status", "New Lead");

    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-09-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ dateFrom: "2026-09-01", dateTo: "2026-09-10" }));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({
      quickFilter: "all",
      status: "New Lead",
      dateFrom: "2026-09-01",
      dateTo: "2026-09-10",
      pageRecordId: PAGE_ID,
      adId: "6301-karuvi",
    });
    expect(downloadedFiles).toEqual(["agentzpro-leads.csv"]);
    expect(screen.queryByText("Leads could not be exported.")).not.toBeInTheDocument();
  });

  it("carries a Label and a search term into the export as well", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    await chooseFilter("Label", "Hot");
    fireEvent.change(screen.getByPlaceholderText(/Search leads/), { target: { value: " Kumar " } });
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ label: "Hot", search: "Kumar" }));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "all", label: "Hot", search: "Kumar" });
  });

  it("exports exactly the filters behind the rows on screen", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    await chooseFilter("Ad", /^aruvi/);
    await chooseFilter("Status", "Working");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ adId: "6302-aruvi", status: "Working" }));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    // The table request is the same filters plus its page size; the CSV must never diverge from it.
    const { pageSize, sortField, withDetails, ...tableFilters } = sent.query.at(-1) as Record<string, unknown>;
    expect({ pageSize, sortField, withDetails }).toEqual(TABLE);
    expect(sent.export[0]).toEqual(tableFilters);
  });

  it("downloads with every filter applied at once: search, Page, Ad, Status, Label and a date range", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    fireEvent.change(screen.getByPlaceholderText(/Search leads/), { target: { value: "Kumar" } });
    await chooseFilter("Page", "Chennai Homes");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ pageRecordId: PAGE_ID }));
    await chooseFilter("Ad", /karuvi/);
    await chooseFilter("Status", "New Lead");
    await chooseFilter("Label", "Hot");
    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-09-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    const everyFilter = {
      quickFilter: "all",
      search: "Kumar",
      pageRecordId: PAGE_ID,
      adId: "6301-karuvi",
      status: "New Lead",
      label: "Hot",
      dateFrom: "2026-09-01",
      dateTo: "2026-09-10",
    };
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject(everyFilter));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual(everyFilter);
    expect(downloadedFiles).toEqual(["agentzpro-leads.csv"]);
    expect(screen.queryByText("Leads could not be exported.")).not.toBeInTheDocument();
  });

  /**
   * The quick range wins over From/To inside the query service, so the UI must never leave both on:
   * a date chip that filters nothing would misdescribe both the table and the downloaded CSV.
   */
  it("drops a From/To range when Today's Leads is switched on, and exports only today", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-09-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ dateFrom: "2026-09-01", dateTo: "2026-09-10" }));

    fireEvent.click(screen.getByRole("button", { name: "Today's Leads" }));
    await waitFor(() => expect(sent.query.at(-1)).toEqual({ quickFilter: "today", ...TABLE }));
    expect(screen.queryByLabelText(/Remove Date filter/)).not.toBeInTheDocument();

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "today" });
  });

  it("switches Today's Leads off when a From/To range is applied, and exports that range", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("button", { name: "Today's Leads" }));
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ quickFilter: "today" }));

    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-09-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(sent.query.at(-1)).toEqual({ quickFilter: "all", dateFrom: "2026-09-01", dateTo: "2026-09-10", ...TABLE }));
    expect(screen.queryByLabelText(/Remove Range filter/)).not.toBeInTheDocument();

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    // The range the user asked for survives, instead of being silently replaced by today.
    expect(sent.export[0]).toEqual({ quickFilter: "all", dateFrom: "2026-09-01", dateTo: "2026-09-10" });
  });

  it("keeps every other filter intact when the date filters swap", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    await chooseFilter("Ad", /karuvi/);
    await chooseFilter("Status", "New Lead");
    fireEvent.click(screen.getByRole("button", { name: "Today's Leads" }));
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ quickFilter: "today", adId: "6301-karuvi", status: "New Lead" }));

    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-09-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "all", adId: "6301-karuvi", status: "New Lead", dateFrom: "2026-09-01", dateTo: "2026-09-10" });
  });

  /**
   * The server answers a request with only one of dateFrom/dateTo with "Select a valid inclusive date range."
   * Separate From and To chips let you remove one date and send exactly that, so the range is one chip now.
   */
  it("shows the applied range as one Date chip whose X clears both dates together", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-10-20" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-10-25" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ dateFrom: "2026-10-20", dateTo: "2026-10-25" }));
    expect(screen.queryByLabelText(/Remove From filter/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Remove To filter/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove Date filter: 2026-10-20 → 2026-10-25" }));
    await waitFor(() => expect(sent.query.at(-1)).toEqual({ quickFilter: "all", ...TABLE }));
    expect(screen.queryByLabelText(/Remove Date filter/)).not.toBeInTheDocument();
    // Every request carried both dates or neither.
    for (const body of sent.query) expect("dateFrom" in body).toBe("dateTo" in body);

    clickDownload();
    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "all" });
  });

  /** A typed date skips the calendar's min/max, so Apply itself must refuse what the server would reject. */
  it("keeps Apply off for a From date after the To date and for a year with too many digits", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toBeDisabled();

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-10-25" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-10-20" } });
    expect(apply).toBeDisabled();
    fireEvent.click(apply);

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "20262-10-20" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-10-25" } });
    expect(screen.getByLabelText("From")).toHaveValue("20262-10-20");
    expect(apply).toBeDisabled();
    fireEvent.click(apply);

    // Neither bad range was sent, and the popover is still open for the user to correct it.
    expect(sent.query.every((body) => !("dateFrom" in body) && !("dateTo" in body))).toBe(true);
    expect(screen.getByRole("dialog", { name: "Date range filter" })).toBeInTheDocument();

    // From and To on the same day is a valid one-day range.
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-10-25" } });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ dateFrom: "2026-10-25", dateTo: "2026-10-25" }));
  });

  it("keeps the export unfiltered again after Clear all", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);

    await chooseFilter("Ad", /karuvi/);
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ adId: "6301-karuvi" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(sent.query.at(-1)).toEqual({ quickFilter: "all", ...TABLE }));

    clickDownload();

    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "all" });
  });
});

const DUMMY_LEADS: DummyLead[] = [
  { id: "lead-1", leadName: "Dummy One", phone: "9999999991", facebookPage: "Chennai Homes", adName: "karuvi", leadDate: "2026-09-15T02:00:00Z", status: "New Lead", label: "Warm" },
  { id: "lead-2", leadName: "Dummy Two", phone: "9999999992", facebookPage: "Chennai Homes", adName: "aruvi", leadDate: "2026-09-16T02:00:00Z", status: "New Lead", label: "Hot" },
];

describe("deleting leads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("has one checkbox per lead row and a Delete button that starts disabled", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    await renderLeadsPage(sent);

    expect(screen.getByRole("checkbox", { name: "Select Dummy One" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Dummy Two" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    expect(screen.getByRole("button", { name: "Delete (1)" })).toBeEnabled();
  });

  it("warns the deletion is permanent, then deletes the checked lead once confirmed and notifies success", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    const confirmSpy = vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    const alertSpy = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("cannot be undone"));
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("never be recovered"));

    const filterLoadsBefore = sent.filterLoads;
    await waitFor(() => expect(sent.deletes).toEqual(["lead-1"]));
    await waitFor(() => expect(screen.queryByText("Dummy One")).not.toBeInTheDocument());
    expect(screen.getByText("Dummy Two")).toBeInTheDocument();
    expect(alertSpy).toHaveBeenCalledWith(expect.stringContaining("1 lead"));
    // The deleted lead may have been the last of a campaign: the filter choices reload.
    await waitFor(() => expect(sent.filterLoads).toBeGreaterThan(filterLoadsBefore));
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  it("deletes every checked lead when several are selected at once", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy Two" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (2)" }));

    await waitFor(() => expect(sent.deletes.sort()).toEqual(["lead-1", "lead-2"]));
    await waitFor(() => expect(screen.getByText("No leads yet.")).toBeInTheDocument());
  });

  it("deletes nothing when the user cancels the confirmation popup", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    vi.spyOn(globalThis, "confirm").mockReturnValue(false);
    const alertSpy = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));

    expect(sent.deletes).toEqual([]);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(screen.getByText("Dummy One")).toBeInTheDocument();
  });

  it("deletes the whole selection with one request, not one per lead", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy Two" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (2)" }));

    await waitFor(() => expect(sent.deletes).toEqual(["lead-1", "lead-2"]));
    const deleteRequests = vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === "/api/leads/bulk-delete");
    expect(deleteRequests).toHaveLength(1);
  });

  it("shows the server's error and keeps the row when the delete request fails", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    const alertSpy = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/leads/filters")) return jsonResponse(FILTER_OPTIONS);
      if (url === "/api/leads/query") { sent.query.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return jsonResponse({ items: DUMMY_LEADS, total: DUMMY_LEADS.length, timezone: "Asia/Kolkata" }); }
      if (url === "/api/leads/bulk-delete" && init?.method === "POST") return jsonResponse({ error: { message: "This lead cannot be deleted because other records still reference it.", details: { deletedIds: [] } } }, 409);
      throw new Error(`Unexpected request: ${url}`);
    }));
    await renderLeadsPage(sent);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));

    await screen.findByText("This lead cannot be deleted because other records still reference it.");
    expect(screen.getByText("Dummy One")).toBeInTheDocument();
    expect(alertSpy).not.toHaveBeenCalled();
  });
});

function triggerFor(kind: "label" | "status", name = "Dummy One") {
  return screen.getByRole("button", { name: `Change ${kind} for ${name}` });
}

function choose(kind: "label" | "status", option: string, name = "Dummy One") {
  fireEvent.click(triggerFor(kind, name));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

describe("editing a lead's label", () => {
  afterEach(() => vi.restoreAllMocks());

  it("warns before saving, and does not send a request when the warning is declined", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    const confirmSpy = vi.spyOn(globalThis, "confirm").mockReturnValue(false);
    await renderLeadsPage(sent);

    const select = triggerFor("label");
    choose("label", "Hot");

    expect(confirmSpy).toHaveBeenCalledWith("Change label from Warm to Hot? This will be saved as the final label.");
    expect(sent.patches).toEqual([]);
    expect(select.textContent).toBe("Warm");
  });

  it("saves the new label and shows the Telecaller source once the warning is confirmed", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    await renderLeadsPage(sent);

    const select = triggerFor("label");
    choose("label", "Hot");

    await waitFor(() => expect(sent.patches).toEqual([{ id: "lead-1", body: { label: "Hot" } }]));
    await waitFor(() => expect(select.textContent).toBe("Hot"));
    expect(screen.getByText("Telecaller")).toBeInTheDocument();
  });

  it("does not send a request when the same label is re-selected", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    const confirmSpy = vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    await renderLeadsPage(sent);

    choose("label", "Warm");

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(sent.patches).toEqual([]);
  });

  it("shows the server's error and leaves the label unchanged when the save fails", async () => {
    const sent = stubLeadApi(DUMMY_LEADS, { fail: true });
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    await renderLeadsPage(sent);

    const select = triggerFor("label");
    choose("label", "Hot");

    await screen.findByText("The label could not be updated.");
    expect(select.textContent).toBe("Warm");
  });
});

describe("editing a lead's status", () => {
  afterEach(() => vi.restoreAllMocks());

  it("offers all 15 statuses and defaults a new lead to New Lead", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    await renderLeadsPage(sent);

    expect(triggerFor("status").textContent).toBe("New Lead");
    fireEvent.click(triggerFor("status"));
    const names = screen.getAllByRole("option").map((option) => option.textContent);
    expect(names).toEqual([...LEAD_STATUSES]);
    expect(names).toHaveLength(15);
    expect(names).not.toContain("All statuses");
  });

  it("does not send a request when the same status is re-selected", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    const confirmSpy = vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    await renderLeadsPage(sent);

    choose("status", "New Lead");

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(sent.patches).toEqual([]);
  });
});

describe("opening the leads page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens on all leads with no filter applied, even when the account has a newest ad", async () => {
    const queries: Array<Record<string, unknown>> = [];
    let filtersServed = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/leads/filters")) { filtersServed = true; return jsonResponse({ ...FILTER_OPTIONS, defaultAdId: "6301-karuvi" }); }
      if (url === "/api/leads/query") { queries.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return jsonResponse({ items: [], total: 0, timezone: "Asia/Kolkata" }); }
      throw new Error(`Unexpected request: ${url}`);
    }));
    render(<LeadsPageClient />);
    await waitFor(() => expect(filtersServed).toBe(true));
    await screen.findByRole("button", { name: "Ad" });
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries.every((body) => !("adId" in body))).toBe(true);
    expect(screen.queryByText("karuvi")).not.toBeInTheDocument();
  });
});

describe("Source filter lists only the sources the company uses", () => {
  // The dropdown toggles on click, so it is opened exactly once, after both connection checks have answered.
  const listedSources = async () => {
    await waitFor(() => expect(sourceChecks.google).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    return (await screen.findAllByRole("option")).map((option) => option.textContent);
  };

  it("a new company with nothing connected sees only Telecaller", async () => {
    stubLeadApi();
    sourceChecks.connection.mockResolvedValue({ connectionStatus: "not_connected", pages: [] });
    sourceChecks.google.mockResolvedValue({ connection: null, hasWebhook: false, webhookStopped: false, needsReconnect: false });
    sourceChecks.webhook.mockResolvedValue({ canManage: true, hasWebhook: false, webhookStopped: false, webhook: null });
    render(<LeadsPageClient />);
    expect(await listedSources()).toEqual(["All sources", "Telecaller"]);
  });

  it("a company with Facebook, Google Ads and a webhook connected sees all four", async () => {
    stubLeadApi();
    render(<LeadsPageClient />);
    expect(await listedSources()).toEqual(["All sources", "Facebook", "Telecaller", "Google Ads", "Webhook"]);
  });

  it("filters by a connected source and never offers one the company doesn't use", async () => {
    const sent = stubLeadApi();
    sourceChecks.google.mockResolvedValue({ connection: null, hasWebhook: false, webhookStopped: false, needsReconnect: false });
    sourceChecks.webhook.mockResolvedValue({ canManage: true, hasWebhook: false, webhookStopped: false, webhook: null });
    render(<LeadsPageClient />);
    expect(await listedSources()).toEqual(["All sources", "Facebook", "Telecaller"]);
    fireEvent.click(screen.getByRole("option", { name: "Facebook" }));
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "facebook" }));
  });

  it("offers Webhook only once the company created its webhook, and keeps it after Stop", async () => {
    stubLeadApi();
    sourceChecks.webhook.mockResolvedValue({ canManage: true, hasWebhook: false, webhookStopped: true, webhook: null });
    render(<LeadsPageClient />);
    expect(await listedSources()).toContain("Webhook");
  });
});

describe("Webhook source on /leads", () => {
  it("shows a webhook lead with its lead_id, 'Webhook' and the source it named", async () => {
    stubLeadApi([{ id: "lead-1", leadgenId: "lp-42", leadName: "John Doe", phone: "9876543210", facebookPage: "Webhook", adName: "Landing Page", leadDate: "2026-11-11T06:30:00Z", status: "New Lead", label: "Warm", source: "custom_webhook" }]);
    render(<LeadsPageClient />);
    const row = (await screen.findByText("John Doe")).closest("tr")!;
    expect(within(row).getByText("lp-42")).toBeInTheDocument();
    expect(within(row).getByText("Webhook")).toBeInTheDocument();
    expect(within(row).getByText("Landing Page")).toBeInTheDocument();
    expect(within(row).queryByRole("img", { name: "Added by telecaller" })).not.toBeInTheDocument();
  });

  it("drops a Facebook Page and ad when switching to Webhook, and greys Page and Ad out with no Campaign filter", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    await chooseFilter("Page", "Chennai Homes");
    await chooseFilter("Ad", /karuvi/);
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ pageRecordId: PAGE_ID, adId: "6301-karuvi" }));

    await waitFor(() => expect(sourceChecks.webhook).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    await chooseFilter("Source", "Webhook");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "custom_webhook" }));
    expect(sent.query.at(-1)).not.toHaveProperty("pageRecordId");
    expect(sent.query.at(-1)).not.toHaveProperty("adId");
    expect(screen.getByRole("button", { name: "Page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ad" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
  });
});

describe("99acres source on /leads", () => {
  it("offers 99acres only once the company generated its 99acres URL, after Webhook", async () => {
    stubLeadApi();
    const { unmount } = render(<LeadsPageClient />);
    await waitFor(() => expect(sourceChecks.portals).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["All sources", "Facebook", "Telecaller", "Google Ads", "Webhook"]);
    unmount();
    sourceChecks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    render(<LeadsPageClient />);
    await waitFor(() => expect(sourceChecks.portals).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["All sources", "Facebook", "Telecaller", "Google Ads", "Webhook", "99acres"]);
  });

  it("shows a 99acres lead with 99acres's lead id, '99acres' and the project", async () => {
    stubLeadApi([{ id: "lead-1", leadgenId: "ENQ-1", leadName: "Ravi Kumar", phone: "9876543210", facebookPage: "99acres", adName: "Green Valley", leadDate: "2026-11-17T06:30:00Z", status: "New Lead", label: "Warm", source: "99acres" }]);
    render(<LeadsPageClient />);
    const row = (await screen.findByText("Ravi Kumar")).closest("tr")!;
    expect(within(row).getByText("ENQ-1")).toBeInTheDocument();
    expect(within(row).getByText("99acres")).toBeInTheDocument();
    expect(within(row).getByText("Green Valley")).toBeInTheDocument();
  });

  it("drops a Facebook Page and ad when switching to 99acres, and greys Page and Ad out", async () => {
    sourceChecks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    await chooseFilter("Page", "Chennai Homes");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ pageRecordId: PAGE_ID }));
    await waitFor(() => expect(sourceChecks.portals).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    await chooseFilter("Source", "99acres");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "99acres" }));
    expect(sent.query.at(-1)).not.toHaveProperty("pageRecordId");
    expect(screen.getByRole("button", { name: "Page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ad" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
  });
});

describe("MagicBricks source on /leads", () => {
  it("offers MagicBricks only once the company generated its MagicBricks URL, after 99acres", async () => {
    stubLeadApi();
    sourceChecks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    const { unmount } = render(<LeadsPageClient />);
    await waitFor(() => expect(sourceChecks.magicbricks).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["All sources", "Facebook", "Telecaller", "Google Ads", "Webhook", "99acres"]);
    unmount();
    sourceChecks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<LeadsPageClient />);
    await waitFor(() => expect(sourceChecks.magicbricks).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["All sources", "Facebook", "Telecaller", "Google Ads", "Webhook", "99acres", "MagicBricks"]);
  });

  it("shows a MagicBricks lead with the MagicBricks lead id, 'MagicBricks' and the project", async () => {
    stubLeadApi([{ id: "lead-1", leadgenId: "MB-ENQ-1", leadName: "Test Buyer", phone: "9876543210", facebookPage: "MagicBricks", adName: "Sample Towers", leadDate: "2026-11-18T06:30:00Z", status: "New Lead", label: "Warm", source: "magicbricks" }]);
    render(<LeadsPageClient />);
    const row = (await screen.findByText("Test Buyer")).closest("tr")!;
    expect(within(row).getByText("MB-ENQ-1")).toBeInTheDocument();
    expect(within(row).getByText("MagicBricks")).toBeInTheDocument();
    expect(within(row).getByText("Sample Towers")).toBeInTheDocument();
  });

  it("drops a Facebook Page and ad when switching to MagicBricks, and greys Page and Ad out", async () => {
    sourceChecks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    await chooseFilter("Page", "Chennai Homes");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ pageRecordId: PAGE_ID }));
    await waitFor(() => expect(sourceChecks.magicbricks).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    await chooseFilter("Source", "MagicBricks");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "magicbricks" }));
    expect(sent.query.at(-1)).not.toHaveProperty("pageRecordId");
    expect(screen.getByRole("button", { name: "Page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ad" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
  });
});

describe("call-in leads in the table", () => {
  it("marks a lead added by a telecaller with the phone icon and shows the platform and ad it came from", async () => {
    stubLeadApi([
      { id: "lead-1", leadName: "Caller", phone: "9876543210", facebookPage: "Facebook", adName: "Villa Ad", leadDate: "2026-10-30T06:30:00Z", status: "New Lead", label: "Warm", source: "telecaller" },
      { id: "lead-2", leadName: "Meta lead", phone: "9999999999", facebookPage: "Chennai Homes", adName: "karuvi", leadDate: "2026-10-30T05:30:00Z", status: "New Lead", label: "Warm", source: "facebook" },
    ]);
    render(<LeadsPageClient />);
    const callerRow = (await screen.findByText("Caller")).closest("tr")!;
    expect(within(callerRow).getByRole("img", { name: "Added by telecaller" })).toBeInTheDocument();
    expect(within(callerRow).getByText("Villa Ad")).toBeInTheDocument();
    const metaRow = screen.getByText("Meta lead").closest("tr")!;
    expect(within(metaRow).queryByRole("img", { name: "Added by telecaller" })).not.toBeInTheDocument();
  });
});

describe("Google Ads Campaign filter", () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:leads");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Picks a Source once both connection checks have answered (the Source list is final by then). */
  async function chooseSource(option: string) {
    await waitFor(() => expect(sourceChecks.google).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    await chooseFilter("Source", option);
  }

  it("is offered only for Google Ads, where Page and All ads show greyed out and cannot open", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page" })).toBeEnabled();

    await chooseSource("Google Ads");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "google_ads" }));
    expect(screen.getByRole("button", { name: "Page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ad" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Page" }).closest(".mvp-field-box")).toHaveAttribute("title", "Facebook only");
    fireEvent.click(screen.getByRole("button", { name: "Ad" }));
    expect(screen.queryByRole("option", { name: /karuvi/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Campaign" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["All campaigns", "Unattributed", "Chennai Villas", "Coimbatore Plots"]);
  });

  it("drops a Facebook Page and ad when switching to Google Ads, then filters and downloads by campaign", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    await chooseFilter("Page", "Chennai Homes");
    await chooseFilter("Ad", /karuvi/);
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ pageRecordId: PAGE_ID, adId: "6301-karuvi" }));

    await chooseSource("Google Ads");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "google_ads" }));
    expect(sent.query.at(-1)).not.toHaveProperty("pageRecordId");
    expect(sent.query.at(-1)).not.toHaveProperty("adId");

    await chooseFilter("Campaign", "Chennai Villas");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "google_ads", campaignId: "22334455" }));
    expect(screen.getByRole("button", { name: "Remove Campaign filter: Chennai Villas" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(sent.export).toHaveLength(1));
    expect(sent.export[0]).toEqual({ quickFilter: "all", source: "google_ads", campaignId: "22334455" });
  });

  it("filters Unattributed Google Ads leads, and the chip's X brings back every campaign", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    await chooseSource("Google Ads");
    await chooseFilter("Campaign", "Unattributed");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ campaignId: "unattributed" }));

    fireEvent.click(screen.getByRole("button", { name: "Remove Campaign filter: Unattributed" }));
    await waitFor(() => expect(sent.query.at(-1)).not.toHaveProperty("campaignId"));
    expect(sent.query.at(-1)).toMatchObject({ source: "google_ads" });
  });

  it("keeps Page, Ad and Assignee working when only the campaign lookup failed, and says so on Google Ads", async () => {
    const sent = stubLeadApi([], {}, { ...FILTER_OPTIONS, campaigns: [], hasUnattributedCampaign: false, campaignsUnavailable: true });
    await renderLeadsPage(sent);
    expect(screen.queryByText("Lead filters could not be loaded.")).not.toBeInTheDocument();
    await chooseFilter("Page", "Chennai Homes");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ pageRecordId: PAGE_ID }));

    await chooseSource("Google Ads");
    const campaign = screen.getByRole("button", { name: "Campaign" });
    expect(campaign).toBeDisabled();
    expect(campaign).toHaveTextContent("Campaigns unavailable");
    expect(campaign.closest(".mvp-field-box")).toHaveAttribute("title", "Campaigns could not be loaded. Reload the page to try again.");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "google_ads" }));
    expect(sent.query.at(-1)).not.toHaveProperty("campaignId");

    await chooseFilter("Source", "Facebook");
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByText("Campaigns unavailable")).not.toBeInTheDocument();
  });

  it("keeps the last loaded campaigns (and the selected one) when a later reload of the choices fails", async () => {
    const sent = stubLeadApi(DUMMY_LEADS, {}, [FILTER_OPTIONS, { ...FILTER_OPTIONS, campaigns: [], hasUnattributedCampaign: false, campaignsUnavailable: true }]);
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    await renderLeadsPage(sent);
    await chooseSource("Google Ads");
    await chooseFilter("Campaign", "Chennai Villas");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ campaignId: "22334455" }));

    // Deleting a lead reloads the choices, and that reload's campaign lookup fails.
    const loads = sent.filterLoads;
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    await waitFor(() => expect(sent.filterLoads).toBeGreaterThan(loads));

    const campaign = screen.getByRole("button", { name: "Campaign" });
    expect(campaign).toBeEnabled();
    expect(campaign).toHaveTextContent("Chennai Villas");
    expect(screen.getByRole("button", { name: "Remove Campaign filter: Chennai Villas" })).toBeInTheDocument();
    fireEvent.click(campaign);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["All campaigns", "Unattributed", "Chennai Villas", "Coimbatore Plots"]);
  });

  it("drops the campaign and re-enables Page and Ad when the source changes or its chip is removed", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    await chooseSource("Google Ads");
    await chooseFilter("Campaign", "Coimbatore Plots");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ campaignId: "99887766" }));

    await chooseFilter("Source", "Facebook");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ source: "facebook" }));
    expect(sent.query.at(-1)).not.toHaveProperty("campaignId");
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ad" })).toBeEnabled();

    await chooseFilter("Source", "Google Ads");
    await chooseFilter("Campaign", "Chennai Villas");
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ campaignId: "22334455" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Source filter: Google Ads" }));
    await waitFor(() => expect(sent.query.at(-1)).not.toHaveProperty("source"));
    expect(sent.query.at(-1)).not.toHaveProperty("campaignId");
    expect(screen.queryByRole("button", { name: /Remove Campaign filter/ })).not.toBeInTheDocument();
  });

  it.each([
    ["a campaign", "Chennai Villas", "22334455", { campaigns: [{ id: "99887766", name: "Coimbatore Plots" }] }],
    ["Unattributed", "Unattributed", "unattributed", { hasUnattributedCampaign: false }],
  ])("drops %s that is no longer offered after a delete, so the dropdown, chip and rows agree", async (_kind, name, id, afterDelete) => {
    const sent = stubLeadApi(DUMMY_LEADS, {}, [FILTER_OPTIONS, { ...FILTER_OPTIONS, ...afterDelete }]);
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    await renderLeadsPage(sent);
    await chooseSource("Google Ads");
    await chooseFilter("Campaign", name);
    await waitFor(() => expect(sent.query.at(-1)).toMatchObject({ campaignId: id }));

    // The deleted lead was the campaign's last one: the reloaded choices no longer have it.
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    await waitFor(() => expect(sent.query.at(-1)).not.toHaveProperty("campaignId"));
    expect(sent.query.at(-1)).toMatchObject({ source: "google_ads" });
    expect(screen.getByRole("button", { name: "Campaign" })).toHaveTextContent("All campaigns");
    expect(screen.queryByRole("button", { name: /Remove Campaign filter/ })).not.toBeInTheDocument();
  });

  it("reloads the choices exactly once after a successful delete", async () => {
    const sent = stubLeadApi(DUMMY_LEADS);
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    await renderLeadsPage(sent);
    await waitFor(() => expect(sent.filterLoads).toBe(1));

    // Both deletes succeed: one reload.
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    await waitFor(() => expect(sent.deletes).toEqual(["lead-1"]));
    await waitFor(() => expect(sent.filterLoads).toBe(2));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(sent.filterLoads).toBe(2);
  });

  it("reloads the choices when one lead of a bulk delete was deleted and another failed", async () => {
    const sent = { query: [] as Array<Record<string, unknown>>, filterLoads: 0 };
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/leads/filters")) { sent.filterLoads += 1; return jsonResponse(FILTER_OPTIONS); }
      if (url === "/api/leads/query") { sent.query.push(JSON.parse(String(init?.body)) as Record<string, unknown>); return jsonResponse({ items: DUMMY_LEADS, total: DUMMY_LEADS.length, timezone: "Asia/Kolkata" }); }
      // The server deleted lead-2 and could not delete lead-1.
      if (url === "/api/leads/bulk-delete" && init?.method === "POST") return jsonResponse({ error: { message: "This lead cannot be deleted because other records still reference it.", details: { deletedIds: ["lead-2"] } } }, 409);
      throw new Error(`Unexpected request: ${url}`);
    }));
    render(<LeadsPageClient />);
    await waitFor(() => expect(sent.query).toHaveLength(1));
    await screen.findByText("Dummy Two");
    await waitFor(() => expect(sent.filterLoads).toBe(1));

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy One" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Dummy Two" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (2)" }));
    await screen.findByText("This lead cannot be deleted because other records still reference it.");
    await waitFor(() => expect(sent.filterLoads).toBe(2));
  });

  it("never offers a campaign id the lead routes would reject", async () => {
    const sent = stubLeadApi([], {}, { ...FILTER_OPTIONS, campaigns: [{ id: "", name: "Ghost Campaign" }, { id: "customers/1/campaigns/2", name: "Resource path" }, ...FILTER_OPTIONS.campaigns] });
    await renderLeadsPage(sent);
    await chooseSource("Google Ads");
    const campaign = screen.getByRole("button", { name: "Campaign" });
    expect(campaign).toHaveTextContent("All campaigns");
    fireEvent.click(campaign);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["All campaigns", "Unattributed", "Chennai Villas", "Coimbatore Plots"]);
  });

  it("shows a campaign's full name on hover, and no hover text on the other filters' options", async () => {
    const sent = stubLeadApi();
    await renderLeadsPage(sent);
    await chooseSource("Google Ads");
    fireEvent.click(screen.getByRole("button", { name: "Campaign" }));
    expect(await screen.findByRole("option", { name: "Chennai Villas" })).toHaveAttribute("title", "Chennai Villas");
    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    expect(await screen.findByRole("option", { name: "Working" })).not.toHaveAttribute("title");
  });
});

describe("new leads arrived bar", () => {
  const LEAD = { id: "lead-1", leadName: "Kumar", phone: "9999999999", facebookPage: "Chennai Homes", adName: "karuvi", leadDate: "2026-11-05T09:00:00.000Z", status: "New Lead", label: "Warm" };
  const BAR_WAIT = { timeout: 3000 };
  beforeEach(() => { vi.spyOn(window, "scrollTo").mockImplementation(() => undefined); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  /** What the shell's live stream does when a lead is written. */
  const leadWritten = () => act(() => { window.dispatchEvent(new Event(LEADS_CHANGED_EVENT)); });
  const pause = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

  it("shows no bar on load, then the new count after a lead arrives, checked with the load's own request and cursor", async () => {
    const sent = stubLeadApi([LEAD]);
    await renderLeadsPage(sent);
    expect(screen.queryByText(/new leads? arrived/)).not.toBeInTheDocument();

    sent.newCountReply = { status: 200, count: 1 };
    leadWritten();
    expect(await screen.findByText("1 new lead arrived.", {}, BAR_WAIT)).toBeInTheDocument();
    expect(sent.newCounts).toEqual([{ quickFilter: "all", pageSize: 50, sortField: "strength", since: CURSOR }]);

    sent.newCountReply = { status: 200, count: 2 };
    leadWritten();
    expect(await screen.findByText("2 new leads arrived.", {}, BAR_WAIT)).toBeInTheDocument();
  });

  it("Show reloads the table with the same filters, refreshes the filter choices, goes to the top and hides the bar", async () => {
    const sent = stubLeadApi([LEAD]);
    await renderLeadsPage(sent);
    await waitFor(() => expect(sent.filterLoads).toBe(1));
    sent.newCountReply = { status: 200, count: 3 };
    leadWritten();
    await screen.findByText("3 new leads arrived.", {}, BAR_WAIT);

    sent.newCountReply = { status: 200, count: 0 };
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.queryByText(/new leads? arrived/)).not.toBeInTheDocument();
    await waitFor(() => expect(sent.query).toHaveLength(2));
    // Newest first, where the new leads are on top.
    expect(sent.query[1]).toEqual({ ...sent.query[0], sortField: "leadDate" });
    await waitFor(() => expect(sent.filterLoads).toBe(2));
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("a click on a New lead pop-up (this tab brought forward) does exactly what Show does, without reloading the page", async () => {
    const sent = stubLeadApi([LEAD]);
    await renderLeadsPage(sent);
    await waitFor(() => expect(sent.filterLoads).toBe(1));
    act(() => { window.dispatchEvent(new Event(SHOW_NEW_LEADS_EVENT)); });
    await waitFor(() => expect(sent.query).toHaveLength(2));
    // Newest first, where the new leads are on top.
    expect(sent.query[1]).toEqual({ ...sent.query[0], sortField: "leadDate" });
    await waitFor(() => expect(sent.filterLoads).toBe(2));
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("a filter change hides the bar, and the next check uses the new load's filters", async () => {
    const sent = stubLeadApi([LEAD]);
    await renderLeadsPage(sent);
    sent.newCountReply = { status: 200, count: 1 };
    leadWritten();
    await screen.findByText("1 new lead arrived.", {}, BAR_WAIT);

    await chooseFilter("Status", "Working");
    expect(screen.queryByText(/new leads? arrived/)).not.toBeInTheDocument();
    await waitFor(() => expect(sent.query).toHaveLength(2));
    await screen.findByText("Kumar");
    leadWritten();
    await waitFor(() => expect(sent.newCounts).toHaveLength(2), BAR_WAIT);
    const { withDetails, ...asked } = sent.query[1];
    expect(withDetails).toBe(true);
    expect(sent.newCounts[1]).toEqual({ ...asked, since: CURSOR });
    expect(sent.newCounts[1]).toMatchObject({ status: "Working" });
  });

  it("shows nothing when there is nothing new or the check fails, and never an error", async () => {
    const sent = stubLeadApi([LEAD]);
    await renderLeadsPage(sent);
    leadWritten();
    await waitFor(() => expect(sent.newCounts).toHaveLength(1), BAR_WAIT);
    await pause(50);
    expect(screen.queryByText(/new leads? arrived/)).not.toBeInTheDocument();

    sent.newCountReply = { status: 500, count: 0 };
    leadWritten();
    await waitFor(() => expect(sent.newCounts).toHaveLength(2), BAR_WAIT);
    await pause(50);
    expect(screen.queryByText(/new leads? arrived/)).not.toBeInTheDocument();
    expect(screen.queryByText("New leads could not be checked.")).not.toBeInTheDocument();
  });

  it("stays off, and the table still works, when the query route could not read a cursor", async () => {
    const sent = stubLeadApi([LEAD]);
    sent.cursor = undefined;
    await renderLeadsPage(sent);
    await screen.findByText("Kumar");
    leadWritten();
    await pause(1000);
    expect(sent.newCounts).toHaveLength(0);
    expect(screen.queryByText(/new leads? arrived/)).not.toBeInTheDocument();
  });

  it("checks a company with no leads yet with a null cursor", async () => {
    const sent = stubLeadApi([]);
    sent.cursor = null;
    await renderLeadsPage(sent);
    sent.newCountReply = { status: 200, count: 1 };
    leadWritten();
    expect(await screen.findByText("1 new lead arrived.", {}, BAR_WAIT)).toBeInTheDocument();
    expect(sent.newCounts[0]).toMatchObject({ since: null });
  });
});

describe("an Unlabelled lead", () => {
  afterEach(() => vi.restoreAllMocks());
  const unlabelled = (labelSource: string) => [{ ...DUMMY_LEADS[0], label: "Unlabelled", labelSource }];

  it("shows Unlabelled, and offers only the four labels a person can choose", async () => {
    const sent = stubLeadApi(unlabelled("default"));
    await renderLeadsPage(sent);
    expect(triggerFor("label").textContent).toBe("Unlabelled");
    expect(triggerFor("label")).toHaveAttribute("data-tone", "unlabelled");
    fireEvent.click(triggerFor("label"));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Hot", "Warm", "Cold", "Not Interested"]);
  });

  it("can be labelled Warm by hand", async () => {
    const sent = stubLeadApi(unlabelled("default"));
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    await renderLeadsPage(sent);
    choose("label", "Warm");
    await waitFor(() => expect(sent.patches).toEqual([{ id: DUMMY_LEADS[0].id, body: { label: "Warm" } }]));
    expect(await screen.findByTitle("Set by a telecaller")).toBeInTheDocument();
  });

  it("a call-in lead nobody labelled yet does not say a telecaller chose it", async () => {
    await renderLeadsPage(stubLeadApi(unlabelled("telecaller")));
    expect(screen.queryByTitle("Set by a telecaller")).not.toBeInTheDocument();
  });

  it("the Label filter finds Unlabelled leads", async () => {
    await renderLeadsPage(stubLeadApi(unlabelled("default")));
    fireEvent.click(screen.getByRole("button", { name: /^Label/ }));
    expect(screen.getByRole("option", { name: "Unlabelled" })).toBeInTheDocument();
  });
});

describe("the leads list", () => {
  const lead = (id: number, extra: object = {}) => ({ id: `lead-${id}`, leadgenId: String(id), leadName: `Buyer ${id}`, phone: "+919800000001", facebookPage: "Chennai Homes", adName: "karuvi", leadDate: "2026-11-05T09:00:00.000Z", status: "Working", label: "Warm", labelSource: "ai", ...extra });
  const rows = () => screen.getAllByRole("row").slice(1);
  const rowOf = (name: string) => screen.getByText(name).closest("tr")!;
  /** The answer to the first load, then to each "Show more". */
  let pages: unknown[][];
  const after = (page: number) => ({ strength: page, date: "2026-11-05T09:00:00.123456+00:00", id: PAGE_ID });
  let total: number;
  let asked: Record<string, unknown>[];
  let failQuery: boolean;
  let deleted: string[];
  let fresh: unknown;

  beforeEach(() => {
    localStorage.clear();
    pages = [[lead(1)]]; total = 1; asked = []; failQuery = false; deleted = [];
    vi.stubGlobal("confirm", () => true);
    vi.stubGlobal("alert", () => undefined);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/leads/filters")) return jsonResponse(FILTER_OPTIONS);
      if (url === "/api/leads/query") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        asked.push(body);
        if (failQuery) return jsonResponse({ error: { message: "Leads could not be loaded." } }, 500);
        if (body.leadId) return jsonResponse({ items: [fresh], total: 1, timezone: "Asia/Kolkata", next: null });
        const page = body.after ? (body.after as { strength: number }).strength : 0;
        return jsonResponse({ items: pages[page] ?? [], total: page ? 1 : total, next: page + 1 < pages.length ? after(page + 1) : null, timezone: "Asia/Kolkata", cursor: null });
      }
      if (url === "/api/leads/bulk-delete") { const { ids } = JSON.parse(String(init?.body)) as { ids: string[] }; deleted.push(...ids); return jsonResponse({ deletedIds: ids }); }
      if (url.includes("/activities")) return jsonResponse({ items: [], nextCursor: null });
      if (url.endsWith("/tasks")) return jsonResponse({ openTask: null });
      if (url.startsWith("/api/leads/lead-")) return jsonResponse({ answers: [] });
      return jsonResponse({ count: 0 });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  it("shows the total, need, budget and stage", async () => {
    pages = [[lead(1, { details: { need: "2 BHK, Tambaram", budgetFrom: 5_000_000, budgetTo: 7_500_000 } }), lead(2, { status: "Final call", details: { need: null, budgetFrom: null, budgetTo: null } })]];
    total = 1234;
    render(<LeadsPageClient />);
    expect(await screen.findByText("1,234 leads")).toBeInTheDocument();
    const headings = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
    const cell = (name: string, heading: string) => within(rowOf(name)).getAllByRole("cell")[headings.indexOf(heading) + 1]?.textContent;
    expect([cell("Buyer 1", "Stage"), cell("Buyer 1", "Need"), cell("Buyer 1", "Budget")]).toEqual(["New", "2 BHK, Tambaram", "₹75 L"]);
    expect([cell("Buyer 2", "Stage"), cell("Buyer 2", "Need"), cell("Buyer 2", "Budget")]).toEqual(["Deciding", "-", "-"]);
  });

  it("colours a row by one meaning: sold, needs attention, new", async () => {
    pages = [[lead(1, { status: "Sale", needsAttention: true }), lead(2, { status: "New Lead", needsAttention: true }), lead(3, { status: "New Lead" }), lead(4), lead(5, { status: "Archived" })]];
    render(<LeadsPageClient />);
    await screen.findByText("Buyer 1");
    expect(rows().map((row) => row.getAttribute("data-tone"))).toEqual(["sold", "attention", "new", null, null]);
  });

  it("loads the next leads below, each once, and stops at the end", async () => {
    pages = [Array.from({ length: 50 }, (_, index) => lead(index + 1)), [lead(50), lead(51), lead(52)]];
    total = 52;
    render(<LeadsPageClient />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more (50 of 52)" }));
    await screen.findByText("Buyer 52");
    expect(rows()).toHaveLength(52);
    expect(asked[1]).toEqual({ quickFilter: "all", ...TABLE, after: after(1) });
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });

  it("continues where the server said after a delete and a failed try", async () => {
    pages = [[lead(1), lead(2)], [lead(3)]];
    total = 3;
    render(<LeadsPageClient />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select Buyer 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    await waitFor(() => expect(screen.queryByText("Buyer 2")).toBeNull());
    expect(deleted).toEqual(["lead-2"]);
    failQuery = true;
    fireEvent.click(screen.getByRole("button", { name: "Show more (1 of 2)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Leads could not be loaded.");
    failQuery = false;
    fireEvent.click(screen.getByRole("button", { name: "Show more (1 of 2)" }));
    await screen.findByText("Buyer 3");
    expect(asked.at(-1)?.after).toEqual(after(1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("2 leads")).toBeInTheDocument();
  });

  it("only looking at a late lead keeps its colour; closing it reads the row again", async () => {
    pages = [[lead(1, { needsAttention: true }), lead(2)]];
    fresh = lead(1, { needsAttention: true });
    render(<LeadsPageClient />);
    const open = async () => { fireEvent.click(await screen.findByRole("button", { name: "Open profile of Buyer 1" })); await screen.findByRole("dialog"); };
    await open();
    expect(rowOf("Buyer 2").previousElementSibling).toHaveAttribute("data-tone", "attention");
    fireEvent.click(screen.getByRole("button", { name: "Close lead details" }));
    await waitFor(() => expect(asked.at(-1)).toEqual({ leadId: "lead-1", pageSize: 1, withDetails: true }));
    fresh = lead(1, { needsAttention: false });
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Close lead details" }));
    await waitFor(() => expect(rowOf("Buyer 2").previousElementSibling).not.toHaveAttribute("data-tone"));
  });

  it("lets at most 100 leads be ticked for one delete", async () => {
    pages = [Array.from({ length: 101 }, (_, index) => lead(index + 1))];
    total = 101;
    render(<LeadsPageClient />);
    await screen.findByText("Buyer 101");
    const boxes = screen.getAllByRole("checkbox");
    for (const box of boxes.slice(0, 100)) fireEvent.click(box);
    expect(boxes[100]).toBeDisabled();
    fireEvent.click(boxes[0]);
    expect(boxes[100]).toBeEnabled();
  });

  it("remembers the chosen order and loads once with it", async () => {
    const first = render(<LeadsPageClient />);
    await screen.findByText("Buyer 1");
    expect(screen.getByRole("button", { name: "Strongest first" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Newest first" }));
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1].sortField).toBe("leadDate");
    first.unmount();
    render(<LeadsPageClient />);
    await screen.findByText("Buyer 1");
    expect(asked).toHaveLength(3);
    expect(asked[2].sortField).toBe("leadDate");
  });

  it("a Duplicate tag shows every lead with that number, whatever was filtered", async () => {
    pages = [[lead(1, { samePhone: 2 }), lead(2, { samePhone: 1 }), lead(3, { samePhone: 0, phone: null }), lead(4)]];
    render(<LeadsPageClient />);
    await screen.findByText("Buyer 1");
    await chooseFilter("Status", "Working");
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ status: "Working" }));
    await screen.findByText("Buyer 1");
    expect(screen.getAllByRole("button", { name: /^Duplicate/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate: show the 2 leads with the phone number of Buyer 1" }));
    await waitFor(() => expect(asked.at(-1)).toEqual({ quickFilter: "all", ...TABLE, search: "+919800000001" }));
  });

  it("offers Clear filters when nothing matches", async () => {
    render(<LeadsPageClient />);
    await screen.findByText("Buyer 1");
    pages = [[]]; total = 0;
    await chooseFilter("Label", "Hot");
    expect(await screen.findByText(/No leads match\./)).toBeInTheDocument();
    expect(screen.getByText("0 leads")).toBeInTheDocument();
    pages = [[lead(1)]]; total = 1;
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText("Buyer 1")).toBeInTheDocument();
  });

  it("a late failure of Show more never lands on the list of a newer filter", async () => {
    pages = [[lead(1)], [lead(2)]]; total = 2;
    render(<LeadsPageClient />);
    const button = await screen.findByRole("button", { name: "Show more (1 of 2)" });
    const answer = globalThis.fetch;
    let fail = () => undefined as void;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(init?.body).includes('"after"')
      ? new Promise<Response>((_resolve, reject) => { fail = () => reject(new TypeError("offline")); }) : answer(input, init)));
    fireEvent.click(button);
    pages = [[lead(3)]]; total = 1;
    await chooseFilter("Label", "Hot");
    await screen.findByText("Buyer 3");
    await act(async () => { fail(); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it("a failed load shows the error, never an empty list, and can be tried again", async () => {
    failQuery = true;
    render(<LeadsPageClient />);
    expect(await screen.findByText("Leads could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText("No leads yet.")).toBeNull();
    failQuery = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Buyer 1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
