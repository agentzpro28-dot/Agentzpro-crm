import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHART_SETTLE_MS } from "@/features/dashboard/dashboard-download";
import { DashboardPageClient } from "@/features/dashboard/dashboard-page-client";
import { DASHBOARD_PLATFORMS } from "@/features/dashboard/dashboard-platforms";

const mocks = vi.hoisted(() => ({ connection: vi.fn(), google: vi.fn(), webhook: vi.fn(), portals: vi.fn(), magicbricks: vi.fn(), housing: vi.fn(), sulekha: vi.fn(), nobroker: vi.fn(), olxHome: vi.fn(), roofandfloor: vi.fn() }));
vi.mock("next/link", () => ({ default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/services/crm-api-client", () => ({ getConnectionOverview: mocks.connection, getGoogleAdsOverview: mocks.google, getCustomWebhookOverview: mocks.webhook, getPortalIntegrationStatuses: mocks.portals, getMagicbricksStatus: mocks.magicbricks, getHousingStatus: mocks.housing, getSulekhaStatus: mocks.sulekha, getNoBrokerStatus: mocks.nobroker, getOlxHomeStatus: mocks.olxHome, getRoofandFloorStatus: mocks.roofandfloor }));
vi.mock("@/features/dashboard/navigation", () => ({ reloadPage: vi.fn(), goToLogin: vi.fn() }));
// recharts needs real layout; the charts' own maths is covered by dashboard-format tests and the browser run.
vi.mock("@/features/dashboard/dashboard-charts", () => ({
  TimelineChart: ({ data }: { data: unknown[] }) => <div data-testid="timeline">{data.length} buckets</div>,
  DonutChart: ({ ariaLabel, data }: { ariaLabel: string; data: Array<{ name: string; count: number }> }) => <div data-testid={ariaLabel}>{data.map((d) => `${d.name}:${d.count}`).join("|")}</div>,
  StatusRankChart: ({ ariaLabel, data }: { ariaLabel: string; data: Array<{ status: string; count: number }> }) => <div data-testid={ariaLabel}>{data.map((d) => `${d.status}:${d.count}`).join("|")}</div>,
  HorizontalBarChart: ({ ariaLabel, data }: { ariaLabel: string; data: Array<{ name: string; count: number }> }) => <div data-testid={ariaLabel}>{data.map((d) => `${d.name}:${d.count}`).join("|")}</div>,
  groupDonutData: (rows: Array<{ name: string; count: number }>) => rows.map((r) => ({ name: r.name, count: r.count })),
  labelDonutData: (rows: Array<{ label: string; count: number }>) => rows.map((r) => ({ name: r.label, count: r.count })),
}));

class FakeEventSource {
  static CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = 1;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, Array<(event: { data: string }) => void>>();
  constructor() { FakeEventSource.instances.push(this); }
  addEventListener(type: string, callback: (event: { data: string }) => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]); }
  emit(type: string, data: unknown = {}) { for (const callback of this.listeners.get(type) ?? []) callback({ data: JSON.stringify(data) }); }
  close() { this.readyState = FakeEventSource.CLOSED; }
}

const PAGE_ID = "11111111-1111-4111-8111-111111111111";
const OPTIONS = { pages: [{ id: PAGE_ID, name: "Chennai Homes" }], ads: [{ id: "6301-karuvi", name: "karuvi" }], defaultAdId: "6301-karuvi", campaigns: [{ id: "22334455", name: "Chennai Villas" }], hasUnattributedCampaign: false };
const LABELS = ["Hot", "Warm", "Cold", "Not Interested"].map((label, index) => ({ label, count: [2, 1, 1, 1][index] }));
function stats(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: "tenant-a", platform: "facebook", timezone: "Asia/Kolkata", granularity: "month", total: 5, monthToDate: 3, previousMonthSamePeriod: 1,
    byGroup: [{ id: PAGE_ID, name: "Chennai Homes", count: 5 }], byLabel: LABELS,
    byStatus: [{ status: "New Lead", count: 5 }], topItems: [{ id: "6301-karuvi", name: "karuvi", count: 5 }],
    timeline: [{ bucket: "2026-08-01T00:00:00", count: 2 }, { bucket: "2026-09-01T00:00:00", count: 3 }], timelineTruncated: false, generatedAt: "2026-09-29T06:00:00Z",
    ...overrides,
  };
}
const META_CONNECTED = { connectionStatus: "active", pages: [{ id: PAGE_ID, status: "active" }] };
const META_NONE = { connectionStatus: "not_connected", pages: [] };
const GOOGLE_SIGNED_IN = { connection: { email: "owner@example.com", connectedAt: "2026-10-01T00:00:00Z" }, hasWebhook: false, webhookStopped: false, needsReconnect: false };
const GOOGLE_NONE = { connection: null, hasWebhook: false, webhookStopped: false, needsReconnect: false };
const WEBHOOK_ON = { canManage: true, hasWebhook: true, webhookStopped: false, webhook: null };
const WEBHOOK_NONE = { canManage: true, hasWebhook: false, webhookStopped: false, webhook: null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const statBodies: Array<Record<string, unknown>> = [];
let filterLoads = 0;
// Like the real route, the response is for the platform the request asked for (overrides can say otherwise).
let nextStats: (body: Record<string, unknown>) => Response;
const respond = (overrides: Record<string, unknown> = {}) => (body: Record<string, unknown>) => json(stats({ platform: body.platform, ...overrides }));

beforeEach(() => {
  statBodies.length = 0;
  filterLoads = 0;
  FakeEventSource.instances = [];
  nextStats = respond();
  // By default the company uses every platform: a Facebook Page is connected, Google Ads is signed in with a webhook,
  // and the custom webhook was created.
  mocks.connection.mockReset().mockResolvedValue(META_CONNECTED);
  mocks.google.mockReset().mockResolvedValue({ ...GOOGLE_SIGNED_IN, hasWebhook: true });
  mocks.webhook.mockReset().mockResolvedValue(WEBHOOK_ON);
  mocks.portals.mockReset().mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: false }] });
  mocks.magicbricks.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  mocks.housing.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  mocks.sulekha.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  mocks.nobroker.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  mocks.olxHome.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  mocks.roofandfloor.mockReset().mockResolvedValue({ canManage: true, hasIntegration: false, integration: null });
  window.history.replaceState(null, "", "/dashboard");
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith("/api/leads/filters")) { filterLoads += 1; return json(OPTIONS); }
    if (url === "/api/dashboard/stats") { const body = JSON.parse(String(init?.body)) as Record<string, unknown>; statBodies.push(body); return nextStats(body); }
    throw new Error(`unexpected fetch ${url}`);
  }));
});
// Unmount first, so a view that mounted at the very end of a test still finds the fake EventSource.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/**
 * Download PDF is greyed out for CHART_SETTLE_MS after each data update. Tests that need it clickable run on a
 * controlled clock and move it forward by exactly that much, so they never depend on real time passing (and stay
 * deterministic on a busy machine). The clock still ticks with real time, so fetches and waitFor work normally, and it
 * starts at a fixed midday so no midnight refresh can fire.
 */
