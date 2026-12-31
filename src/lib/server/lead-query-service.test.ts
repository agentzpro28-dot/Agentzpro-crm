// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FINAL_LEAD_STATUSES, LEAD_LABELS, SHOWN_LEAD_LABELS } from "@/features/leads/lead-options";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countLeadsSavedSince, countNewLeadsOnFirstPage, deleteLead, getLeadFilterOptions, getLeadFormAnswers, getLeadsCursor, deleteLeads, queryLeads, resolveTenantTimezone, updateLeadDetails, updateLeadSecondStatus, updateLeadTriage } from "@/lib/server/lead-query-service";

const unlabelledSql = () => readFileSync(join(process.cwd(), "supabase", "migrations", "20261231200000_unlabelled_leads.sql"), "utf8");

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/server/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }) }));

function builder(result: { data: unknown; error: unknown; count?: number }) {
  const query: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ["select", "eq", "is", "not", "or", "gt", "gte", "lt", "lte", "order", "range", "limit", "update", "delete", "in"]) {
    query[method] = vi.fn(() => query);
  }
  query.single = vi.fn(() => Promise.resolve(result));
  query.maybeSingle = vi.fn(() => Promise.resolve(result));
  return Object.assign(query, { then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve(result)) });
}

/** list_lead_filter_ads is read like a table (ordered before the API row cap); list_google_lead_campaigns is awaited. */
function stubFilterRpcs(campaigns: { data: unknown; error: unknown }, ads: { data: unknown; error: unknown } = { data: [], error: null }) {
  const adsQuery = builder(ads);
  mocks.rpc.mockImplementation((name: string) => name === "list_lead_filter_ads" ? adsQuery : Promise.resolve(campaigns));
  return adsQuery;
}

const context = { tenantId: "tenant-a", userId: "user-a" };
/** The first read of a CSV download. */
const EXPORT_PAGE = { offset: 0, limit: 1000, savedBefore: "2026-11-13T09:00:00.123456+00:00" };

beforeEach(() => vi.resetAllMocks());

