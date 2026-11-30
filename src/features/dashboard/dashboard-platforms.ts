import type { LeadSource } from "@/features/leads/lead-options";

/**
 * The lead platforms the dashboard can show, one at a time, picked with the "Leads" dropdown in the header.
 * A company sees only the platforms it uses (useLeadSources: Telecaller always, Facebook, Google Ads, Webhook and
 * 99acres once set up), in this order, and the dashboard opens on the first of them.
 *
 * This is the only place that knows how platforms differ. Totals, status, label and timeline are common to
 * every platform; `group` and `items` name the platform's own breakdowns (get_dashboard_platform_stats_v2 returns
 * them as byGroup / topItems), or are null when the platform has none. `filters` says which Leads-page filters
 * make sense for it (Page and Ad are Facebook-only, Campaign is Google Ads-only; on the Google Ads view Page and Ad
 * show greyed out, as on the Leads page). `connection` is the integration whose health the page warns
 * about.
 *
 * Adding a platform: give it a lead_source (lead_data_lead_source_check + LEAD_SOURCES), add an entry here, and
 * add its branch to group_rows / item_rows in get_dashboard_platform_stats_v2. Nothing else in the dashboard changes.
 */
export interface DashboardPlatform {
  id: LeadSource;
  label: string;
  group: { title: string; subtitle: string; ariaLabel: string } | null;
  /** `idSuffix`: show the id's last 4 digits after the name, as the Ad filter does (Facebook ads). */
  items: { title: string; subtitle: string; ariaLabel: string; idSuffix: boolean } | null;
  filters: { page: boolean; ad: boolean; campaign: boolean };
  connection: "meta" | "google" | "webhook" | null;
  emptyState: { title: string; description: string };
}