function useControlledClock() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-10-29T06:00:00Z"));
}
/**
 * Moves the clock past the chart animation and waits for Download PDF to become clickable. React runs the effect that
 * starts this wait in its own step after the numbers render, which can be after the clock moved, so the outcome is
 * awaited rather than read straight away.
 */
async function settleCharts() {
  act(() => vi.advanceTimersByTime(CHART_SETTLE_MS));
  const button = await screen.findByRole("button", { name: "Download PDF" });
  expect(button).toBeEnabled();
  return button;
}

describe("dashboard page", () => {
  it("shows this month's leads and every chart for the current filters, opening on ALL ads", async () => {
    render(<DashboardPageClient />);
    expect(await screen.findByTestId("month-leads")).toHaveTextContent("3");
    expect(screen.getByText("This Month Facebook Leads")).toBeInTheDocument();
    expect(screen.getByText(/200% more than the same period last month/)).toBeInTheDocument();
    expect(screen.getByTestId("timeline")).toHaveTextContent("2 buckets");
    expect(screen.getByTestId("Leads by Facebook Page")).toHaveTextContent("Chennai Homes:5");
    expect(screen.getByTestId("Leads by label")).toHaveTextContent("Hot:2|Warm:1|Cold:1|Not Interested:1");
    expect(screen.getByTestId("Leads by status")).toHaveTextContent("New Lead:5");
    expect(screen.getByTestId("Leads by ad")).toHaveTextContent("karuvi (ruvi):5");
    // Unlike /leads, the dashboard must not pre-select the newest ad, or every total would be narrowed to it.
    expect(statBodies[0]).not.toHaveProperty("adId");
    expect(screen.queryByText(/Ad: karuvi/)).not.toBeInTheDocument();
  });

  it("has the /leads filters and a Download PDF but no Delete, and none of the old cards", async () => {
    useControlledClock();
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    for (const name of ["Page", "Ad", "Status", "Label"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Date" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Today's Leads/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument();
    await settleCharts();
    expect(screen.queryByText("Leads Today")).not.toBeInTheDocument();
    expect(screen.queryByText("All Leads", { selector: "span" })).not.toBeInTheDocument();
  });

  it("recomputes for a Page filter and shows a removable chip", async () => {
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    fireEvent.click(await screen.findByRole("option", { name: "Chennai Homes" }));
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ pageRecordId: PAGE_ID }));
    fireEvent.click(await screen.findByRole("button", { name: /Remove Page filter: Chennai Homes/ }));
    await waitFor(() => expect(statBodies.at(-1)).not.toHaveProperty("pageRecordId"));
  });

  it("applies a date range", async () => {
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    const dialog = await screen.findByRole("dialog", { name: "Date range filter" });
    const [from, to] = Array.from(dialog.querySelectorAll("input[type=date]")) as HTMLInputElement[];
    fireEvent.change(from, { target: { value: "2026-09-01" } });
    fireEvent.change(to, { target: { value: "2026-09-10" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ dateFrom: "2026-09-01", dateTo: "2026-09-10", quickFilter: "all" }));
  });

  it("shows the date range as one chip whose X clears both dates, and refuses a From after To", async () => {
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    fireEvent.click(screen.getByRole("button", { name: "Date" }));
    const dialog = await screen.findByRole("dialog", { name: "Date range filter" });
    const [from, to] = Array.from(dialog.querySelectorAll("input[type=date]")) as HTMLInputElement[];
    const apply = within(dialog).getByRole("button", { name: "Apply" });
    fireEvent.change(from, { target: { value: "2026-09-10" } });
    fireEvent.change(to, { target: { value: "2026-09-01" } });
    expect(apply).toBeDisabled();

    fireEvent.change(from, { target: { value: "2026-09-01" } });
    fireEvent.change(to, { target: { value: "2026-09-10" } });
    fireEvent.click(apply);
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ dateFrom: "2026-09-01", dateTo: "2026-09-10" }));
    expect(screen.queryByRole("button", { name: /Remove (From|To) filter/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove Date filter: 2026-09-01 → 2026-09-10" }));
    await waitFor(() => expect(statBodies.at(-1)).not.toHaveProperty("dateFrom"));
    expect(statBodies.at(-1)).not.toHaveProperty("dateTo");
    for (const body of statBodies) expect("dateFrom" in body).toBe("dateTo" in body);
  });

  it("updates in place when the server reports a new lead, without a reload", async () => {
    render(<DashboardPageClient />);
    expect(await screen.findByTestId("month-leads")).toHaveTextContent("3");
    act(() => FakeEventSource.instances[0].emit("ready", { tenantId: "tenant-a" }));
    expect(screen.getByText("Live")).toBeInTheDocument();
    nextStats = respond({ monthToDate: 4, total: 6 });
    act(() => FakeEventSource.instances[0].emit("change"));
    await waitFor(() => expect(screen.getByTestId("month-leads")).toHaveTextContent("4"), { timeout: 3000 });
  });

  it("shows an empty state instead of blank charts when nothing matches, but keeps the month card", async () => {
    nextStats = respond({ total: 0, monthToDate: 0, previousMonthSamePeriod: 0 });
    render(<DashboardPageClient />);
    expect(await screen.findByText("No Facebook leads match these filters")).toBeInTheDocument();
    expect(screen.getByTestId("month-leads")).toHaveTextContent("0");
    expect(screen.queryByTestId("timeline")).not.toBeInTheDocument();
  });

  it("offers Retry when the aggregate cannot be loaded", async () => {
    nextStats = () => json({ error: { message: "The dashboard could not be loaded." } }, 500);
    render(<DashboardPageClient />);
    expect(await screen.findByText("The dashboard could not be loaded.")).toBeInTheDocument();
    nextStats = respond();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("month-leads")).toHaveTextContent("3");
  });

  it("keeps the Facebook reconnect warning that the old dashboard had", async () => {
    mocks.connection.mockResolvedValue({ ...META_CONNECTED, connectionStatus: "reauthorization_required" });
    render(<DashboardPageClient />);
    expect(await screen.findByText(/Facebook connection requires attention/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reconnect Facebook" })).toHaveAttribute("href", "/connection");
  });

  it("still shows the Facebook reconnect warning under React Strict Mode (mount, unmount, mount)", async () => {
    mocks.connection.mockResolvedValue({ ...META_CONNECTED, connectionStatus: "reauthorization_required" });
    render(<StrictMode><DashboardPageClient /></StrictMode>);
    expect(await screen.findByText(/Facebook connection requires attention/)).toBeInTheDocument();
  });
});