describe("tenant-scoped lead query contracts", () => {
  it("always scopes lead queries by the authenticated tenant and composes Page plus ad filters", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { pageRecordId: "page-a", adId: "ad-a" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("facebook_page_record_id", "page-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_ad_ref", "ad-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "facebook");
  });

  it("uses a null ad predicate for Unattributed and no ad predicate for All ads", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { adId: "unattributed" });
    expect(leads.is).toHaveBeenCalledWith("lead_ad_ref", null);
    leads.is.mockClear();
    await queryLeads(context, {});
    expect(leads.is).not.toHaveBeenCalled();
  });

  it("returns distinct ads by ID, preserving duplicate display names and Page scope", async () => {
    const pages = builder({ data: [{ id: "page-a", facebook_page_name: "Page A" }], error: null });
    mocks.from.mockImplementation((table: string) => table === "facebook_pages" ? pages : builder({ data: [], error: null }));
    const ads = stubFilterRpcs({ data: { campaigns: [], hasUnattributed: false }, error: null }, { data: [
      { ad_id: "ad-1", ad_name: "Same Name", newest_lead_at: "2026-09-09T02:00:00+00:00" },
      { ad_id: "ad-2", ad_name: "Same Name", newest_lead_at: "2026-09-09T01:00:00+00:00" },
    ], error: null });
    const result = await getLeadFilterOptions(context, true, "page-a");
    expect(result.ads).toEqual([{ id: "ad-1", name: "Same Name" }, { id: "ad-2", name: "Same Name" }]);
    expect(mocks.rpc).toHaveBeenCalledWith("list_lead_filter_ads", { p_tenant_id: "tenant-a", p_page_record_id: "page-a" });
    expect(ads.order).toHaveBeenNthCalledWith(1, "newest_lead_at", { ascending: false });
  });

  it("lists ads from the database function (no lead rows read), named and defaulted by each ad's newest lead", async () => {
    const pages = builder({ data: [], error: null });
    const leads = builder({ data: [], error: null });
    mocks.from.mockImplementation((table: string) => table === "facebook_pages" ? pages : leads);
    stubFilterRpcs({ data: { campaigns: [], hasUnattributed: false }, error: null }, { data: [
      { ad_id: "ad-new", ad_name: null, newest_lead_at: "2026-11-13T09:00:00+00:00" },
      { ad_id: "ad-old", ad_name: "Old Villa", newest_lead_at: "2025-01-01T00:00:00+00:00" },
    ], error: null });
    const result = await getLeadFilterOptions(context, true);
    expect(result.ads).toEqual([{ id: "ad-new", name: null }, { id: "ad-old", name: "Old Villa" }]);
    expect(result.defaultAdId).toBe("ad-new");
    expect(mocks.rpc).toHaveBeenCalledWith("list_lead_filter_ads", { p_tenant_id: "tenant-a" });
    expect(mocks.from).not.toHaveBeenCalledWith("lead_data");
  });

  it("ignores a Page that is not one of the tenant's active Pages, and fails the filters when the ad list fails", async () => {
    mocks.from.mockImplementation(() => builder({ data: [{ id: "page-a", facebook_page_name: "Page A" }], error: null }));
    stubFilterRpcs({ data: { campaigns: [], hasUnattributed: false }, error: null });
    await getLeadFilterOptions(context, true, "page-of-another-tenant");
    expect(mocks.rpc).toHaveBeenCalledWith("list_lead_filter_ads", { p_tenant_id: "tenant-a" });
    stubFilterRpcs({ data: { campaigns: [], hasUnattributed: false }, error: null }, { data: null, error: { code: "57014" } });
    await expect(getLeadFilterOptions(context, true)).rejects.toMatchObject({ status: 500, code: "LEAD_FILTERS_FAILED" });
  });

  it("export mode reads one download page (not the visible page) of leads saved before the download, with Ad Name/ID fields", async () => {
    const leads = builder({ data: [{ id: "lead-1", lead_name: "Client", lead_email: "client@example.com", lead_phone: "9999999999", ad_id: "ad-1", ad_name: "Campaign", lead_created_time: "2026-09-09T02:00:00Z", status: "New Lead", label: "Warm", facebook_pages: { facebook_page_name: "Page A" } }], error: null, count: 1 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, { pageRecordId: "page-a", adId: "ad-1", page: 3, pageSize: 25 }, { ...EXPORT_PAGE, offset: 2000 });
    expect(leads.range).toHaveBeenCalledTimes(1);
    expect(leads.range).toHaveBeenCalledWith(2000, 2999);
    expect(leads.lte).toHaveBeenCalledWith("created_at", EXPORT_PAGE.savedBefore);
    // A download page needs no exact count (only the table's pages do).
    expect(leads.select.mock.calls[0][1]).toBeUndefined();
    expect(result.items[0]).toMatchObject({ adId: "ad-1", adName: "Campaign", facebookPage: "Page A" });
  });

  it("Telecaller = every call-in lead; a platform = every lead that belongs to it; Unattributed only matches Facebook", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "telecaller" });
    expect(leads.eq).toHaveBeenCalledWith("lead_source", "telecaller");
    expect(leads.eq).not.toHaveBeenCalledWith("lead_platform", expect.anything());
    leads.eq.mockClear();
    // A call-in lead whose "Came from" is Google Ads has lead_platform = 'google_ads', so it is in this filter too.
    await queryLeads(context, { source: "google_ads" });
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "google_ads");
    expect(leads.eq).not.toHaveBeenCalledWith("lead_source", expect.anything());
    leads.eq.mockClear();
    await queryLeads(context, { adId: "unattributed" });
    expect(leads.is).toHaveBeenCalledWith("lead_ad_ref", null);
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "facebook");
    leads.eq.mockClear();
    await queryLeads(context, {});
    expect(leads.eq).not.toHaveBeenCalledWith("lead_source", expect.anything());
    expect(leads.eq).not.toHaveBeenCalledWith("lead_platform", expect.anything());
  });

  it("keeps the search OR and the source filter as separate predicates, so both apply", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "facebook", search: "Ravi" });
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "facebook");
    expect(leads.or).toHaveBeenCalledTimes(1);
    expect(leads.or.mock.calls[0][0]).not.toContain("lead_platform");
  });

  it("shows a call-in lead with no Lead ID, Page or Ad, and leaves Facebook rows unchanged", async () => {
    const leads = builder({ data: [
      { id: "lead-1", leadgen_id: null, lead_name: "Caller", lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-10-26T10:00:00Z", status: "New Lead", label: "Warm", label_source: "telecaller", lead_source: "telecaller", facebook_pages: null },
      { id: "lead-2", leadgen_id: "123", lead_name: "Meta", lead_phone: "9999999999", ad_id: null, ad_name: null, lead_created_time: "2026-10-26T09:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "facebook", facebook_pages: { facebook_page_name: "Page A" } },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(result.items[0]).toMatchObject({ source: "telecaller", leadgenId: "", facebookPage: "-", adName: "-", leadName: "Caller" });
    expect(result.items[1]).toMatchObject({ source: "facebook", leadgenId: "123", facebookPage: "Page A", adName: "Unattributed" });
  });

  it("shows a call-in lead's \"Came from\" platform and ad in Page / Ad Name, with no ad id of its own", async () => {
    const callIn = { leadgen_id: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-10-30T10:00:00Z", status: "New Lead", label: "Warm", label_source: "telecaller", lead_source: "telecaller", facebook_pages: null };
    const leads = builder({ data: [
      { ...callIn, id: "lead-1", lead_name: "From FB ad", came_from_platform: "facebook", came_from_ref_name: "Villa Ad" },
      { ...callIn, id: "lead-2", lead_name: "From Google", came_from_platform: "google_ads", came_from_ref_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(result.items[0]).toMatchObject({ source: "telecaller", leadgenId: "", facebookPage: "Facebook", adName: "Villa Ad", adId: null });
    expect(result.items[1]).toMatchObject({ source: "telecaller", facebookPage: "Google Ads", adName: "-", adId: null });
  });

  it("shows a Google Ads lead with Google's lead id, 'Google Ads' as the page, and a placeholder until the campaign name arrives", async () => {
    const google = { leadgen_id: null, lead_phone: "9876543210", ad_id: null, lead_created_time: "2026-10-28T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "google_ads", facebook_pages: null };
    const leads = builder({ data: [
      { ...google, id: "lead-1", google_lead_id: "g-1", google_campaign_id: "111", lead_name: "A", ad_name: null },
      { ...google, id: "lead-2", google_lead_id: "g-2", google_campaign_id: "111", lead_name: "B", ad_name: "Chennai Villas" },
      { ...google, id: "lead-3", google_lead_id: "g-3", google_campaign_id: null, lead_name: "C", ad_name: null },
    ], error: null, count: 3 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(result.items[0]).toMatchObject({ source: "google_ads", leadgenId: "g-1", facebookPage: "Google Ads", adName: "Google Ads · Campaign 111", adId: null });
    expect(result.items[1]).toMatchObject({ adName: "Chennai Villas" });
    expect(result.items[2]).toMatchObject({ adName: "Unattributed" });
  });
});

describe("Google Ads Campaign filter", () => {
  const leadsWithTimezone = () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    return leads;
  };

  it("matches a campaign by Google's campaign id or a call-in lead's picked campaign, scoped to Google Ads", async () => {
    const leads = leadsWithTimezone();
    await queryLeads(context, { campaignId: "22334455" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "google_ads");
    expect(leads.or).toHaveBeenCalledWith("google_campaign_id.eq.22334455,lead_ad_ref.eq.22334455");
    expect(leads.eq).not.toHaveBeenCalledWith("lead_platform", "facebook");
  });

  it("Unattributed = a Google Ads lead with neither campaign column, with no OR", async () => {
    const leads = leadsWithTimezone();
    await queryLeads(context, { campaignId: "unattributed" });
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "google_ads");
    expect(leads.is).toHaveBeenCalledWith("google_campaign_id", null);
    expect(leads.is).toHaveBeenCalledWith("lead_ad_ref", null);
    expect(leads.or).not.toHaveBeenCalled();
  });

  it("adds no campaign predicate for All campaigns", async () => {
    const leads = leadsWithTimezone();
    await queryLeads(context, { source: "google_ads" });
    expect(leads.or).not.toHaveBeenCalled();
    expect(leads.is).not.toHaveBeenCalled();
  });

  it("keeps the search OR and the campaign OR as two separate predicates, so both apply", async () => {
    const leads = leadsWithTimezone();
    await queryLeads(context, { source: "google_ads", campaignId: "111", search: "Ravi" });
    expect(leads.or).toHaveBeenCalledTimes(2);
    const [campaignOr, searchOr] = leads.or.mock.calls.map((call) => String(call[0]));
    expect(campaignOr).toBe("google_campaign_id.eq.111,lead_ad_ref.eq.111");
    expect(searchOr).toContain("lead_name.ilike.%Ravi%");
    expect(searchOr).not.toContain("google_campaign_id");
  });

  it("offers this tenant's campaigns from list_google_lead_campaigns, and Unattributed only when it exists", async () => {
    mocks.from.mockImplementation(() => builder({ data: [], error: null }));
    stubFilterRpcs({ data: { campaigns: [{ id: "111", name: "Chennai Villas" }, { id: 7, name: "bad" }, null], hasUnattributed: true }, error: null });
    const options = await getLeadFilterOptions(context, true);
    expect(mocks.rpc).toHaveBeenCalledWith("list_google_lead_campaigns", { p_tenant_id: "tenant-a" });
    expect(options.campaigns).toEqual([{ id: "111", name: "Chennai Villas" }]);
    expect(options.hasUnattributedCampaign).toBe(true);
  });

  it("keeps Page, Ad and Assignee when only the campaign lookup fails, and reports the campaigns as unavailable", async () => {
    const pages = builder({ data: [{ id: "page-a", facebook_page_name: "Page A" }], error: null });
    mocks.from.mockImplementation((table: string) => table === "facebook_pages" ? pages : builder({ data: [], error: null }));
    stubFilterRpcs({ data: null, error: { code: "PGRST202", message: "relation secret detail" } }, { data: [{ ad_id: "ad-1", ad_name: "Villa", newest_lead_at: "2026-09-09T02:00:00+00:00" }], error: null });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const options = await getLeadFilterOptions(context, true);
    expect(options).toMatchObject({ pages: [{ id: "page-a", name: "Page A" }], ads: [{ id: "ad-1", name: "Villa" }], campaigns: [], hasUnattributedCampaign: false, campaignsUnavailable: true, isOwner: true });
    expect(logged).toHaveBeenCalledWith(JSON.stringify({ operation: "lead_filter_options", code: "GOOGLE_CAMPAIGNS_LOOKUP_FAILED", dbCode: "PGRST202" }));
    expect(String(logged.mock.calls[0][0])).not.toContain("secret");
    logged.mockRestore();
  });

  it("offers only campaign ids the lead routes accept, and names a blank-named campaign by its id", async () => {
    mocks.from.mockImplementation(() => builder({ data: [], error: null }));
    stubFilterRpcs({ data: { campaigns: [{ id: "", name: "Empty id" }, { id: "abc", name: "Letters" }, { id: "customers/1/campaigns/2", name: "Path" }, { id: " 123", name: "Space" }, { id: "1".repeat(31), name: "Too long" }, { id: "456", name: "  " }, { id: "111", name: "Chennai Villas" }], hasUnattributed: false }, error: null });
    expect((await getLeadFilterOptions(context, true)).campaigns).toEqual([{ id: "456", name: "Campaign 456" }, { id: "111", name: "Chennai Villas" }]);
  });

  it("reports the campaigns as available when the lookup works", async () => {
    mocks.from.mockImplementation(() => builder({ data: [], error: null }));
    stubFilterRpcs({ data: { campaigns: [], hasUnattributed: false }, error: null });
    expect((await getLeadFilterOptions(context, true)).campaignsUnavailable).toBe(false);
  });
});

describe("deleteLead", () => {
  it("deletes exactly the tenant-scoped row and returns its id", async () => {
    const leads = builder({ data: { id: "lead-1" }, error: null });
    mocks.from.mockReturnValue(leads);
    const result = await deleteLead(context, "lead-1");
    expect(leads.delete).toHaveBeenCalled();
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("id", "lead-1");
    expect(result).toEqual({ id: "lead-1" });
  });

  it("throws LEAD_NOT_FOUND when nothing matched (wrong tenant or already deleted)", async () => {
    const leads = builder({ data: null, error: null });
    mocks.from.mockReturnValue(leads);
    await expect(deleteLead(context, "missing-lead")).rejects.toMatchObject({ code: "LEAD_NOT_FOUND", status: 404 });
  });

  it("reports a blocked delete when a foreign key still references the lead", async () => {
    const leads = builder({ data: null, error: { code: "23503", message: "violates foreign key constraint" } });
    mocks.from.mockReturnValue(leads);
    await expect(deleteLead(context, "lead-1")).rejects.toMatchObject({ code: "LEAD_DELETE_BLOCKED", status: 409 });
  });
});

const NO_DETAILS = { need: null, budgetFrom: null, budgetTo: null };

describe("getLeadFormAnswers", () => {
  /** lead_data answers with `leads`, the AI label table with `row`. */
  function withLead(leads: ReturnType<typeof builder>, row: { data: unknown; error: unknown } = { data: null, error: null }) {
    const scores = builder(row as never);
    mocks.from.mockImplementation((table: string) => (table === "lead_label_classifications" ? scores : leads));
    return scores;
  }

  const row = (values: Record<string, unknown>) => ({ data: { ai_label: null, ai_score: null, ai_reasons: null, ai_reason: null, ...values }, error: null });
  it.each([
    ["a scored lead", {}, row({ ai_label: "Hot", ai_score: 82, ai_reasons: ["Buying soon", "Loan ready"], ai_reason: "Buying soon; Loan ready" }), { state: "scored", label: "Hot", score: 82, reasons: ["Buying soon", "Loan ready"], teamLabel: null }],
    ["a score of 0", {}, row({ ai_label: "Cold", ai_score: 0, ai_reasons: [] }), { state: "scored", label: "Cold", score: 0, reasons: [], teamLabel: null }],
    ["a lead labelled before scores were kept", {}, row({ ai_label: "Warm", ai_reason: "Budget fits" }), { state: "scored", label: "Warm", score: null, reasons: ["Budget fits"], teamLabel: null }],
    ["a scored lead whose label the team changed", { label: "Cold", label_source: "telecaller" }, row({ ai_label: "Hot", ai_score: 70, ai_reasons: ["x"] }), { state: "scored", label: "Hot", score: 70, reasons: ["x"], teamLabel: "Cold" }],
    ["a scored lead the team gave the same label", { label: "Hot", label_source: "telecaller" }, row({ ai_label: "Hot", ai_score: 70, ai_reasons: ["x"] }), { state: "scored", label: "Hot", score: 70, reasons: ["x"], teamLabel: null }],
    ["a label only the AI owns, whatever the list on screen shows", { label: "Warm", label_source: "ai" }, row({ ai_label: "Hot", ai_score: 70, ai_reasons: ["x"] }), { state: "scored", label: "Hot", score: 70, reasons: ["x"], teamLabel: null }],
    ["a lead still waiting", { lead_source: "facebook", label_source: "default" }, row({}), { state: "waiting" }],
    ["a lead added by hand", { lead_source: "telecaller", label_source: "telecaller" }, row({}), { state: "by_hand" }],
    ["a lead the team labelled first", { lead_source: "facebook", label_source: "telecaller" }, row({}), { state: "team" }],
  ])("gives the AI score of %s", async (_case, lead, classification, expected) => {
    const scores = withLead(builder({ data: { field_data: [], ...lead }, error: null }), classification);
    expect((await getLeadFormAnswers(context, "lead-1")).aiScore).toEqual(expected);
    expect(scores.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(scores.eq).toHaveBeenCalledWith("lead_id", "lead-1");
  });

  it("still gives the answers when the score cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    withLead(builder({ data: { field_data: [{ name: "city", values: ["Chennai"] }] }, error: null }), { data: null, error: { code: "42703", message: "column does not exist" } });
    expect(await getLeadFormAnswers(context, "lead-1")).toMatchObject({ answers: [{ name: "city", values: ["Chennai"] }], aiScore: { state: "unavailable" } });
    log.mockRestore();
  });

  it("reads only the answers, need and budget of the tenant-scoped lead and keeps the form's order without name, email and phone", async () => {
    const leads = builder({ data: { field_data: [
      { name: "full_name", values: ["Kumar"] },
      { name: "budget_range", values: ["70_lakhs"] },
      { name: "email", values: ["kumar@example.com"] },
      { name: "phone_number", values: ["+919999999999"] },
      { name: "home_loan_needed?", values: ["no"] },
      { name: "first_name", values: ["K"] },
      { name: "preferred_areas", values: ["Anna Nagar", "  ", "Velachery"] },
    ], buyer_need: "2 BHK", budget_from: null, budget_to: 7_500_000 }, error: null });
    withLead(leads);
    const result = await getLeadFormAnswers(context, "lead-1");
    expect(mocks.from).toHaveBeenCalledWith("lead_data");
    expect(leads.select).toHaveBeenCalledWith("field_data,buyer_need,budget_from,budget_to,lead_source,label,label_source");
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("id", "lead-1");
    expect(result).toEqual({ answers: [
      { name: "budget_range", values: ["70_lakhs"] },
      { name: "home_loan_needed?", values: ["no"] },
      { name: "preferred_areas", values: ["Anna Nagar", "Velachery"] },
    ], details: { need: "2 BHK", budgetFrom: null, budgetTo: 7_500_000 }, aiScore: { state: "waiting" } });
  });

  it("skips unanswered and malformed entries instead of failing", async () => {
    const leads = builder({ data: { field_data: [
      { name: "message", values: [""] },
      { name: "city" },
      { values: ["orphan"] },
      null,
      "garbage",
      { name: "site_visit", values: [3, " this_weekend "] },
    ] }, error: null });
    withLead(leads);
    expect(await getLeadFormAnswers(context, "lead-1")).toEqual({ answers: [{ name: "site_visit", values: ["this_weekend"] }], details: NO_DETAILS, aiScore: { state: "waiting" } });
  });

  it("returns no answers when field_data is not an array", async () => {
    withLead(builder({ data: { field_data: null }, error: null }));
    expect(await getLeadFormAnswers(context, "lead-1")).toEqual({ answers: [], details: NO_DETAILS, aiScore: { state: "waiting" } });
  });

  it("throws LEAD_NOT_FOUND for a lead outside this tenant, and LEAD_ANSWERS_FAILED on a database error", async () => {
    mocks.from.mockReturnValue(builder({ data: null, error: null }));
    await expect(getLeadFormAnswers(context, "other-tenant-lead")).rejects.toMatchObject({ code: "LEAD_NOT_FOUND", status: 404 });
    mocks.from.mockReturnValue(builder({ data: null, error: { code: "57014", message: "timeout" } }));
    await expect(getLeadFormAnswers(context, "lead-1")).rejects.toMatchObject({ code: "LEAD_ANSWERS_FAILED", status: 500 });
  });
});

describe("lead timeline hooks into the leads list", () => {
  const leadRow = (id: string) => ({ id, lead_name: "Client", lead_email: null, lead_phone: null, ad_id: null, ad_name: null, lead_created_time: "2026-09-09T02:00:00Z", status: "New Lead", label: "Warm", label_source: "default", facebook_pages: { facebook_page_name: "Page A" } });

  it("marks which leads on the page have an open task, with one tenant-scoped query", async () => {
    const leads = builder({ data: [leadRow("lead-1"), leadRow("lead-2")], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    const tasks = builder({ data: [{ lead_id: "lead-2" }], error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : table === "lead_tasks" ? tasks : leads);
    const result = await queryLeads(context, {});
    expect(result.items.map((item) => item.hasOpenTask)).toEqual([false, true]);
    expect(tasks.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(tasks.eq).toHaveBeenCalledWith("status", "open");
    expect(tasks.in).toHaveBeenCalledWith("lead_id", ["lead-1", "lead-2"]);
  });

  it("skips the open-task lookup in export mode", async () => {
    const leads = builder({ data: [leadRow("lead-1")], error: null, count: 1 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(mocks.from).not.toHaveBeenCalledWith("lead_tasks");
    expect(result.items[0].hasOpenTask).toBeUndefined();
  });

  it("changes status through update_lead_status with the session's tenant and user as actor", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ lead_id: "lead-1", lead_status: "Working", lead_label: "Warm", lead_label_source: "default" }], error: null });
    const result = await updateLeadTriage(context, "lead-1", { status: "Working" });
    expect(mocks.rpc).toHaveBeenCalledWith("update_lead_status", { p_tenant_id: "tenant-a", p_lead_id: "lead-1", p_status: "Working", p_actor_user_id: "user-a" });
    expect(mocks.from).not.toHaveBeenCalled();
    expect(result).toEqual({ id: "lead-1", status: "Working", label: "Warm", labelSource: "default" });
  });

  it("maps a status change that matched no lead to 404, and a rejected actor to 403", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [], error: null });
    await expect(updateLeadTriage(context, "lead-x", { status: "Working" })).rejects.toMatchObject({ status: 404, code: "LEAD_NOT_FOUND" });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    await expect(updateLeadTriage(context, "lead-1", { status: "Working" })).rejects.toMatchObject({ status: 403, code: "LEAD_UPDATE_FORBIDDEN" });
  });

  it("keeps a label change as a direct tenant-scoped update (labels are not on the timeline)", async () => {
    const leads = builder({ data: { id: "lead-1", status: "New Lead", label: "Hot", label_source: "telecaller" }, error: null });
    mocks.from.mockReturnValue(leads);
    await updateLeadTriage(context, "lead-1", { label: "Hot" });
    expect(leads.update).toHaveBeenCalledWith({ label: "Hot" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("second status", () => {
  it("reads second_status with every lead and returns it as secondStatus (null when unset)", async () => {
    const leads = builder({ data: [
      { id: "lead-1", leadgen_id: "lg-1", lead_created_time: "2026-11-20T05:00:00Z", status: "Site visit done", second_status: "Disqualified", label: "Warm", lead_source: "facebook" },
      { id: "lead-2", leadgen_id: "lg-2", lead_created_time: "2026-11-20T04:00:00Z", status: "New Lead", second_status: null, label: "Warm", lead_source: "facebook" },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(String(leads.select.mock.calls[0][0])).toContain(",status,second_status,label,");
    expect(result.items.map((item) => [item.status, item.secondStatus])).toEqual([["Site visit done", "Disqualified"], ["New Lead", null]]);
  });

  it("matches the Status filter on the main or the second status, quoting values with spaces and an apostrophe", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { status: "Didn't pick the call" });
    expect(leads.or).toHaveBeenCalledWith(`status.eq."Didn't pick the call",second_status.eq."Didn't pick the call"`);
    expect(leads.eq).not.toHaveBeenCalledWith("status", expect.anything());
  });

  it("saves only second_status with a tenant-scoped update, never the status RPC (so no timeline entry)", async () => {
    const leads = builder({ data: { id: "lead-1", status: "Site visit done", second_status: "Disqualified" }, error: null });
    mocks.from.mockReturnValue(leads);
    const result = await updateLeadSecondStatus(context, "lead-1", "Disqualified");
    expect(mocks.from).toHaveBeenCalledWith("lead_data");
    expect(leads.update).toHaveBeenCalledWith({ second_status: "Disqualified" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("id", "lead-1");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(result).toEqual({ id: "lead-1", status: "Site visit done", secondStatus: "Disqualified" });
  });

  it("removes the second status with null", async () => {
    const leads = builder({ data: { id: "lead-1", status: "Working", second_status: null }, error: null });
    mocks.from.mockReturnValue(leads);
    const result = await updateLeadSecondStatus(context, "lead-1", null);
    expect(leads.update).toHaveBeenCalledWith({ second_status: null });
    expect(result.secondStatus).toBeNull();
  });

  it("maps a lead outside this tenant to 404 and a database error to 500", async () => {
    mocks.from.mockReturnValueOnce(builder({ data: null, error: null }));
    await expect(updateLeadSecondStatus(context, "lead-x", "Sale")).rejects.toMatchObject({ status: 404, code: "LEAD_NOT_FOUND" });
    mocks.from.mockReturnValueOnce(builder({ data: null, error: { code: "23514" } }));
    await expect(updateLeadSecondStatus(context, "lead-1", "Sale")).rejects.toMatchObject({ status: 500, code: "LEAD_UPDATE_FAILED" });
  });
});


describe("lead assignment in the leads list", () => {
  const PRIYA = "33333333-3333-4333-8333-333333333333";
  const timezone = () => builder({ data: { timezone: "Asia/Kolkata" }, error: null });

  it.each([
    ["unassigned", "is", ["assigned_user_id", null]],
    ["me", "eq", ["assigned_user_id", "user-a"]],
    [PRIYA, "eq", ["assigned_user_id", PRIYA]],
  ] as const)("filters by assignee %s with the matching tenant-scoped predicate", async (assignee, method, args) => {
    const leads = builder({ data: [], error: null, count: 0 });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone() : leads);
    await queryLeads(context, { assignee });
    expect(leads[method]).toHaveBeenCalledWith(...args);
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
  });

  it("adds no assignee predicate when the filter is empty", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone() : leads);
    await queryLeads(context, {});
    expect(leads.is).not.toHaveBeenCalled();
    expect(leads.eq).not.toHaveBeenCalledWith("assigned_user_id", expect.anything());
  });

  it("names each row's assignee from profiles (one lookup), and leaves unassigned rows null", async () => {
    const leads = builder({ data: [
      { id: "lead-1", lead_name: "A", ad_id: "ad-1", lead_created_time: "2026-09-09T02:00:00Z", status: "New Lead", label: "Hot", assigned_user_id: PRIYA },
      { id: "lead-2", lead_name: "B", ad_id: "ad-1", lead_created_time: "2026-09-09T01:00:00Z", status: "New Lead", label: "Hot", assigned_user_id: PRIYA },
      { id: "lead-3", lead_name: "C", ad_id: null, lead_created_time: "2026-09-09T00:00:00Z", status: "New Lead", label: "Hot", assigned_user_id: null },
    ], error: null, count: 3 });
    const profiles = builder({ data: [{ user_id: PRIYA, full_name: "Priya" }], error: null });
    const tasks = builder({ data: [], error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone() : table === "profiles" ? profiles : table === "lead_tasks" ? tasks : leads);
    const result = await queryLeads(context, {});
    expect(result.items.map((item) => [item.assignedUserId, item.assigneeName])).toEqual([[PRIYA, "Priya"], [PRIYA, "Priya"], [null, null]]);
    expect(profiles.in).toHaveBeenCalledTimes(1);
    expect(profiles.in).toHaveBeenCalledWith("user_id", [PRIYA]);
  });

  it("offers the tenant's active members as assignee choices with the filter options", async () => {
    const pages = builder({ data: [], error: null });
    const leads = builder({ data: [], error: null });
    const memberships = builder({ data: [{ user_id: PRIYA }], error: null });
    const profiles = builder({ data: [{ user_id: PRIYA, full_name: "Priya" }], error: null });
    mocks.from.mockImplementation((table: string) => table === "facebook_pages" ? pages : table === "tenant_memberships" ? memberships : table === "profiles" ? profiles : leads);
    stubFilterRpcs({ data: { campaigns: [], hasUnattributed: false }, error: null });
    const options = await getLeadFilterOptions(context, false);
    expect(options.assignees).toEqual([{ userId: PRIYA, fullName: "Priya" }]);
    expect(options.isOwner).toBe(false);
    expect(memberships.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(memberships.eq).toHaveBeenCalledWith("membership_status", "active");
  });
});

describe("the table's order after the shared filters moved", () => {
  it("still sorts the newest lead date first (nulls last), id breaking ties, then pages", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { pageSize: 100 });
    expect(leads.order.mock.calls).toEqual([["lead_created_time", { ascending: false, nullsFirst: false }], ["id", { ascending: false }]]);
    expect(leads.range).toHaveBeenCalledWith(0, 99);
  });
});

describe("getLeadsCursor (when the newest lead was saved)", () => {
  it("reads the session company's newest created_at and returns it exactly as the database wrote it", async () => {
    const leads = builder({ data: { created_at: "2026-11-05T09:30:12.123456+00:00" }, error: null });
    mocks.from.mockReturnValue(leads);
    await expect(getLeadsCursor("tenant-a")).resolves.toBe("2026-11-05T09:30:12.123456+00:00");
    expect(mocks.from).toHaveBeenCalledWith("lead_data");
    expect(leads.select).toHaveBeenCalledWith("created_at");
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(leads.limit).toHaveBeenCalledWith(1);
  });

  it("is null for a company with no leads yet", async () => {
    mocks.from.mockReturnValue(builder({ data: null, error: null }));
    await expect(getLeadsCursor("tenant-a")).resolves.toBeNull();
  });

  it("throws when the read fails, so the route can leave the cursor out", async () => {
    mocks.from.mockReturnValue(builder({ data: null, error: { message: "down" } }));
    await expect(getLeadsCursor("tenant-a")).rejects.toMatchObject({ code: "LEAD_QUERY_FAILED" });
  });
});

describe("countNewLeadsOnFirstPage (the new-leads bar)", () => {
  const since = "2026-11-05T09:30:12.123456+00:00";
  /** The first lead_data query reads the table's first page; the second counts the new ones among it. */
  function stub(pageRows: Array<{ id: string }>, newCount: number, errors: { page?: unknown; count?: unknown } = {}) {
    const page = builder({ data: errors.page ? null : pageRows, error: errors.page ?? null });
    const counted = builder({ data: null, error: errors.count ?? null, count: newCount });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    let leadQueries = 0;
    mocks.from.mockImplementation((table: string) => {
      if (table === "tenants") return timezone;
      leadQueries += 1;
      return leadQueries === 1 ? page : counted;
    });
    return { page, counted, leadQueries: () => leadQueries };
  }

  it("reads only the ids of the table's first page, with the same tenant scope, filters and order", async () => {
    const { page } = stub([{ id: "lead-1" }, { id: "lead-2" }], 1);
    await countNewLeadsOnFirstPage(context, { source: "google_ads", campaignId: "22334455", status: "New Lead", search: "Ravi" }, since, 100);
    expect(page.select).toHaveBeenCalledWith("id");
    expect(page.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(page.eq).toHaveBeenCalledWith("lead_platform", "google_ads");
    expect(page.or).toHaveBeenCalledWith("google_campaign_id.eq.22334455,lead_ad_ref.eq.22334455");
    // The Status filter matches the main or the second status (its own or(), between the campaign and the search).
    expect(page.or).toHaveBeenCalledWith('status.eq."New Lead",second_status.eq."New Lead"');
    expect(page.eq).not.toHaveBeenCalledWith("status", "New Lead");
    expect(String(page.or.mock.calls[2][0])).toContain("lead_name.ilike.%Ravi%");
    expect(page.order.mock.calls).toEqual([["lead_created_time", { ascending: false, nullsFirst: false }], ["id", { ascending: false }]]);
    expect(page.range).toHaveBeenCalledWith(0, 99);
  });

  it("applies the same date window as the table for Today", async () => {
    const { page } = stub([], 0);
    await countNewLeadsOnFirstPage(context, { quickFilter: "today" }, since, 100);
    expect(page.gte).toHaveBeenCalledWith("lead_created_time", expect.any(String));
    expect(page.lt).toHaveBeenCalledWith("lead_created_time", expect.any(String));
  });

  it("counts, in the database, the page's leads saved after the cursor: a count only, tenant-scoped", async () => {
    const { counted } = stub([{ id: "lead-1" }, { id: "lead-2" }, { id: "lead-3" }], 2);
    await expect(countNewLeadsOnFirstPage(context, {}, since, 100)).resolves.toBe(2);
    expect(counted.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
    expect(counted.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(counted.in).toHaveBeenCalledWith("id", ["lead-1", "lead-2", "lead-3"]);
    // The cursor goes to Postgres exactly as received, microseconds included.
    expect(counted.gt).toHaveBeenCalledWith("created_at", since);
  });

  it("counts every row on the page when the company had no leads at the last load (null cursor)", async () => {
    const { leadQueries } = stub([{ id: "lead-1" }, { id: "lead-2" }], 99);
    await expect(countNewLeadsOnFirstPage(context, {}, null, 100)).resolves.toBe(2);
    expect(leadQueries()).toBe(1);
  });

  it("is 0 without a second query when the filters match no lead", async () => {
    const { leadQueries } = stub([], 5);
    await expect(countNewLeadsOnFirstPage(context, { status: "Closed" }, since, 100)).resolves.toBe(0);
    expect(leadQueries()).toBe(1);
  });

  it("never reads past the table's 100 rows", async () => {
    const { page } = stub([], 0);
    await countNewLeadsOnFirstPage(context, {}, since, 500);
    expect(page.range).toHaveBeenCalledWith(0, 99);
  });

  it("throws instead of guessing when either read fails", async () => {
    stub([], 0, { page: { message: "down" } });
    await expect(countNewLeadsOnFirstPage(context, {}, since, 100)).rejects.toMatchObject({ code: "LEAD_QUERY_FAILED" });
    stub([{ id: "lead-1" }], 0, { count: { message: "down" } });
    await expect(countNewLeadsOnFirstPage(context, {}, since, 100)).rejects.toMatchObject({ code: "LEAD_QUERY_FAILED" });
  });
});

describe("webhook leads", () => {
  it("shows the tool's lead_id, 'Webhook' as the page and the source it named as the ad, with no ad id", async () => {
    const webhook = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-11T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "custom_webhook", facebook_pages: null };
    const leads = builder({ data: [
      { ...webhook, id: "lead-1", lead_name: "John", custom_lead_ref: "lp-42", custom_source_name: "Landing Page" },
      { ...webhook, id: "lead-2", lead_name: "Asha", custom_lead_ref: null, custom_source_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("custom_lead_ref,custom_source_name");
    expect(result.items[0]).toMatchObject({ source: "custom_webhook", leadgenId: "lp-42", facebookPage: "Webhook", adName: "Landing Page", adId: null });
    expect(result.items[1]).toMatchObject({ source: "custom_webhook", leadgenId: "", facebookPage: "Webhook", adName: "-" });
  });

  it("filters the Webhook source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "custom_webhook" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "custom_webhook");
    expect(leads.eq).not.toHaveBeenCalledWith("lead_source", "custom_webhook");
  });
});

describe("99acres leads", () => {
  it("shows 99acres's lead id, '99acres' as the page and the project as the ad, with no ad id", async () => {
    const acres = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, custom_lead_ref: null, custom_source_name: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-17T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "99acres", facebook_pages: null };
    const leads = builder({ data: [
      { ...acres, id: "lead-1", lead_name: "Ravi", portal_lead_ref: "ENQ-1", portal_project_name: "Green Valley" },
      { ...acres, id: "lead-2", lead_name: "99acres Lead", portal_lead_ref: null, portal_project_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("portal_lead_ref,portal_project_name");
    expect(result.items[0]).toMatchObject({ source: "99acres", leadgenId: "ENQ-1", facebookPage: "99acres", adName: "Green Valley", adId: null });
    expect(result.items[1]).toMatchObject({ source: "99acres", leadgenId: "", facebookPage: "99acres", adName: "-" });
  });

  it("filters the 99acres source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "99acres" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "99acres");
  });
});

describe("MagicBricks leads", () => {
  it("shows the MagicBricks lead id, 'MagicBricks' as the page and the project as the ad, with no ad id", async () => {
    const magicbricks = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, custom_lead_ref: null, custom_source_name: null, portal_lead_ref: null, portal_project_name: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-18T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "magicbricks", facebook_pages: null };
    const leads = builder({ data: [
      { ...magicbricks, id: "lead-1", lead_name: "Test Buyer", magicbricks_lead_ref: "MB-ENQ-1", magicbricks_project_name: "Sample Towers" },
      { ...magicbricks, id: "lead-2", lead_name: "MagicBricks Lead", magicbricks_lead_ref: null, magicbricks_project_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("magicbricks_lead_ref,magicbricks_project_name");
    expect(result.items[0]).toMatchObject({ source: "magicbricks", leadgenId: "MB-ENQ-1", facebookPage: "MagicBricks", adName: "Sample Towers", adId: null });
    expect(result.items[1]).toMatchObject({ source: "magicbricks", leadgenId: "", facebookPage: "MagicBricks", adName: "-" });
  });

  it("filters the MagicBricks source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "magicbricks" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "magicbricks");
  });
});

describe("Housing.com leads", () => {
  it("shows the Housing.com lead id, 'Housing.com' as the page and the project as the ad, with no ad id", async () => {
    const housing = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, custom_lead_ref: null, custom_source_name: null, portal_lead_ref: null, portal_project_name: null, magicbricks_lead_ref: null, magicbricks_project_name: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-20T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "housing", facebook_pages: null };
    const leads = builder({ data: [
      { ...housing, id: "lead-1", lead_name: "Test Buyer", housing_lead_ref: "HS-ENQ-1", housing_project_name: "Sample Heights" },
      { ...housing, id: "lead-2", lead_name: "Housing.com Lead", housing_lead_ref: null, housing_project_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("housing_lead_ref,housing_project_name");
    expect(leads.select.mock.calls[0][0]).not.toContain("housing_integration_id");
    expect(result.items[0]).toMatchObject({ source: "housing", leadgenId: "HS-ENQ-1", facebookPage: "Housing.com", adName: "Sample Heights", adId: null });
    expect(result.items[1]).toMatchObject({ source: "housing", leadgenId: "", facebookPage: "Housing.com", adName: "-" });
  });

  it("filters the Housing.com source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "housing" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "housing");
  });
});

describe("Sulekha leads", () => {
  it("shows the Sulekha lead id, 'Sulekha' as the page and the service as the ad, with no ad id", async () => {
    const sulekha = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, custom_lead_ref: null, custom_source_name: null, portal_lead_ref: null, portal_project_name: null, magicbricks_lead_ref: null, magicbricks_project_name: null, housing_lead_ref: null, housing_project_name: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-24T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "sulekha", facebook_pages: null };
    const leads = builder({ data: [
      { ...sulekha, id: "lead-1", lead_name: "Test Customer", sulekha_lead_ref: "SUL-ENQ-1", sulekha_service_name: "Interior Designers" },
      { ...sulekha, id: "lead-2", lead_name: "Sulekha Lead", sulekha_lead_ref: null, sulekha_service_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("sulekha_lead_ref,sulekha_service_name");
    expect(leads.select.mock.calls[0][0]).not.toContain("sulekha_integration_id");
    expect(result.items[0]).toMatchObject({ source: "sulekha", leadgenId: "SUL-ENQ-1", facebookPage: "Sulekha", adName: "Interior Designers", adId: null });
    expect(result.items[1]).toMatchObject({ source: "sulekha", leadgenId: "", facebookPage: "Sulekha", adName: "-" });
  });

  it("filters the Sulekha source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "sulekha" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "sulekha");
  });
});

describe("NoBroker leads", () => {
  it("shows the NoBroker lead id, 'NoBroker' as the page and the project as the ad, with no ad id", async () => {
    const nobroker = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, custom_lead_ref: null, custom_source_name: null, portal_lead_ref: null, portal_project_name: null, magicbricks_lead_ref: null, magicbricks_project_name: null, housing_lead_ref: null, housing_project_name: null, nobroker_lead_ref: null, nobroker_project_name: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-26T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "nobroker", facebook_pages: null };
    const leads = builder({ data: [
      { ...nobroker, id: "lead-1", lead_name: "Test Customer", nobroker_lead_ref: "NB-ENQ-1", nobroker_project_name: "Prestige Lakeside" },
      { ...nobroker, id: "lead-2", lead_name: "NoBroker Lead", nobroker_lead_ref: null, nobroker_project_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("nobroker_lead_ref,nobroker_project_name");
    expect(leads.select.mock.calls[0][0]).not.toContain("nobroker_integration_id");
    expect(result.items[0]).toMatchObject({ source: "nobroker", leadgenId: "NB-ENQ-1", facebookPage: "NoBroker", adName: "Prestige Lakeside", adId: null });
    expect(result.items[1]).toMatchObject({ source: "nobroker", leadgenId: "", facebookPage: "NoBroker", adName: "-" });
  });

  it("filters the NoBroker source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "nobroker" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "nobroker");
  });
});

describe("OLX Home leads", () => {
  it("shows the OLX Home lead id, 'OLX Home' as the page and the project as the ad, with no ad id", async () => {
    const olxHome = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, custom_lead_ref: null, custom_source_name: null, portal_lead_ref: null, portal_project_name: null, magicbricks_lead_ref: null, magicbricks_project_name: null, housing_lead_ref: null, housing_project_name: null, nobroker_lead_ref: null, nobroker_project_name: null, olx_home_lead_ref: null, olx_home_project_name: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-27T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "olx_home", facebook_pages: null };
    const leads = builder({ data: [
      { ...olxHome, id: "lead-1", lead_name: "Test Customer", olx_home_lead_ref: "OLX-ENQ-1", olx_home_project_name: "Prestige Lakeside" },
      { ...olxHome, id: "lead-2", lead_name: "OLX Home Lead", olx_home_lead_ref: null, olx_home_project_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("olx_home_lead_ref,olx_home_project_name");
    expect(leads.select.mock.calls[0][0]).not.toContain("olx_home_integration_id");
    expect(result.items[0]).toMatchObject({ source: "olx_home", leadgenId: "OLX-ENQ-1", facebookPage: "OLX Home", adName: "Prestige Lakeside", adId: null });
    expect(result.items[1]).toMatchObject({ source: "olx_home", leadgenId: "", facebookPage: "OLX Home", adName: "-" });
  });

  it("filters the OLX Home source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "olx_home" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "olx_home");
  });
});

describe("RoofandFloor leads", () => {
  it("shows the RoofandFloor lead id, 'RoofandFloor' as the page and the project as the ad, with no ad id", async () => {
    const roofandfloor = { leadgen_id: null, google_lead_id: null, google_campaign_id: null, custom_lead_ref: null, custom_source_name: null, portal_lead_ref: null, portal_project_name: null, magicbricks_lead_ref: null, magicbricks_project_name: null, housing_lead_ref: null, housing_project_name: null, nobroker_lead_ref: null, nobroker_project_name: null, olx_home_lead_ref: null, olx_home_project_name: null, roofandfloor_lead_ref: null, roofandfloor_project_name: null, lead_phone: "9876543210", ad_id: null, ad_name: null, lead_created_time: "2026-11-27T10:00:00Z", status: "New Lead", label: "Warm", label_source: "ai", lead_source: "roofandfloor", facebook_pages: null };
    const leads = builder({ data: [
      { ...roofandfloor, id: "lead-1", lead_name: "Test Customer", roofandfloor_lead_ref: "RF123456", roofandfloor_project_name: "Green Valley Phase 2" },
      { ...roofandfloor, id: "lead-2", lead_name: "RoofandFloor Lead", roofandfloor_lead_ref: null, roofandfloor_project_name: null },
    ], error: null, count: 2 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    const result = await queryLeads(context, {}, EXPORT_PAGE);
    expect(leads.select.mock.calls[0][0]).toContain("roofandfloor_lead_ref,roofandfloor_project_name");
    expect(leads.select.mock.calls[0][0]).not.toContain("roofandfloor_integration_id");
    expect(result.items[0]).toMatchObject({ source: "roofandfloor", leadgenId: "RF123456", facebookPage: "RoofandFloor", adName: "Green Valley Phase 2", adId: null });
    expect(result.items[1]).toMatchObject({ source: "roofandfloor", leadgenId: "", facebookPage: "RoofandFloor", adName: "-" });
  });

  it("filters the RoofandFloor source by lead_platform, like any platform", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    const timezone = builder({ data: { timezone: "Asia/Kolkata" }, error: null });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? timezone : leads);
    await queryLeads(context, { source: "roofandfloor" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("lead_platform", "roofandfloor");
  });
});

describe("the company timezone of a signed-in request", () => {
  it("uses the timezone the login check already read, with no second read of the company row", async () => {
    const leads = builder({ data: [], error: null, count: 0 });
    mocks.from.mockImplementation(() => leads);
    await expect(resolveTenantTimezone({ ...context, timezone: "Asia/Kolkata" })).resolves.toBe("Asia/Kolkata");
    const result = await queryLeads({ ...context, timezone: "Asia/Kolkata" }, {});
    expect(result.timezone).toBe("Asia/Kolkata");
    expect(mocks.from).not.toHaveBeenCalledWith("tenants");
  });

  it("refuses a missing or placeholder timezone with the same 503 as the database read", async () => {
    await expect(resolveTenantTimezone({ ...context, timezone: null })).rejects.toMatchObject({ status: 503, code: "TENANT_TIMEZONE_UNAVAILABLE" });
    await expect(resolveTenantTimezone({ ...context, timezone: "UTC" })).rejects.toMatchObject({ status: 503, code: "TENANT_TIMEZONE_UNAVAILABLE" });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("reads it from the database for a context that does not carry it", async () => {
    const timezone = builder({ data: { timezone: "Asia/Dubai" }, error: null });
    mocks.from.mockImplementation(() => timezone);
    await expect(resolveTenantTimezone(context)).resolves.toBe("Asia/Dubai");
    expect(mocks.from).toHaveBeenCalledWith("tenants");
    expect(timezone.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
  });
});

describe("bulk lead delete", () => {
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];

  it("deletes the whole selection with one tenant-scoped statement", async () => {
    const leads = builder({ data: ids.map((id) => ({ id })), error: null });
    mocks.from.mockImplementation(() => leads);
    await expect(deleteLeads(context, [...ids, ids[0]])).resolves.toEqual({ deletedIds: ids });
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(leads.delete).toHaveBeenCalledTimes(1);
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.in).toHaveBeenCalledWith("id", ids);
  });

  it("reports a lead that was not this tenant's as not found, after deleting the rest", async () => {
    mocks.from.mockImplementation(() => builder({ data: [{ id: ids[0] }, { id: ids[2] }], error: null }));
    await expect(deleteLeads(context, ids)).rejects.toMatchObject({ status: 404, code: "LEAD_NOT_FOUND", details: { deletedIds: [ids[0], ids[2]] } });
  });

  it("when a referenced lead blocks the statement, deletes the others one by one and reports the first failure", async () => {
    const statement = builder({ data: null, error: { code: "23503" } });
    const single = (id: string) => builder(id === ids[1] ? { data: null, error: { code: "23503" } } : { data: { id }, error: null });
    let calls = 0;
    const perLead: ReturnType<typeof builder>[] = [];
    mocks.from.mockImplementation(() => {
      calls += 1;
      if (calls === 1) return statement;
      const next = single(ids[calls - 2]);
      perLead.push(next);
      return next;
    });
    await expect(deleteLeads(context, ids)).rejects.toMatchObject({ status: 409, code: "LEAD_DELETE_BLOCKED", details: { deletedIds: [ids[0], ids[2]] } });
    expect(perLead).toHaveLength(3);
    for (const query of perLead) expect(query.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
  });

  it("deletes nothing and says so when the statement fails for another reason", async () => {
    mocks.from.mockImplementation(() => builder({ data: null, error: { code: "57014" } }));
    await expect(deleteLeads(context, ids)).rejects.toMatchObject({ status: 500, code: "LEAD_DELETE_FAILED", details: { deletedIds: [] } });
  });
});

describe("independent reads start together", () => {
  function held(result: { data: unknown; error: unknown; count?: number }) {
    const query = builder(result);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((done) => { release = done; });
    return { query: Object.assign(query, { then: (resolve: (value: unknown) => unknown) => gate.then(() => resolve(result)) }), release: () => release() };
  }

  it("loads the filter's campaigns and members while the Pages read is still running", async () => {
    const pages = held({ data: [], error: null });
    const other = builder({ data: [], error: null });
    mocks.from.mockImplementation((table: string) => table === "facebook_pages" ? pages.query : other);
    stubFilterRpcs({ data: { campaigns: [], hasUnattributed: false }, error: null });
    const options = getLeadFilterOptions(context, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.rpc).toHaveBeenCalledWith("list_google_lead_campaigns", { p_tenant_id: "tenant-a" });
    expect(mocks.from).toHaveBeenCalledWith("tenant_memberships");
    expect(mocks.rpc).not.toHaveBeenCalledWith("list_lead_filter_ads", expect.anything());
    pages.release();
    await expect(options).resolves.toMatchObject({ pages: [], ads: [], campaigns: [] });
  });

  it("reads the open-task flags while the assignee names are still loading", async () => {
    const leads = builder({ data: [{ id: "lead-1", leadgen_id: "lg-1", lead_created_time: "2026-11-13T00:00:00Z", status: "New Lead", label: "Warm", assigned_user_id: "user-b" }], error: null, count: 1 });
    const profiles = held({ data: [{ user_id: "user-b", full_name: "Member B" }], error: null });
    const tasks = builder({ data: [], error: null });
    mocks.from.mockImplementation((table: string) => table === "profiles" ? profiles.query : table === "lead_tasks" ? tasks : leads);
    const result = queryLeads({ ...context, timezone: "Asia/Kolkata" }, {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.from).toHaveBeenCalledWith("lead_tasks");
    profiles.release();
    await expect(result).resolves.toMatchObject({ items: [{ id: "lead-1", assigneeName: "Member B", hasOpenTask: false }] });
  });
});

describe("countLeadsSavedSince (the background new-lead pop-up)", () => {
  const since = "2026-11-25T09:58:55.000Z";

  it("reads the company's leads saved after the time in one query: the count and the newest row, newest first", async () => {
    const leads = builder({ data: [{ id: "lead-9", lead_name: " Ravi Kumar ", lead_source: "meta", lead_platform: "facebook", created_at: "2026-11-25T09:59:58.123456+00:00" }], error: null, count: 3 });
    mocks.from.mockReturnValue(leads);
    // The save time goes back exactly as the database wrote it (microseconds kept).
    await expect(countLeadsSavedSince(context, since)).resolves.toEqual({ count: 3, newest: { id: "lead-9", name: "Ravi Kumar", source: "Facebook", savedAt: "2026-11-25T09:59:58.123456+00:00" } });
    expect(mocks.from).toHaveBeenCalledTimes(1);
    expect(mocks.from).toHaveBeenCalledWith("lead_data");
    expect(leads.select).toHaveBeenCalledWith("id,lead_name,lead_source,lead_platform,created_at", { count: "exact" });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.gt).toHaveBeenCalledWith("created_at", since);
    expect(leads.order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(leads.limit).toHaveBeenCalledWith(1);
  });

  it.each([
    ["a call-in lead as the telecaller's", { lead_source: "telecaller", lead_platform: "facebook" }, "Telecaller"],
    ["a Google Ads lead", { lead_source: "google", lead_platform: "google_ads" }, "Google Ads"],
    ["a Sulekha lead", { lead_source: "sulekha", lead_platform: "sulekha" }, "Sulekha"],
    ["a NoBroker lead", { lead_source: "nobroker", lead_platform: "nobroker" }, "NoBroker"],
    ["an OLX Home lead", { lead_source: "olx_home", lead_platform: "olx_home" }, "OLX Home"],
    ["a RoofandFloor lead", { lead_source: "roofandfloor", lead_platform: "roofandfloor" }, "RoofandFloor"],
    ["an unknown platform neutrally", { lead_source: "x", lead_platform: "something_new" }, "New lead"],
  ])("names %s", async (_name, row, source) => {
    mocks.from.mockReturnValue(builder({ data: [{ id: "lead-1", lead_name: "Ravi", created_at: "2026-11-25T09:59:58.1+00:00", ...row }], error: null, count: 1 }));
    await expect(countLeadsSavedSince(context, since)).resolves.toMatchObject({ newest: { source } });
  });

  it("calls a lead without a name Unnamed Lead, like the table", async () => {
    mocks.from.mockReturnValue(builder({ data: [{ id: "lead-1", lead_name: "  ", lead_source: "meta", lead_platform: "facebook", created_at: "2026-11-25T09:59:58.1+00:00" }], error: null, count: 1 }));
    await expect(countLeadsSavedSince(context, since)).resolves.toMatchObject({ newest: { name: "Unnamed Lead" } });
  });

  it("answers nothing new as a zero count with no lead", async () => {
    mocks.from.mockReturnValue(builder({ data: [], error: null, count: 0 }));
    await expect(countLeadsSavedSince(context, since)).resolves.toEqual({ count: 0, newest: null });
  });

  it("throws instead of announcing a lead whose save time is missing", async () => {
    mocks.from.mockReturnValue(builder({ data: [{ id: "lead-1", lead_name: "Ravi", lead_source: "meta", lead_platform: "facebook" }], error: null, count: 1 }));
    await expect(countLeadsSavedSince(context, since)).rejects.toMatchObject({ status: 500, code: "LEAD_QUERY_FAILED" });
  });

  it("throws on a database error instead of announcing a made-up lead", async () => {
    mocks.from.mockReturnValue(builder({ data: null, error: { message: "boom" } }));
    await expect(countLeadsSavedSince(context, since)).rejects.toMatchObject({ status: 500, code: "LEAD_QUERY_FAILED" });
  });
});

describe("updateLeadDetails", () => {
  it("saves only the need and budget, tenant-scoped", async () => {
    const leads = builder({ data: { buyer_need: "Plot", budget_from: 4_000_000, budget_to: null }, error: null });
    mocks.from.mockReturnValue(leads);
    const details = { need: "Plot", budgetFrom: 4_000_000, budgetTo: null };
    expect(await updateLeadDetails(context, "lead-1", details)).toEqual(details);
    expect(leads.update).toHaveBeenCalledWith({ buyer_need: "Plot", budget_from: 4_000_000, budget_to: null });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("id", "lead-1");
  });

  it("maps a lead outside this tenant to 404 and a database error to 500", async () => {
    mocks.from.mockReturnValueOnce(builder({ data: null, error: null }));
    await expect(updateLeadDetails(context, "lead-x", NO_DETAILS)).rejects.toMatchObject({ status: 404, code: "LEAD_NOT_FOUND" });
    mocks.from.mockReturnValueOnce(builder({ data: null, error: { code: "23514" } }));
    await expect(updateLeadDetails(context, "lead-1", NO_DETAILS)).rejects.toMatchObject({ status: 500, code: "LEAD_UPDATE_FAILED" });
  });
});

describe("the web table's order and details", () => {
  const LEAD = { id: "lead-1", leadgen_id: "1", lead_source: "facebook", status: "Working", label: "Hot", lead_created_time: "2026-12-30T00:00:00Z", sort_strength: 1, buyer_need: "Plot", budget_from: null, budget_to: "4000000" };
  function stubTable() {
    const leads = builder({ data: [LEAD], error: null, count: 7 });
    mocks.from.mockImplementation((table: string) => table === "tenants" ? builder({ data: { timezone: "Asia/Kolkata" }, error: null }) : table === "lead_data" ? leads : builder({ data: [], error: null }));
    return leads;
  }

  it("orders by strength, newest first in each", async () => {
    const leads = stubTable();
    await queryLeads(context, { sortField: "strength" });
    expect(leads.order.mock.calls).toEqual([["sort_strength", { ascending: true }], ["lead_created_time", { ascending: false }], ["id", { ascending: false }]]);
  });

  it("says where to continue, and continues after that lead instead of at a row number", async () => {
    const leads = stubTable();
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    const { next } = await queryLeads(context, { withDetails: true, sortField: "strength" });
    expect(next).toEqual({ strength: 1, date: "2026-12-30T00:00:00Z", id: "lead-1" });
    await queryLeads(context, { withDetails: true, sortField: "strength", after: next! });
    expect(leads.gte).toHaveBeenCalledWith("sort_strength", 1);
    expect(leads.or).toHaveBeenLastCalledWith('sort_strength.gt.1,and(sort_strength.eq.1,or(lead_created_time.lt."2026-12-30T00:00:00Z",and(lead_created_time.eq."2026-12-30T00:00:00Z",id.lt.lead-1)))');
    await queryLeads(context, { withDetails: true, after: next! });
    expect(leads.lte).toHaveBeenCalledWith("lead_created_time", "2026-12-30T00:00:00Z");
    expect(leads.or).toHaveBeenLastCalledWith('lead_created_time.lt."2026-12-30T00:00:00Z",and(lead_created_time.eq."2026-12-30T00:00:00Z",id.lt.lead-1)');
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
  });

  it("ends the list when nothing is left", async () => {
    stubTable();
    mocks.from.mockImplementation((table: string) => table === "tenants" ? builder({ data: { timezone: "Asia/Kolkata" }, error: null }) : builder({ data: table === "lead_data" ? [LEAD] : [], error: null, count: 1 }));
    mocks.rpc.mockResolvedValue({ data: [], error: null });
    expect((await queryLeads(context, { withDetails: true })).next).toBeNull();
    expect(await queryLeads(context, {})).not.toHaveProperty("next");
  });

  it("adds need, budget and flags for this tenant's rows only when asked", async () => {
    stubTable();
    mocks.rpc.mockResolvedValue({ data: [{ lead_id: "lead-1", same_phone: 2, needs_attention: true }], error: null });
    const { items, total } = await queryLeads(context, { withDetails: true });
    expect(mocks.rpc).toHaveBeenCalledWith("get_lead_list_flags", { p_tenant_id: "tenant-a", p_lead_ids: ["lead-1"] });
    expect(items[0]).toMatchObject({ details: { need: "Plot", budgetFrom: null, budgetTo: 4_000_000 }, samePhone: 2, needsAttention: true });
    expect(total).toBe(7);
    mocks.rpc.mockClear();
    const [plain] = (await queryLeads(context, {})).items;
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(plain).not.toHaveProperty("details");
  });

  it.each([["an error", async () => ({ data: null, error: { code: "57014" } })], ["a crash", async () => { throw new Error("down"); }]])("still loads the table when the flags end in %s", async (_name, reply) => {
    stubTable();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.rpc.mockImplementation(reply);
    const { items } = await queryLeads(context, { withDetails: true });
    expect(items).toHaveLength(1);
    expect(items[0].samePhone).toBeUndefined();
  });

  it("with strongest first, counts every new lead that matches, wherever it lands", async () => {
    const leads = stubTable();
    expect(await countNewLeadsOnFirstPage(context, { sortField: "strength", label: "Warm" }, "2026-12-30T00:00:00Z", 50)).toBe(7);
    expect(leads.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
    expect(leads.eq).toHaveBeenCalledWith("tenant_id", "tenant-a");
    expect(leads.eq).toHaveBeenCalledWith("label", "Warm");
    expect(leads.gt).toHaveBeenCalledWith("created_at", "2026-12-30T00:00:00Z");
    expect(leads.range).not.toHaveBeenCalled();
  });

  it("the database puts the same statuses last as the app calls final", () => {
    const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "20261231150000_leads_list.sql"), "utf8");
    const lists = [...sql.matchAll(/status (?:not )?in \(([^)]*)\)/g)].map((match) => [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]).sort());
    expect(lists).toEqual([[...FINAL_LEAD_STATUSES].sort(), [...FINAL_LEAD_STATUSES].sort()]);
    // The rule was written again when Unlabelled came.
    const latest = /set expression as \(\s*case\s*when status in \(([^)]*)\) then 5/.exec(unlabelledSql())![1];
    expect([...latest.matchAll(/'([^']+)'/g)].map((item) => item[1]).sort()).toEqual([...FINAL_LEAD_STATUSES].sort());
  });

  it("the database accepts and counts exactly the labels the app shows, and a new lead starts Unlabelled", () => {
    const sql = unlabelledSql();
    const labels = (text: string) => [...text.matchAll(/'([^']+)'/g)].map((item) => item[1]).sort();
    const shown = [...SHOWN_LEAD_LABELS].sort();
    expect(labels(/check \(label in \(([^)]*)\)/.exec(sql)![1])).toEqual(shown);
    expect(labels(/check \(final_label in \(([^)]*)\)/.exec(sql)![1])).toEqual(shown);
    expect(labels(/from \(values ([^;]*?)\) as v\(label, ord\)/.exec(sql)![1])).toEqual(shown);
    expect(sql).toContain("alter column label set default 'Unlabelled'");
    expect(sql).toContain("alter column final_label set default 'Unlabelled'");
    expect(LEAD_LABELS).not.toContain("Unlabelled");
  });
});