export const DASHBOARD_PLATFORMS = [
  {
    id: "facebook",
    label: "Facebook",
    group: { title: "Leads by Page", subtitle: "Share of leads in view", ariaLabel: "Leads by Facebook Page" },
    items: { title: "Top ads", subtitle: "Highest-volume ads", ariaLabel: "Leads by ad", idSuffix: true },
    filters: { page: true, ad: true, campaign: false },
    connection: "meta",
    emptyState: { title: "No Facebook leads match these filters", description: "Charts appear as soon as leads match. New leads show up here instantly." },
  },
  {
    id: "google_ads",
    label: "Google Ads",
    group: { title: "Leads by campaign", subtitle: "Share of leads in view", ariaLabel: "Leads by Google Ads campaign" },
    items: { title: "Top ad groups", subtitle: "Highest-volume ad groups", ariaLabel: "Leads by Google Ads ad group", idSuffix: false },
    filters: { page: false, ad: false, campaign: true },
    connection: "google",
    emptyState: { title: "No Google Ads leads match these filters", description: "Leads from your Google Ads lead forms show up here instantly once Google Ads is connected." },
  },
  {
    // Leads the company's own tools send to its webhook URL. No groups or items: totals, status, label and timeline,
    // like Telecaller, so get_dashboard_platform_stats_v2 needs no change.
    id: "custom_webhook",
    label: "Webhook",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: "webhook",
    emptyState: { title: "No webhook leads match these filters", description: "Leads your tools send to your webhook URL show up here instantly." },
  },
  {
    // Enquiries 99acres pushes to the company's portal URL. Totals, status, label and timeline, like Webhook, so
    // get_dashboard_platform_stats_v2 needs no change. An enquiry whose phone was already in the CRM is a note on that
    // lead, not a 99acres lead, so it is not counted here.
    id: "99acres",
    label: "99acres",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No 99acres leads match these filters", description: "Enquiries 99acres sends to your 99acres webhook URL show up here instantly." },
  },
  {
    // Enquiries MagicBricks pushes to the company's MagicBricks URL. Totals, status, label and timeline, so
    // get_dashboard_platform_stats_v2 needs no change. An enquiry whose phone was already in the CRM is a note on that
    // lead, not a MagicBricks lead, so it is not counted here.
    id: "magicbricks",
    label: "MagicBricks",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No MagicBricks leads match these filters", description: "Enquiries MagicBricks sends to your MagicBricks webhook URL show up here instantly." },
  },
  {
    // Enquiries Housing.com pushes to the company's Housing.com URL. Totals, status, label and timeline, so
    // get_dashboard_platform_stats_v2 needs no change. An enquiry whose phone was already in the CRM is a note on that
    // lead, not a Housing.com lead, so it is not counted here.
    id: "housing",
    label: "Housing.com",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No Housing.com leads match these filters", description: "Enquiries Housing.com sends to your Housing.com webhook URL show up here instantly." },
  },
  {
    // Enquiries Sulekha pushes to the company's Sulekha URL. Totals, status, label and timeline, so
    // get_dashboard_platform_stats_v2 needs no change. An enquiry whose phone was already in the CRM is a note on that
    // lead, not a Sulekha lead, so it is not counted here.
    id: "sulekha",
    label: "Sulekha",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No Sulekha leads match these filters", description: "Enquiries Sulekha sends to your Sulekha webhook URL show up here instantly." },
  },
  {
    // Enquiries NoBroker pushes to the company's NoBroker URL. Totals, status, label and timeline, so
    // get_dashboard_platform_stats_v2 needs no change. An enquiry whose phone was already in the CRM is a note on that
    // lead, not a NoBroker lead, so it is not counted here.
    id: "nobroker",
    label: "NoBroker",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No NoBroker leads match these filters", description: "Enquiries NoBroker sends to your NoBroker webhook URL show up here instantly." },
  },
  {
    // Enquiries OLX Home pushes to the company's OLX Home URL. Totals, status, label and timeline, so
    // get_dashboard_platform_stats_v2 needs no change. An enquiry whose phone was already in the CRM is a note on that
    // lead, not an OLX Home lead, so it is not counted here.
    id: "olx_home",
    label: "OLX Home",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No OLX Home leads match these filters", description: "Enquiries OLX Home sends to your OLX Home webhook URL show up here instantly." },
  },
  {
    // Enquiries RoofandFloor pushes to the company's RoofandFloor URL. Totals, status, label and timeline, so
    // get_dashboard_platform_stats_v2 needs no change. An enquiry whose phone was already in the CRM is a note on that
    // lead, not a RoofandFloor lead, so it is not counted here.
    id: "roofandfloor",
    label: "RoofandFloor",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No RoofandFloor leads match these filters", description: "Enquiries RoofandFloor sends to your RoofandFloor webhook URL show up here instantly." },
  },
  {
    id: "telecaller",
    label: "Telecaller",
    group: null,
    items: null,
    filters: { page: false, ad: false, campaign: false },
    connection: null,
    emptyState: { title: "No call-in leads match these filters", description: "Leads your team adds with the + button on the Leads page show up here instantly." },
  },
] as const satisfies readonly DashboardPlatform[];

export type DashboardPlatformId = (typeof DASHBOARD_PLATFORMS)[number]["id"];

export const DASHBOARD_PLATFORM_IDS = DASHBOARD_PLATFORMS.map((platform) => platform.id) as [DashboardPlatformId, ...DashboardPlatformId[]];

export const DEFAULT_DASHBOARD_PLATFORM: DashboardPlatformId = "facebook";

export function getDashboardPlatform(id: DashboardPlatformId): DashboardPlatform {
  return DASHBOARD_PLATFORMS.find((platform) => platform.id === id) ?? DASHBOARD_PLATFORMS[0];
}

/** Reads a `?platform=` value. Anything missing or unknown is undefined: the view then opens on the company's first platform. */
export function parseDashboardPlatform(value: unknown): DashboardPlatformId | undefined {
  return DASHBOARD_PLATFORMS.some((platform) => platform.id === value) ? value as DashboardPlatformId : undefined;
}

/** The requested platform if this company uses it, otherwise the first one it uses. `available` is never empty (Telecaller). */
export function resolveDashboardPlatform(requested: DashboardPlatformId | undefined, available: readonly DashboardPlatform[]): DashboardPlatformId {
  return available.some((platform) => platform.id === requested) ? requested as DashboardPlatformId : available[0].id;
}