describe("dashboard platform switch", () => {
  const switchTo = async (label: string) => {
    fireEvent.click(screen.getByRole("button", { name: /^Leads platform:/ }));
    fireEvent.click(await screen.findByRole("option", { name: label }));
  };

  it("opens on Facebook and lists every platform, with no 'All' option", async () => {
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "facebook" });
    fireEvent.click(screen.getByRole("button", { name: "Leads platform: Facebook" }));
    const list = await screen.findByRole("listbox", { name: "Leads platform" });
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["Facebook", "Google Ads", "Webhook", "Telecaller"]);
  });

  it("switches the whole dashboard to Google Ads: own breakdowns, Page/Ad greyed out, stale page cleared, URL kept", async () => {
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    fireEvent.click(await screen.findByRole("option", { name: "Chennai Homes" }));
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ pageRecordId: PAGE_ID }));

    nextStats = respond({ byGroup: [{ id: "111", name: "Chennai Villas", count: 5 }], topItems: [{ id: "222", name: "Search assets", count: 5 }] });
    await switchTo("Google Ads");
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ platform: "google_ads" }));
    expect(statBodies.at(-1)).not.toHaveProperty("pageRecordId");
    expect(await screen.findByTestId("Leads by Google Ads campaign")).toHaveTextContent("Chennai Villas:5");
    expect(screen.getByTestId("Leads by Google Ads ad group")).toHaveTextContent("Search assets:5");
    expect(screen.getByText("Top ad groups")).toBeInTheDocument();
    expect(screen.getByText("This Month Google Ads Leads")).toBeInTheDocument();
    // Page and Ad stay on screen greyed out (Facebook only), as on the Leads page; Campaign takes their place.
    expect(screen.getByRole("button", { name: "Page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Ad" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Campaign" })).toBeEnabled();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(window.location.search).toBe("?platform=google_ads");

    await switchTo("Facebook");
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ platform: "facebook" }));
    expect(window.location.search).toBe("");
  });

  it("filters the Google Ads view by campaign, and drops the campaign when switching platform", async () => {
    render(<DashboardPageClient initialPlatform="google_ads" />);
    await screen.findByTestId("month-leads");
    expect(screen.getByText(/Follows the Campaign, Status and Label filters\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Campaign" }));
    fireEvent.click(await screen.findByRole("option", { name: "Chennai Villas" }));
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ platform: "google_ads", campaignId: "22334455" }));
    expect(screen.getByRole("button", { name: "Remove Campaign filter: Chennai Villas" })).toBeInTheDocument();

    await switchTo("Facebook");
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ platform: "facebook" }));
    expect(statBodies.at(-1)).not.toHaveProperty("campaignId");
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page" })).toBeEnabled();

    await switchTo("Google Ads");
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ platform: "google_ads" }));
    expect(statBodies.at(-1)).not.toHaveProperty("campaignId");
  });

  it("reloads the Campaign choices when a live update shows a campaign the filter does not have yet", async () => {
    nextStats = respond({ byGroup: [{ id: "22334455", name: "Chennai Villas", count: 1 }] });
    render(<DashboardPageClient initialPlatform="google_ads" />);
    await screen.findByTestId("month-leads");
    await waitFor(() => expect(filterLoads).toBeGreaterThan(0));
    const settled = filterLoads;
    // Every campaign in the chart is known: nothing reloads.
    act(() => FakeEventSource.instances[0].emit("ready", { tenantId: "tenant-a" }));
    act(() => FakeEventSource.instances[0].emit("change"));
    await waitFor(() => expect(statBodies.length).toBeGreaterThan(1), { timeout: 3000 });
    await act(async () => { await Promise.resolve(); });
    expect(filterLoads).toBe(settled);

    // A new lead brings campaign 999, which the filter has not loaded: the choices reload.
    nextStats = respond({ byGroup: [{ id: "22334455", name: "Chennai Villas", count: 1 }, { id: "999", name: "Campaign 999", count: 1 }] });
    const before = statBodies.length;
    act(() => FakeEventSource.instances[0].emit("change"));
    await waitFor(() => expect(statBodies.length).toBeGreaterThan(before), { timeout: 3000 });
    await waitFor(() => expect(filterLoads).toBeGreaterThan(settled), { timeout: 3000 });
  });

  it("does not reload the Campaign choices for a chart campaign id the filter can never offer", async () => {
    nextStats = respond({ byGroup: [{ id: "22334455", name: "Chennai Villas", count: 1 }, { id: "abc", name: "Bad id", count: 1 }, { id: "", name: "Blank id", count: 1 }] });
    render(<DashboardPageClient initialPlatform="google_ads" />);
    await screen.findByTestId("month-leads");
    await waitFor(() => expect(filterLoads).toBeGreaterThan(0));
    const settled = filterLoads;
    act(() => FakeEventSource.instances[0].emit("ready", { tenantId: "tenant-a" }));
    act(() => FakeEventSource.instances[0].emit("change"));
    await waitFor(() => expect(statBodies.length).toBeGreaterThan(1), { timeout: 3000 });
    await act(async () => { await Promise.resolve(); });
    expect(filterLoads).toBe(settled);
  });

  it("reloads the Campaign choices when a live update shows a campaign was deleted, but not while another filter narrows the chart", async () => {
    nextStats = respond({ byGroup: [{ id: "22334455", name: "Chennai Villas", count: 1 }] });
    render(<DashboardPageClient initialPlatform="google_ads" />);
    await screen.findByTestId("month-leads");
    await waitFor(() => expect(filterLoads).toBeGreaterThan(0));
    act(() => FakeEventSource.instances[0].emit("ready", { tenantId: "tenant-a" }));

    // A Status filter narrows the chart: a campaign missing from it is not a deleted campaign, nothing reloads.
    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    nextStats = respond({ byGroup: [] });
    fireEvent.click(await screen.findByRole("option", { name: "Sale" }));
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ status: "Sale" }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    const settled = filterLoads;
    act(() => FakeEventSource.instances[0].emit("change"));
    const before = statBodies.length;
    await waitFor(() => expect(statBodies.length).toBeGreaterThan(before), { timeout: 3000 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(filterLoads).toBe(settled);

    // No filter narrows the chart and it no longer lists the campaign: its last lead was deleted, the choices reload.
    fireEvent.click(screen.getByRole("button", { name: "Remove Status filter: Sale" }));
    await waitFor(() => expect(statBodies.at(-1)).not.toHaveProperty("status"));
    await waitFor(() => expect(filterLoads).toBeGreaterThan(settled), { timeout: 3000 });
  });

  it("keeps the platform when Clear all removes the filters", async () => {
    render(<DashboardPageClient initialPlatform="google_ads" />);
    await screen.findByTestId("month-leads");
    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    fireEvent.click(await screen.findByRole("option", { name: "Sale" }));
    await waitFor(() => expect(statBodies.at(-1)).toMatchObject({ platform: "google_ads", status: "Sale" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(statBodies.at(-1)).not.toHaveProperty("status"));
    expect(statBodies.at(-1)).toMatchObject({ platform: "google_ads" });
    expect(screen.getByRole("button", { name: "Leads platform: Google Ads" })).toBeInTheDocument();
  });

  it("shows Telecaller leads with the common charts only", async () => {
    render(<DashboardPageClient initialPlatform="telecaller" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "telecaller" });
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByTestId("Leads by ad")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
  });

  it("never shows one platform's numbers under another platform's name", async () => {
    nextStats = respond({ platform: "facebook" }); // a response that is not for the requested platform
    render(<DashboardPageClient initialPlatform="google_ads" />);
    await waitFor(() => expect(statBodies.length).toBeGreaterThan(0));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId("month-leads")).not.toBeInTheDocument();
  });

  // Google Ads is listed without a webhook only when its first check failed (an error never hides real leads); the
  // warning's own retry then finds no webhook.
  it("warns about the selected platform's connection only", async () => {
    mocks.connection.mockResolvedValue({ ...META_CONNECTED, connectionStatus: "reauthorization_required" });
    mocks.google.mockRejectedValueOnce(new Error("network")).mockResolvedValue(GOOGLE_SIGNED_IN);
    render(<DashboardPageClient initialPlatform="google_ads" />);
    expect(await screen.findByText(/Google Ads is not set up yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Set up Google Ads" })).toHaveAttribute("href", "/connection");
    expect(screen.queryByText(/Facebook connection requires attention/)).not.toBeInTheDocument();
    // Only the failed check was asked again; the Facebook one made by useLeadSources is reused.
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(mocks.google).toHaveBeenCalledTimes(2);
  });

  it("says Google Ads leads are disconnected after the owner stopped the webhook, not 'not set up'", async () => {
    mocks.google.mockResolvedValue({ ...GOOGLE_NONE, webhookStopped: true });
    render(<DashboardPageClient initialPlatform="google_ads" />);
    expect(await screen.findByText(/Google Ads leads are disconnected/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reconnect Google Ads" })).toHaveAttribute("href", "/connection");
    expect(screen.queryByText(/Google Ads is not set up yet/)).not.toBeInTheDocument();
    // The warning reuses the check useLeadSources already made instead of asking again.
    expect(mocks.google).toHaveBeenCalledTimes(1);
  });

  // Every platform in the registry (including ones added later) gets the same Download PDF with its own name on it.
  it.each(DASHBOARD_PLATFORMS.map((platform) => [platform.id, platform.label] as const))("downloads the %s dashboard as a PDF named after it", async (id, label) => {
    // Every platform in use, 99acres included (it is set up only on request elsewhere in this file).
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.housing.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.sulekha.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.nobroker.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.olxHome.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.roofandfloor.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    useControlledClock();
    let titleWhilePrinting = "";
    const print = vi.fn(() => { titleWhilePrinting = document.title; });
    vi.stubGlobal("print", print);
    document.title = "Dashboard";
    render(<DashboardPageClient initialPlatform={id} />);
    expect(await screen.findByRole("button", { name: "Download PDF" })).toBeDisabled();
    await screen.findByTestId("month-leads");
    expect(screen.getByTestId("dash-report")).toHaveTextContent(`Lead Dashboard · ${label} leads`);
    expect(screen.getByTestId("dash-report")).toHaveTextContent("Filters: none (all leads, all time)");
    // Once the charts have finished animating, a click prints at once (the greyed-out wait itself is covered, on a fully
    // frozen clock, in dashboard-download.test.tsx).
    fireEvent.click(await settleCharts());
    expect(print).toHaveBeenCalledTimes(1);
    expect(titleWhilePrinting).toBe(`AgentzPro Dashboard - ${label} - 2026-10-29`);
    expect(document.title).toBe("Dashboard");
  });

  it("leaves the 'no filters' line out of the PDF header once a filter is set (the filter chips print instead)", async () => {
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    fireEvent.click(await screen.findByRole("option", { name: "Chennai Homes" }));
    await screen.findByRole("button", { name: /Remove Page filter: Chennai Homes/ });
    expect(screen.getByTestId("dash-report")).not.toHaveTextContent("Filters: none");
  });
});

describe("only the platforms the company uses", () => {
  const listedPlatforms = async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Leads platform:/ }));
    const list = await screen.findByRole("listbox", { name: "Leads platform" });
    return within(list).getAllByRole("option").map((option) => option.textContent);
  };

  it("a new company with nothing connected opens on Telecaller and lists only Telecaller", async () => {
    mocks.connection.mockResolvedValue(META_NONE);
    mocks.google.mockResolvedValue(GOOGLE_NONE);
    mocks.webhook.mockResolvedValue(WEBHOOK_NONE);
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(statBodies.map((body) => body.platform)).toEqual(["telecaller"]); // no Facebook request first
    expect(screen.getByText("This Month Telecaller Leads")).toBeInTheDocument();
    expect(await listedPlatforms()).toEqual(["Telecaller"]);
    expect(window.location.search).toBe("");
  });

  it("asks for no numbers until it knows which platforms the company uses", async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.connection.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<DashboardPageClient />);
    await act(async () => { await Promise.resolve(); });
    expect(statBodies).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Leads platform:/ })).not.toBeInTheDocument();
    await act(async () => { finish(META_CONNECTED); });
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "facebook" });
  });

  it("a Facebook login with no Page picked does not count as connected", async () => {
    mocks.connection.mockResolvedValue({ connectionStatus: "active", pages: [] });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "google_ads" });
    expect(await listedPlatforms()).toEqual(["Google Ads", "Webhook", "Telecaller"]);
  });

  it("Sign in with Google alone does not list Google Ads: no lead arrives without the webhook", async () => {
    mocks.google.mockResolvedValue(GOOGLE_SIGNED_IN);
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Webhook", "Telecaller"]);
  });

  it("keeps a disconnected Facebook Page and a stopped Google webhook, so their old leads stay reachable", async () => {
    mocks.connection.mockResolvedValue({ connectionStatus: "disconnected", pages: [{ id: PAGE_ID, status: "disconnected" }] });
    mocks.google.mockResolvedValue({ ...GOOGLE_NONE, webhookStopped: true });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "Telecaller"]);
  });

  it("a link to a platform the company doesn't use opens its first platform and corrects the URL", async () => {
    mocks.google.mockResolvedValue(GOOGLE_NONE);
    window.history.replaceState(null, "", "/dashboard?platform=google_ads");
    render(<DashboardPageClient initialPlatform="google_ads" />);
    await screen.findByTestId("month-leads");
    expect(statBodies.map((body) => body.platform)).toEqual(["facebook"]);
    expect(window.location.search).toBe("");
  });

  it("drops ?platform= when switching back to the company's first platform", async () => {
    mocks.connection.mockResolvedValue(META_NONE);
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    fireEvent.click(screen.getByRole("button", { name: "Leads platform: Google Ads" }));
    fireEvent.click(await screen.findByRole("option", { name: "Telecaller" }));
    await waitFor(() => expect(window.location.search).toBe("?platform=telecaller"));
    fireEvent.click(screen.getByRole("button", { name: "Leads platform: Telecaller" }));
    fireEvent.click(await screen.findByRole("option", { name: "Google Ads" }));
    await waitFor(() => expect(window.location.search).toBe(""));
  });

  it("keeps a platform whose connection check failed, so an error never hides real leads", async () => {
    mocks.connection.mockRejectedValue(new Error("network"));
    mocks.google.mockResolvedValue(GOOGLE_NONE);
    mocks.webhook.mockResolvedValue(WEBHOOK_NONE);
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "facebook" });
    expect(await listedPlatforms()).toEqual(["Facebook", "Telecaller"]);
  });

  it("lists Webhook only once the company created its webhook, and keeps it after Stop", async () => {
    mocks.webhook.mockResolvedValue(WEBHOOK_NONE);
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Telecaller"]);
    unmount();
    mocks.webhook.mockResolvedValue({ ...WEBHOOK_NONE, webhookStopped: true });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "Telecaller"]);
  });

  it("lists 99acres only once the company generated its 99acres URL, after Webhook and before Telecaller", async () => {
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).not.toContain("99acres");
    unmount();
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "99acres", "Telecaller"]);
  });

  it("keeps 99acres when its check failed, so an error never hides real leads", async () => {
    mocks.portals.mockRejectedValue(new Error("network"));
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toContain("99acres");
  });

  it("lists MagicBricks only once the company generated its MagicBricks URL, after 99acres and before Telecaller", async () => {
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).not.toContain("MagicBricks");
    unmount();
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "99acres", "MagicBricks", "Telecaller"]);
  });

  it("keeps MagicBricks when its check failed, without hiding any other platform", async () => {
    mocks.magicbricks.mockRejectedValue(new Error("network"));
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "MagicBricks", "Telecaller"]);
  });

  it("lists Housing.com only once the company generated its Housing.com URL, after MagicBricks and before Telecaller", async () => {
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).not.toContain("Housing.com");
    unmount();
    mocks.housing.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "99acres", "MagicBricks", "Housing.com", "Telecaller"]);
  });

  it("keeps Housing.com when its check failed, without hiding any other platform", async () => {
    mocks.housing.mockRejectedValue(new Error("network"));
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "Housing.com", "Telecaller"]);
  });

  it("lists Sulekha only once the company generated its Sulekha URL, after Housing.com and before Telecaller", async () => {
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.housing.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).not.toContain("Sulekha");
    unmount();
    mocks.sulekha.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "99acres", "MagicBricks", "Housing.com", "Sulekha", "Telecaller"]);
  });

  it("keeps Sulekha when its check failed, without hiding any other platform", async () => {
    mocks.sulekha.mockRejectedValue(new Error("network"));
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "Sulekha", "Telecaller"]);
  });

  it("lists NoBroker only once the company generated its NoBroker URL, after Sulekha and before Telecaller", async () => {
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.housing.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.sulekha.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).not.toContain("NoBroker");
    unmount();
    mocks.nobroker.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "99acres", "MagicBricks", "Housing.com", "Sulekha", "NoBroker", "Telecaller"]);
  });

  it("keeps NoBroker when its check failed, without hiding any other platform", async () => {
    mocks.nobroker.mockRejectedValue(new Error("network"));
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "NoBroker", "Telecaller"]);
  });

  it("lists OLX Home only once the company generated its OLX Home URL, after NoBroker and before Telecaller", async () => {
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.housing.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.sulekha.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.nobroker.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).not.toContain("OLX Home");
    unmount();
    mocks.olxHome.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "99acres", "MagicBricks", "Housing.com", "Sulekha", "NoBroker", "OLX Home", "Telecaller"]);
  });

  it("keeps OLX Home when its check failed, without hiding any other platform", async () => {
    mocks.olxHome.mockRejectedValue(new Error("network"));
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "OLX Home", "Telecaller"]);
  });

  it("lists RoofandFloor only once the company generated its RoofandFloor URL, after OLX Home and before Telecaller", async () => {
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.housing.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.sulekha.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.nobroker.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    mocks.olxHome.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    const { unmount } = render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).not.toContain("RoofandFloor");
    unmount();
    mocks.roofandfloor.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "99acres", "MagicBricks", "Housing.com", "Sulekha", "NoBroker", "OLX Home", "RoofandFloor", "Telecaller"]);
  });

  it("keeps RoofandFloor when its check failed, without hiding any other platform", async () => {
    mocks.roofandfloor.mockRejectedValue(new Error("network"));
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(await listedPlatforms()).toEqual(["Facebook", "Google Ads", "Webhook", "RoofandFloor", "Telecaller"]);
  });
});

describe("dashboard 99acres view", () => {
  it("shows 99acres leads with the common charts only, no Page, Ad or Campaign filter and no connection warning", async () => {
    mocks.portals.mockResolvedValue({ portals: [{ portal: "99acres", hasIntegration: true }] });
    render(<DashboardPageClient initialPlatform="99acres" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "99acres" });
    expect(screen.getByText("This Month 99acres Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Integrations|Connection|Reconnect/ })).not.toBeInTheDocument();
  });
});

describe("dashboard MagicBricks view", () => {
  it("shows MagicBricks leads with the common charts only, no Page, Ad or Campaign filter and no connection warning", async () => {
    mocks.magicbricks.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient initialPlatform="magicbricks" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "magicbricks" });
    expect(screen.getByText("This Month MagicBricks Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Integrations|Connection|Reconnect/ })).not.toBeInTheDocument();
  });
});

describe("dashboard Housing.com view", () => {
  it("shows Housing.com leads with the common charts only, no Page, Ad or Campaign filter and no connection warning", async () => {
    mocks.housing.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient initialPlatform="housing" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "housing" });
    expect(screen.getByText("This Month Housing.com Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Integrations|Connection|Reconnect/ })).not.toBeInTheDocument();
  });
});

describe("dashboard Sulekha view", () => {
  it("shows Sulekha leads with the common charts only, no Page, Ad or Campaign filter and no connection warning", async () => {
    mocks.sulekha.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient initialPlatform="sulekha" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "sulekha" });
    expect(screen.getByText("This Month Sulekha Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Integrations|Connection|Reconnect/ })).not.toBeInTheDocument();
  });
});

describe("dashboard NoBroker view", () => {
  it("shows NoBroker leads with the common charts only, no Page, Ad or Campaign filter and no connection warning", async () => {
    mocks.nobroker.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient initialPlatform="nobroker" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "nobroker" });
    expect(screen.getByText("This Month NoBroker Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Integrations|Connection|Reconnect/ })).not.toBeInTheDocument();
  });
});

describe("dashboard OLX Home view", () => {
  it("shows OLX Home leads with the common charts only, no Page, Ad or Campaign filter and no connection warning", async () => {
    mocks.olxHome.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient initialPlatform="olx_home" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "olx_home" });
    expect(screen.getByText("This Month OLX Home Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Integrations|Connection|Reconnect/ })).not.toBeInTheDocument();
  });
});

describe("dashboard RoofandFloor view", () => {
  it("shows RoofandFloor leads with the common charts only, no Page, Ad or Campaign filter and no connection warning", async () => {
    mocks.roofandfloor.mockResolvedValue({ canManage: true, hasIntegration: true, integration: null });
    render(<DashboardPageClient initialPlatform="roofandfloor" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "roofandfloor" });
    expect(screen.getByText("This Month RoofandFloor Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Integrations|Connection|Reconnect/ })).not.toBeInTheDocument();
  });
});

describe("dashboard Webhook view", () => {
  it("shows webhook leads with the common charts only, and no Page, Ad or Campaign filter", async () => {
    render(<DashboardPageClient initialPlatform="custom_webhook" />);
    await screen.findByTestId("month-leads");
    expect(statBodies[0]).toMatchObject({ platform: "custom_webhook" });
    expect(statBodies[0]).not.toHaveProperty("pageRecordId");
    expect(screen.getByText("This Month Webhook Leads")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by label")).toBeInTheDocument();
    expect(screen.getByTestId("Leads by status")).toBeInTheDocument();
    expect(screen.queryByTestId("Leads by Facebook Page")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Campaign" })).not.toBeInTheDocument();
  });

  it("warns that new webhook leads are refused once the owner stopped the webhook, on the Webhook view only", async () => {
    mocks.webhook.mockResolvedValue({ ...WEBHOOK_NONE, webhookStopped: true });
    render(<DashboardPageClient initialPlatform="custom_webhook" />);
    await screen.findByTestId("month-leads");
    expect(await screen.findByText("Webhook is stopped. New webhook leads are refused.")).toBeInTheDocument();
    cleanup();
    render(<DashboardPageClient />);
    await screen.findByTestId("month-leads");
    expect(screen.queryByText("Webhook is stopped. New webhook leads are refused.")).not.toBeInTheDocument();
  });
});
