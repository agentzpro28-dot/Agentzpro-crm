import "server-only";

import type { LeadAiScore } from "@/features/leads/ai-score";
import { AppError } from "@/lib/server/app-error";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import type { TenantRequestContext } from "@/lib/server/tenant-context";
import type { LeadDetails } from "@/features/leads/lead-details";
import { GOOGLE_CAMPAIGN_ID_PATTERN, LEAD_SOURCE_LABELS, LEAD_SOURCES, type LeadLabel, type LeadSource, type LeadStatus, type ShownLeadLabel } from "@/features/leads/lead-options";
import { describeNewLead } from "@/features/leads/new-lead-alert-text";
import { listAssignableMembers, loadProfileNames, type AssignableMember } from "@/lib/server/lead-assignment-service";
import { EMAIL_FIELD_KEYS, NAME_FIELD_KEYS, PHONE_FIELD_KEYS } from "@/lib/server/lead-redaction";

export type LeadSortField = "leadName" | "leadDate" | "strength";
export type QuickFilter = "all" | "today" | "month";
export interface LeadSearchRequest {
  search?: string;
  /** Only this lead (used to open one lead from a task alert). */
  leadId?: string;
  quickFilter?: QuickFilter;
  dateFrom?: string;
  dateTo?: string;
  pageRecordId?: string;
  adId?: string | "unattributed";
  /** A Google Ads campaign id (digits only, checked by the routes) or "unattributed". */
  campaignId?: string | "unattributed";
  status?: LeadStatus;
  label?: ShownLeadLabel;
  /** "me" (the signed-in member), "unassigned", or a member's user id. */
  assignee?: string;
  source?: LeadSource;
  page?: number;
  pageSize?: number;
  sortField?: LeadSortField;
  sortDirection?: "asc" | "desc";
  /** Also return need, budget, the duplicate count and needsAttention. Only the web table asks; the mobile app does not. */
  withDetails?: boolean;
  /** Only the leads after this one, in the same order (see LeadPosition). */
  after?: LeadPosition;
}
/**
 * Where a lead stands in the table's order. "Show more" continues after the last loaded lead instead of at a row number:
 * a label or status change moves leads up and down, and a row number would then silently skip one.
 */
export interface LeadPosition { strength: number; date: string; id: string }
export type LeadLabelSource = "default" | "ai" | "telecaller";
export interface LeadRow {
  id: string; leadgenId: string; leadName: string | null; email: string | null; phone: string | null;
  adId: string | null; facebookPage: string; adName: string; leadDate: string; source: LeadSource;
  status: LeadStatus; label: ShownLeadLabel; labelSource: LeadLabelSource;
  /** An optional second status shown after the main one ("Site visit done, Disqualified"). Never on the timeline. */
  secondStatus: LeadStatus | null;
  /** Who owns the lead; null = Unassigned. The name is resolved from the member's profile. */
  assignedUserId: string | null; assigneeName: string | null;
  /** Whether the lead has an open follow-up task. Only set for the paginated table, never for export. */
  hasOpenTask?: boolean;
  /** Title of that open task, shown read-only under the client name. */
  openTaskTitle?: string | null;
  /** Only with withDetails: what the buyer wants and can spend. */
  details?: LeadDetails;
  /** Only with withDetails: how many of the company's leads have this phone number, this one included (0 = no usable number). */
  samePhone?: number;
  /** Only with withDetails: the next step is late, or nothing happened for more than 4 days. */
  needsAttention?: boolean;
}
export interface PaginatedLeadRows { /** Only with withDetails: where to continue, null at the end. With `after`, total counts the leads after it. */ next?: LeadPosition | null; items: LeadRow[]; total: number; page: number; pageSize: number; totalPages: number; timezone: string; }

/** The query builder calls the shared lead filters and order use; each returns the same builder. */
interface LeadFilterBuilder<Q> {
  eq(column: string, value: unknown): Q;
  is(column: string, value: null): Q;
  or(filters: string): Q;
  gte(column: string, value: string): Q;
  lt(column: string, value: string): Q;
  order(column: string, options: { ascending: boolean; nullsFirst?: boolean }): Q;
}

/**
 * One read of the CSV download: rows [offset, offset + limit) of the table's filters and order, of the leads saved at
 * or before savedBefore (the company's newest lead when the download began, see getLeadsCursor), so a lead arriving
 * mid-download cannot shift the pages. The download reads page after page until one comes back empty: a single read
 * would silently stop at the API's "Max rows" cap.
 */
export interface LeadExportPage { offset: number; limit: number; savedBefore: string }

export async function queryLeads(context: TenantRequestContext, request: LeadSearchRequest, exportPage?: LeadExportPage): Promise<PaginatedLeadRows> {
  const exportAll = exportPage !== undefined;
  const timezone = await resolveTenantTimezone(context);
  const page = Math.max(1, request.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, request.pageSize ?? 25));
  // The table needs the total for its pages; a download page does not, so it skips the exact count.
  let query = getSupabaseAdminClient().from("lead_data")
    .select("id,leadgen_id,google_lead_id,google_campaign_id,custom_lead_ref,custom_source_name,portal_lead_ref,portal_project_name,magicbricks_lead_ref,magicbricks_project_name,housing_lead_ref,housing_project_name,sulekha_lead_ref,sulekha_service_name,nobroker_lead_ref,nobroker_project_name,olx_home_lead_ref,olx_home_project_name,roofandfloor_lead_ref,roofandfloor_project_name,lead_name,lead_email,lead_phone,ad_id,ad_name,lead_created_time,status,second_status,label,label_source,lead_source,came_from_platform,came_from_ref_name,assigned_user_id,buyer_need,budget_from,budget_to,sort_strength,facebook_pages!lead_data_facebook_page_record_id_fkey(facebook_page_name)", exportAll ? undefined : { count: "exact" })
    .eq("tenant_id", context.tenantId);
  if (exportPage) query = query.lte("created_at", exportPage.savedBefore);
  if (request.leadId) query = query.eq("id", request.leadId);
  if (request.after) {
    // Date and id are checked by the route. The first filter only narrows the read to the right part of the index.
    const { strength, date, id } = request.after;
    const later = `lead_created_time.lt."${date}",and(lead_created_time.eq."${date}",id.lt.${id})`;
    query = request.sortField === "strength"
      ? query.gte("sort_strength", strength).or(`sort_strength.gt.${strength},and(sort_strength.eq.${strength},or(${later}))`)
      : query.lte("lead_created_time", date).or(later);
  }
  query = applyLeadOrder(applyLeadFilters(query, context, request, timezone), request);
  query = exportPage
    ? query.range(exportPage.offset, exportPage.offset + exportPage.limit - 1)
    : query.range((page - 1) * pageSize, page * pageSize - 1);
  const { data, error, count } = await query;
  if (error) throw new AppError("Leads could not be loaded.", { status: 500, code: "LEAD_QUERY_FAILED" });
  const withDetails = request.withDetails === true && !exportAll;
  const items = (data ?? []).map((lead): LeadRow => ({ ...toLeadRow(lead as Record<string, unknown>), ...(withDetails ? { details: toLeadDetails(lead) } : {}) }));
  // Independent reads about the same rows (they fill different fields): load them together. allSettled, so when both
  // fail the names error is still the one reported, as when they ran one after the other.
  const [names, taskFlags] = await Promise.allSettled([attachAssigneeNames(items), exportAll ? Promise.resolve() : attachOpenTaskFlags(context, items), withDetails ? attachListFlags(context, items) : Promise.resolve()]);
  if (names.status === "rejected") throw names.reason;
  if (taskFlags.status === "rejected") throw taskFlags.reason;
  const total = exportAll ? items.length : count ?? 0;
  const last = data?.at(-1) as { sort_strength: number; lead_created_time: string; id: string } | undefined;
  const next = last && total > items.length ? { strength: last.sort_strength, date: last.lead_created_time, id: last.id } : null;
  return { ...(withDetails ? { next } : {}), items, total, page: exportAll ? 1 : page, pageSize: exportAll ? items.length : pageSize, totalPages: exportAll ? 1 : Math.max(1, Math.ceil(total / pageSize)), timezone };
}

/**
 * When the company's newest lead was saved (lead_data.created_at), exactly as the database wrote it. The /leads table
 * reads it just before its list, and the "new leads" bar counts leads saved after it. It stays the raw string: a JS
 * Date keeps only milliseconds, and the newest lead would then always look newer than the cursor. Null while the
 * company has no leads.
 */
export async function getLeadsCursor(tenantId: string): Promise<string | null> {
  const { data, error } = await getSupabaseAdminClient().from("lead_data")
    .select("created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new AppError("Leads could not be loaded.", { status: 500, code: "LEAD_QUERY_FAILED" });
  const createdAt = (data as { created_at?: unknown } | null)?.created_at;
  return typeof createdAt === "string" ? createdAt : null;
}

/**
 * How many of the rows the table would show right now (its first page, same filters and order) were saved after
 * `since`, the cursor of the table's last load. That is exactly what the bar's Show button would reveal, so it never
 * announces a lead that lands below the visible page. Postgres compares the timestamps itself (microseconds kept).
 * Only a count leaves the server: no names, phones or other lead data. `since: null` = the company had no leads at the
 * last load, so every row counts.
 */
export async function countNewLeadsOnFirstPage(context: TenantRequestContext, request: LeadSearchRequest, since: string | null, pageSize: number): Promise<number> {
  const timezone = await resolveTenantTimezone(context);
  // Strongest first: a new lead can land anywhere in the table, so every matching one counts. Show then switches the
  // table to newest first, where they are on top.
  if (request.sortField === "strength") {
    let matching = getSupabaseAdminClient().from("lead_data").select("id", { count: "exact", head: true }).eq("tenant_id", context.tenantId);
    if (since !== null) matching = matching.gt("created_at", since);
    const { error, count } = await applyLeadFilters(matching, context, request, timezone);
    if (error) throw new AppError("New leads could not be checked.", { status: 500, code: "LEAD_QUERY_FAILED" });
    return count ?? 0;
  }
  const size = Math.min(100, Math.max(1, pageSize));
  let page = getSupabaseAdminClient().from("lead_data").select("id").eq("tenant_id", context.tenantId);
  page = applyLeadOrder(applyLeadFilters(page, context, request, timezone), request);
  const { data, error } = await page.range(0, size - 1);
  if (error) throw new AppError("New leads could not be checked.", { status: 500, code: "LEAD_QUERY_FAILED" });
  const ids = (data ?? []).map((row) => String((row as { id: unknown }).id));
  if (ids.length === 0 || since === null) return ids.length;
  const { error: countError, count } = await getSupabaseAdminClient().from("lead_data")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", context.tenantId)
    .in("id", ids)
    .gt("created_at", since);
  if (countError) throw new AppError("New leads could not be checked.", { status: 500, code: "LEAD_QUERY_FAILED" });
  return count ?? 0;
}

/** The newest lead saved in a window, for the background "New lead" pop-up. */
/** `savedAt` is the newest lead's created_at exactly as the database wrote it (microseconds kept). */
export interface LeadArrivals { count: number; newest: { id: string; name: string; source: string; savedAt: string } | null }

/**
 * How many of the company's leads were saved after `since`, and the newest of them, for the pop-up a CRM tab shows
 * while it is in the background. One query on lead_data_tenant_saved_at_idx (tenant_id, created_at desc): the count
 * and the newest row come back together. Every member of a company sees every lead of it on /leads, so this shows a
 * member nothing they could not already open. `since` is an ISO time the route computed; Postgres compares it.
 */
export async function countLeadsSavedSince(context: TenantRequestContext, since: string): Promise<LeadArrivals> {
  const { data, error, count } = await getSupabaseAdminClient().from("lead_data")
    .select("id,lead_name,lead_source,lead_platform,created_at", { count: "exact" })
    .eq("tenant_id", context.tenantId)
    .gt("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new AppError("New leads could not be checked.", { status: 500, code: "LEAD_QUERY_FAILED" });
  const row = (data?.[0] ?? null) as { id: unknown; lead_name: unknown; lead_source: unknown; lead_platform: unknown; created_at: unknown } | null;
  const total = count ?? (row ? 1 : 0);
  if (!row) return { count: total, newest: null };
  const { name, source } = describeNewLead(row);
  // The pop-up announces only a lead saved after the last one it announced, so it needs the exact save time.
  if (typeof row.created_at !== "string") throw new AppError("New leads could not be checked.", { status: 500, code: "LEAD_QUERY_FAILED" });
  return { count: total, newest: { id: String(row.id), name, source, savedAt: row.created_at } };
}

/**
 * The table's filters, shared by the table and CSV download (queryLeads) and the new-leads count
 * (countNewLeadsOnFirstPage), so the count can never include a lead the table would not show. The caller has already
 * scoped the query to the tenant.
 */
function applyLeadFilters<Q extends LeadFilterBuilder<Q>>(query: Q, context: TenantRequestContext, request: LeadSearchRequest, timezone: string): Q {
  // Telecaller = every lead added with the "+" button. A platform = every lead that belongs to it (lead_platform),
  // including call-in leads whose "Came from" is that platform.
  if (request.source === "telecaller") query = query.eq("lead_source", "telecaller");
  else if (request.source) query = query.eq("lead_platform", request.source);
  if (request.pageRecordId) query = query.eq("facebook_page_record_id", request.pageRecordId);
  // The Ad filter lists Facebook ads. lead_ad_ref is the Meta ad of a Facebook lead, or the ad a call-in lead picked;
  // scoped to Facebook so a Google campaign id can never match. "Unattributed" = a Facebook lead with no known ad.
  if (request.adId === "unattributed") query = query.is("lead_ad_ref", null).eq("lead_platform", "facebook");
  else if (request.adId) query = query.eq("lead_ad_ref", request.adId).eq("lead_platform", "facebook");
  // The Campaign filter lists Google Ads campaigns: google_campaign_id of a lead Google sent, lead_ad_ref of a call-in
  // lead credited to a Google campaign (the dashboard's "Leads by campaign" rule, get_dashboard_platform_stats_v2).
  // Scoped to Google Ads so a Facebook ad id can never match. "Unattributed" = a Google Ads lead with neither.
  if (request.campaignId === "unattributed") query = query.eq("lead_platform", "google_ads").is("google_campaign_id", null).is("lead_ad_ref", null);
  else if (request.campaignId) query = query.eq("lead_platform", "google_ads").or(`google_campaign_id.eq.${request.campaignId},lead_ad_ref.eq.${request.campaignId}`);
  // A lead matches the Status filter by its main status or its second status. The value is one of LEAD_STATUSES (the
  // routes check it), quoted so its spaces and apostrophe stay one value inside the or() filter.
  if (request.status) query = query.or(`status.eq."${request.status}",second_status.eq."${request.status}"`);
  if (request.label) query = query.eq("label", request.label);
  if (request.assignee === "unassigned") query = query.is("assigned_user_id", null);
  else if (request.assignee === "me") query = query.eq("assigned_user_id", context.userId);
  else if (request.assignee) query = query.eq("assigned_user_id", request.assignee);
  if (request.search?.trim()) {
    const raw = request.search.trim().replace(/[,%()]/g, " ");
    const digits = normalizeIndianPhone(raw);
    const predicates = [`lead_name.ilike.%${raw}%`, `lead_email.ilike.%${raw}%`, `lead_phone.ilike.%${raw}%`];
    if (digits) predicates.push(`lead_phone_normalized.eq.${digits}`);
    query = query.or(predicates.join(","));
  }
  const range = resolveDateRange(request, timezone);
  if (range) query = query.gte("lead_created_time", range.from).lt("lead_created_time", range.to);
  return query;
}

/** The table's order (newest lead date first by default, id breaking ties), shared like the filters above. */
function applyLeadOrder<Q extends LeadFilterBuilder<Q>>(query: Q, request: LeadSearchRequest): Q {
  const sortField = request.sortField ?? "leadDate";
  // Hot, Warm and Unlabelled, Cold, Not Interested, then won and lost; newest first in each (lead_data_tenant_strength_idx).
  if (sortField === "strength") return query.order("sort_strength", { ascending: true }).order("lead_created_time", { ascending: false }).order("id", { ascending: false });
  const ascending = (request.sortDirection ?? "desc") === "asc";
  return query.order(sortField === "leadName" ? "lead_name" : "lead_created_time", { ascending, nullsFirst: false }).order("id", { ascending });
}

/** Fills assigneeName from the profiles of the (tenant-scoped) assignees of these rows. One query per page. */
async function attachAssigneeNames(items: LeadRow[]): Promise<void> {
  const names = await loadProfileNames(items.flatMap((item) => (item.assignedUserId ? [item.assignedUserId] : [])));
  for (const item of items) item.assigneeName = item.assignedUserId ? names.get(item.assignedUserId) ?? "Team member" : null;
}

/**
 * Marks which leads on this page have an open follow-up task (at most one per lead, enforced by
 * lead_tasks_one_open_per_lead_idx), for the table's "no open task" marker. One indexed query per page.
 */
async function attachOpenTaskFlags(context: TenantRequestContext, items: LeadRow[]): Promise<void> {
  if (items.length === 0) return;
  const { data, error } = await getSupabaseAdminClient().from("lead_tasks")
    .select("lead_id,title")
    .eq("tenant_id", context.tenantId)
    .eq("status", "open")
    .in("lead_id", items.map((item) => item.id));
  if (error) throw new AppError("Leads could not be loaded.", { status: 500, code: "LEAD_QUERY_FAILED" });
  const titles = new Map((data ?? []).map((row) => [String(row.lead_id), asNullableString(row.title)]));
  for (const item of items) { item.hasOpenTask = titles.has(item.id); item.openTaskTitle = titles.get(item.id) ?? null; }
}

/**
 * Fills samePhone and needsAttention for the rows on screen (get_lead_list_flags, tenant-scoped). They only add a tag and
 * a colour, so a failure is logged and the table loads without them.
 */
async function attachListFlags(context: TenantRequestContext, items: LeadRow[]): Promise<void> {
  if (items.length === 0) return;
  try {
    const { data, error } = await getSupabaseAdminClient().rpc("get_lead_list_flags", { p_tenant_id: context.tenantId, p_lead_ids: items.map((item) => item.id) });
    if (error) throw error;
    const flags = new Map((data as { lead_id: string; same_phone: number; needs_attention: boolean }[] ?? []).map((row) => [row.lead_id, row]));
    for (const item of items) { const row = flags.get(item.id); if (row) { item.samePhone = row.same_phone; item.needsAttention = row.needs_attention; } }
  } catch (cause) {
    console.error(JSON.stringify({ operation: "lead_list_flags", code: "LEAD_FLAGS_FAILED", dbCode: (cause as { code?: string } | null)?.code ?? null }));
  }
}

function toLeadRow(lead: Record<string, unknown>): LeadRow {
  const page = lead.facebook_pages as { facebook_page_name?: string } | null;
  const adId = typeof lead.ad_id === "string" ? lead.ad_id : null;
  const adName = asNullableString(lead.ad_name);
  const row: LeadRow = { id: String(lead.id), leadgenId: String(lead.leadgen_id), leadName: asNullableString(lead.lead_name), email: asNullableString(lead.lead_email), phone: asNullableString(lead.lead_phone), adId, facebookPage: page?.facebook_page_name ?? "Unknown Page", adName: adName ?? (adId ? `Ad ${adId} - name pending` : "Unattributed"), leadDate: String(lead.lead_created_time), source: "facebook", status: lead.status as LeadStatus, secondStatus: (lead.second_status as LeadStatus | null) ?? null, label: lead.label as LeadLabel, labelSource: (lead.label_source as LeadLabelSource) ?? "default", assignedUserId: typeof lead.assigned_user_id === "string" ? lead.assigned_user_id : null, assigneeName: null };
  // A call-in lead has no lead id, page or ad of its own; Page / Ad Name show the platform and ad its "Came from" names.
  if (lead.lead_source === "telecaller") {
    const cameFrom = LEAD_SOURCES.find((source) => source !== "telecaller" && source === lead.came_from_platform);
    return { ...row, source: "telecaller", leadgenId: "", facebookPage: cameFrom ? LEAD_SOURCE_LABELS[cameFrom] : "-", adName: asNullableString(lead.came_from_ref_name) ?? "-" };
  }
  // A Google Ads lead: Google's lead id, and the campaign name once the name worker has looked it up.
  if (lead.lead_source === "google_ads") {
    const campaignId = asNullableString(lead.google_campaign_id);
    return { ...row, source: "google_ads", leadgenId: asNullableString(lead.google_lead_id) ?? "", facebookPage: "Google Ads", adName: adName ?? (campaignId ? `Google Ads · Campaign ${campaignId}` : "Unattributed") };
  }
  // A lead the company's own tool sent to its webhook: the tool's lead_id, and the "source" it named (e.g. "Landing Page").
  if (lead.lead_source === "custom_webhook") {
    return { ...row, source: "custom_webhook", leadgenId: asNullableString(lead.custom_lead_ref) ?? "", facebookPage: "Webhook", adName: asNullableString(lead.custom_source_name) ?? "-" };
  }
  // A lead a real-estate portal pushed: the portal's own lead id, and the project or listing the enquiry was about.
  if (lead.lead_source === "99acres") {
    return { ...row, source: "99acres", leadgenId: asNullableString(lead.portal_lead_ref) ?? "", facebookPage: LEAD_SOURCE_LABELS["99acres"], adName: asNullableString(lead.portal_project_name) ?? "-" };
  }
  // A lead MagicBricks pushed: MagicBricks's own enquiry id, and the project or property the enquiry was about.
  if (lead.lead_source === "magicbricks") {
    return { ...row, source: "magicbricks", leadgenId: asNullableString(lead.magicbricks_lead_ref) ?? "", facebookPage: LEAD_SOURCE_LABELS.magicbricks, adName: asNullableString(lead.magicbricks_project_name) ?? "-" };
  }
  // A lead Housing.com pushed: Housing.com's own enquiry id, and the project or property the enquiry was about. Only these
  // 2 of its 3 lead_data columns are shown; housing_integration_id is just the link to the integration.
  if (lead.lead_source === "housing") {
    return { ...row, source: "housing", leadgenId: asNullableString(lead.housing_lead_ref) ?? "", facebookPage: LEAD_SOURCE_LABELS.housing, adName: asNullableString(lead.housing_project_name) ?? "-" };
  }
  // A lead Sulekha pushed: Sulekha's own enquiry id, and the service the customer asked for. Only these 2 of its 3
  // lead_data columns are shown; sulekha_integration_id is just the link to the integration.
  if (lead.lead_source === "sulekha") {
    return { ...row, source: "sulekha", leadgenId: asNullableString(lead.sulekha_lead_ref) ?? "", facebookPage: LEAD_SOURCE_LABELS.sulekha, adName: asNullableString(lead.sulekha_service_name) ?? "-" };
  }
  // A lead NoBroker pushed: NoBroker's own enquiry id, and the project or property the enquiry was about (when sent).
  // Only these 2 of its 3 lead_data columns are shown; nobroker_integration_id is just the link to the integration.
  if (lead.lead_source === "nobroker") {
    return { ...row, source: "nobroker", leadgenId: asNullableString(lead.nobroker_lead_ref) ?? "", facebookPage: LEAD_SOURCE_LABELS.nobroker, adName: asNullableString(lead.nobroker_project_name) ?? "-" };
  }
  // A lead OLX Home pushed: OLX Home's own enquiry id, and the project or property the enquiry was about (when sent).
  // Only these 2 of its 3 lead_data columns are shown; olx_home_integration_id is just the link to the integration.
  if (lead.lead_source === "olx_home") {
    return { ...row, source: "olx_home", leadgenId: asNullableString(lead.olx_home_lead_ref) ?? "", facebookPage: LEAD_SOURCE_LABELS.olx_home, adName: asNullableString(lead.olx_home_project_name) ?? "-" };
  }
  // A lead RoofandFloor pushed: RoofandFloor's own enquiry id, and the project the enquiry was about (when sent).
  // Only these 2 of its 3 lead_data columns are shown; roofandfloor_integration_id is just the link to the integration.
  if (lead.lead_source === "roofandfloor") {
    return { ...row, source: "roofandfloor", leadgenId: asNullableString(lead.roofandfloor_lead_ref) ?? "", facebookPage: LEAD_SOURCE_LABELS.roofandfloor, adName: asNullableString(lead.roofandfloor_project_name) ?? "-" };
  }
  return row;
}

export type LeadFilterOptions = {
  pages: Array<{ id: string; name: string }>;
  ads: Array<{ id: string; name: string | null }>;
  defaultAdId: string | null;
  /** The Google Ads campaigns this company's Google Ads leads belong to (the Campaign filter's choices). */
  campaigns: Array<{ id: string; name: string }>;
  /** Whether any Google Ads lead has no campaign (the Campaign filter then offers "Unattributed"). */
  hasUnattributedCampaign: boolean;
  /** The campaign lookup failed: the Campaign filter says so, every other filter still loads. */
  campaignsUnavailable: boolean;
  /** Active members a lead can be assigned to (also the Assignee filter's choices). */
  assignees: AssignableMember[];
  /** Whether the caller may change a lead's assignee; only the owner can. */
  isOwner: boolean;
};

export async function getLeadFilterOptions(context: TenantRequestContext, isOwner: boolean, pageRecordId?: string): Promise<LeadFilterOptions> {
  const db = getSupabaseAdminClient();
  // Pages then ads (the ads read is narrowed to a Page only once that Page is known to be active), while the campaigns
  // and the members load at the same time. allSettled keeps the errors in the order they had when each waited for the
  // one before: Pages, ads, campaigns, then members.
  const pagesThenAds = (async () => {
    const { data: pages, error: pagesError } = await db.from("facebook_pages")
      .select("id,facebook_page_name")
      .eq("tenant_id", context.tenantId)
      .eq("connection_status", "active")
      .order("facebook_page_name");
    if (pagesError) throw new AppError("Lead filters could not be loaded.", { status: 500, code: "LEAD_FILTERS_FAILED" });
    const selectedPageId = pageRecordId && (pages ?? []).some((page) => page.id === pageRecordId) ? pageRecordId : undefined;
    // Every ad with a lead (on that Page, when one is picked), newest first, each with its newest lead's ad name. The
    // database function (migration 20261113122000) steps through the ad index, so no ad drops out of the filter
    // because its leads are older than the newest 500, and no lead rows are sent just to build the list.
    // Ordered here, before the API's row cap, so a company with more ads than the cap keeps its most recent ones.
    const { data: ads, error: adsError } = await db.rpc("list_lead_filter_ads", selectedPageId
      ? { p_tenant_id: context.tenantId, p_page_record_id: selectedPageId }
      : { p_tenant_id: context.tenantId })
      .order("newest_lead_at", { ascending: false })
      .order("ad_id");
    if (adsError) throw new AppError("Lead filters could not be loaded.", { status: 500, code: "LEAD_FILTERS_FAILED" });
    return { pages, ads: (Array.isArray(ads) ? ads : []) as { ad_id?: unknown; ad_name?: unknown }[] };
  })();
  const [pagesAndAds, campaignsLookup, assigneesLookup] = await Promise.allSettled([
    pagesThenAds,
    db.rpc("list_google_lead_campaigns", { p_tenant_id: context.tenantId }),
    listAssignableMembers(context.tenantId),
  ]);
  if (pagesAndAds.status === "rejected") throw pagesAndAds.reason;
  if (campaignsLookup.status === "rejected") throw campaignsLookup.reason;
  if (assigneesLookup.status === "rejected") throw assigneesLookup.reason;
  const { pages, ads: adRows } = pagesAndAds.value;
  const assignees = assigneesLookup.value;
  // Google Ads campaigns are isolated: if only their lookup fails, Page, Ad and Assignee still load for every company
  // (most use Facebook only) and the Campaign filter reports it, instead of the whole filter bar failing.
  const { data: campaignData, error: campaignsError } = campaignsLookup.value;
  if (campaignsError) console.error(JSON.stringify({ operation: "lead_filter_options", code: "GOOGLE_CAMPAIGNS_LOOKUP_FAILED", dbCode: campaignsError.code ?? null }));
  const campaignResult = (campaignsError ? {} : campaignData ?? {}) as { campaigns?: unknown; hasUnattributed?: unknown };
  // Only ids the lead routes accept are offered (any other id would be rejected the moment it was picked), and a blank
  // name falls back to "Campaign <id>", the database function's own last fallback.
  const campaigns = (Array.isArray(campaignResult.campaigns) ? campaignResult.campaigns : []).flatMap((item) => {
    const { id, name } = (item ?? {}) as { id?: unknown; name?: unknown };
    return typeof id === "string" && GOOGLE_CAMPAIGN_ID_PATTERN.test(id) && typeof name === "string" ? [{ id, name: name.trim() || `Campaign ${id}` }] : [];
  });
  // Rows arrive newest lead first, so the first ad is the one the newest lead came from (the default, as before).
  const ads = new Map<string, { id: string; name: string | null }>();
  for (const row of adRows) {
    if (typeof row.ad_id === "string" && !ads.has(row.ad_id)) ads.set(row.ad_id, { id: row.ad_id, name: asNullableString(row.ad_name) });
  }
  const values = [...ads.values()].sort((left, right) => (left.name ?? left.id).localeCompare(right.name ?? right.id));
  return { pages: (pages ?? []).map((page) => ({ id: page.id, name: page.facebook_page_name })), ads: values, defaultAdId: ads.keys().next().value ?? null, campaigns, hasUnattributedCampaign: campaignResult.hasUnattributed === true, campaignsUnavailable: Boolean(campaignsError), assignees, isOwner };
}

/**
 * Updates a single lead's triage status or label. This is the only writer for
 * these columns — it must never be reachable from the leads-list filter UI,
 * which only ever reads status/label to narrow the query above.
 *
 * A status change goes through the update_lead_status RPC so the database records who made it: the RPC
 * checks the actor is an active member of the tenant and hands it to the trigger that writes the Lead
 * Timeline row in the same transaction. Label changes are not part of the timeline and stay a direct update.
 */
export async function updateLeadTriage(context: TenantRequestContext, leadId: string, update: { status: LeadStatus } | { label: LeadLabel }): Promise<{ id: string; status: LeadStatus; label: ShownLeadLabel; labelSource: LeadLabelSource }> {
  if ("status" in update) {
    const { data, error } = await getSupabaseAdminClient().rpc("update_lead_status", {
      p_tenant_id: context.tenantId, p_lead_id: leadId, p_status: update.status, p_actor_user_id: context.userId,
    });
    if (error) {
      if (error.code === "42501") throw new AppError("You are not allowed to update leads for this company.", { status: 403, code: "LEAD_UPDATE_FORBIDDEN" });
      throw new AppError("The lead could not be updated.", { status: 500, code: "LEAD_UPDATE_FAILED" });
    }
    const row = (Array.isArray(data) ? data[0] : data) as { lead_id: string; lead_status: string; lead_label: string; lead_label_source: string | null } | null | undefined;
    if (!row) throw new AppError("Lead not found for this tenant.", { status: 404, code: "LEAD_NOT_FOUND" });
    return { id: String(row.lead_id), status: row.lead_status as LeadStatus, label: row.lead_label as ShownLeadLabel, labelSource: (row.lead_label_source as LeadLabelSource) ?? "telecaller" };
  }
  const { data, error } = await getSupabaseAdminClient().from("lead_data")
    .update({ label: update.label })
    .eq("tenant_id", context.tenantId)
    .eq("id", leadId)
    .select("id,status,label,label_source")
    .maybeSingle();
  if (error) throw new AppError("The lead could not be updated.", { status: 500, code: "LEAD_UPDATE_FAILED" });
  if (!data) throw new AppError("Lead not found for this tenant.", { status: 404, code: "LEAD_NOT_FOUND" });
  return { id: String(data.id), status: data.status as LeadStatus, label: data.label as ShownLeadLabel, labelSource: (data.label_source as LeadLabelSource) ?? "telecaller" };
}
/**
 * Sets (or with null, removes) a lead's second status. A direct tenant-scoped update, like the label: it is not part
 * of the timeline. The timeline's status trigger fires only on an update of the `status` column, which this never sets.
 */
export async function updateLeadSecondStatus(context: TenantRequestContext, leadId: string, secondStatus: LeadStatus | null): Promise<{ id: string; status: LeadStatus; secondStatus: LeadStatus | null }> {
  const { data, error } = await getSupabaseAdminClient().from("lead_data")
    .update({ second_status: secondStatus })
    .eq("tenant_id", context.tenantId)
    .eq("id", leadId)
    .select("id,status,second_status")
    .maybeSingle();
  if (error) throw new AppError("The lead could not be updated.", { status: 500, code: "LEAD_UPDATE_FAILED" });
  if (!data) throw new AppError("Lead not found for this tenant.", { status: 404, code: "LEAD_NOT_FOUND" });
  return { id: String(data.id), status: data.status as LeadStatus, secondStatus: (data.second_status as LeadStatus | null) ?? null };
}

/** Saves what the buyer needs and can spend. Tenant-scoped like the label; the timeline and the AI label never see it. */
export async function updateLeadDetails(context: TenantRequestContext, leadId: string, details: LeadDetails): Promise<LeadDetails> {
  const { data, error } = await getSupabaseAdminClient().from("lead_data")
    .update({ buyer_need: details.need, budget_from: details.budgetFrom, budget_to: details.budgetTo })
    .eq("tenant_id", context.tenantId)
    .eq("id", leadId)
    .select("buyer_need,budget_from,budget_to")
    .maybeSingle();
  if (error) throw new AppError("The lead could not be updated.", { status: 500, code: "LEAD_UPDATE_FAILED" });
  if (!data) throw new AppError("Lead not found for this tenant.", { status: 404, code: "LEAD_NOT_FOUND" });
  return toLeadDetails(data);
}

function toLeadDetails(row: { buyer_need?: unknown; budget_from?: unknown; budget_to?: unknown }): LeadDetails {
  const amount = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return { need: asNullableString(row.buyer_need), budgetFrom: amount(row.budget_from), budgetTo: amount(row.budget_to) };
}

/**
 * Permanently deletes one lead. Irreversible — the caller (the [id] DELETE route) must only reach
 * this after the user has explicitly confirmed, since there is no undo.
 */
export async function deleteLead(context: TenantRequestContext, leadId: string): Promise<{ id: string }> {
  const { data, error } = await getSupabaseAdminClient().from("lead_data")
    .delete()
    .eq("tenant_id", context.tenantId)
    .eq("id", leadId)
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23503") throw new AppError("This lead cannot be deleted because other records still reference it.", { status: 409, code: "LEAD_DELETE_BLOCKED" });
    throw new AppError("The lead could not be deleted.", { status: 500, code: "LEAD_DELETE_FAILED" });
  }
  if (!data) throw new AppError("Lead not found for this tenant.", { status: 404, code: "LEAD_NOT_FOUND" });
  return { id: String(data.id) };
}

/**
 * Permanently deletes the selected leads with one statement (one access check, one delete broadcast) instead of one
 * request per lead, with the same outcome as deleting each lead on its own:
 * - a lead another record still references (23503) blocks a whole statement, so then each lead is deleted on its own
 *   and every other lead still goes;
 * - a lead that is not this tenant's (or is already gone) is reported as LEAD_NOT_FOUND once the rest are gone.
 * A failure carries details.deletedIds (lead ids only), so the page knows whether anything was deleted.
 */
export async function deleteLeads(context: TenantRequestContext, leadIds: string[]): Promise<{ deletedIds: string[] }> {
  const ids = [...new Set(leadIds)];
  const { data, error } = await getSupabaseAdminClient().from("lead_data")
    .delete()
    .eq("tenant_id", context.tenantId)
    .in("id", ids)
    .select("id");
  if (error) {
    if (error.code === "23503") return deleteLeadsOneByOne(context, ids);
    throw new AppError("The lead could not be deleted.", { status: 500, code: "LEAD_DELETE_FAILED", details: { deletedIds: [] } });
  }
  const deleted = new Set((data ?? []).map((row) => String(row.id)));
  const deletedIds = ids.filter((id) => deleted.has(id));
  if (deletedIds.length < ids.length) throw new AppError("Lead not found for this tenant.", { status: 404, code: "LEAD_NOT_FOUND", details: { deletedIds } });
  return { deletedIds };
}

/** The rare path: one lead at a time, in the selection's order; the first failure is the one reported. */
async function deleteLeadsOneByOne(context: TenantRequestContext, ids: string[]): Promise<{ deletedIds: string[] }> {
  const deletedIds: string[] = [];
  let firstFailure: AppError | null = null;
  for (const id of ids) {
    try {
      deletedIds.push((await deleteLead(context, id)).id);
    } catch (error) {
      firstFailure ??= error instanceof AppError ? error : new AppError("The lead could not be deleted.", { status: 500, code: "LEAD_DELETE_FAILED" });
    }
  }
  if (firstFailure) throw new AppError(firstFailure.message, { status: firstFailure.status, code: firstFailure.code, details: { deletedIds } });
  return { deletedIds };
}

/** One question of the Meta lead form and what the lead answered, as Meta sent it (key, not the question's display text). */
export interface LeadFormAnswer { name: string; values: string[] }

/**
 * Every answer on one lead's Meta form, in the form's order, for the lead drawer. Read-only and tenant-scoped.
 * Name, email and phone are left out: the drawer already shows them, and they are the same keys
 * extract_meta_lead_contact_fields reads. Questions with no non-empty answer are skipped.
 * The need and budget the team typed in and the AI score come along, so opening a lead stays one request. A score that
 * cannot be read never hides the answers.
 */
export async function getLeadFormAnswers(context: TenantRequestContext, leadId: string): Promise<{ answers: LeadFormAnswer[]; details: LeadDetails; aiScore: LeadAiScore }> {
  const db = getSupabaseAdminClient();
  const [lead, classification] = await Promise.all([
    db.from("lead_data")
      .select("field_data,buyer_need,budget_from,budget_to,lead_source,label,label_source")
      .eq("tenant_id", context.tenantId)
      .eq("id", leadId)
      .maybeSingle(),
    db.from("lead_label_classifications")
      .select("ai_label,ai_score,ai_reasons,ai_reason")
      .eq("tenant_id", context.tenantId)
      .eq("lead_id", leadId)
      .maybeSingle(),
  ]);
  if (lead.error) throw new AppError("The form answers could not be loaded.", { status: 500, code: "LEAD_ANSWERS_FAILED" });
  if (!lead.data) throw new AppError("Lead not found for this tenant.", { status: 404, code: "LEAD_NOT_FOUND" });
  if (classification.error) console.error(JSON.stringify({ operation: "lead_ai_score", code: "AI_SCORE_QUERY_FAILED", database_code: classification.error.code }));
  return {
    answers: toFormAnswers(lead.data.field_data),
    details: toLeadDetails(lead.data),
    aiScore: classification.error ? { state: "unavailable" } : toAiScore(lead.data, classification.data),
  };
}

function toAiScore(lead: { lead_source?: unknown; label?: unknown; label_source?: unknown }, row: { ai_label?: unknown; ai_score?: unknown; ai_reasons?: unknown; ai_reason?: unknown } | null): LeadAiScore {
  const label = asNullableString(row?.ai_label);
  if (label) {
    const reasons = Array.isArray(row?.ai_reasons) ? row.ai_reasons.filter((reason): reason is string => typeof reason === "string") : [];
    // A lead labelled before scores were kept has one sentence and no number.
    const sentence = asNullableString(row?.ai_reason);
    return {
      state: "scored", label, score: typeof row?.ai_score === "number" ? row.ai_score : null,
      reasons: reasons.length || !sentence ? reasons : [sentence],
      teamLabel: lead.label_source === "telecaller" && lead.label !== label ? asNullableString(lead.label) : null,
    };
  }
  if (lead.lead_source === "telecaller") return { state: "by_hand" };
  return { state: lead.label_source === "telecaller" ? "team" : "waiting" };
}

function toFormAnswers(fieldData: unknown): LeadFormAnswer[] {
  if (!Array.isArray(fieldData)) return [];
  const answers: LeadFormAnswer[] = [];
  for (const field of fieldData) {
    if (!field || typeof field !== "object") continue;
    const { name, values } = field as { name?: unknown; values?: unknown };
    if (typeof name !== "string" || !name.trim() || isContactField(name)) continue;
    const answered = (Array.isArray(values) ? values : []).flatMap((value) => typeof value === "string" && value.trim() ? [value.trim()] : []);
    if (answered.length) answers.push({ name, values: answered });
  }
  return answers;
}

function isContactField(name: string): boolean { return NAME_FIELD_KEYS.has(name) || EMAIL_FIELD_KEYS.has(name) || PHONE_FIELD_KEYS.has(name); }
function asNullableString(value: unknown): string | null { return typeof value === "string" && value.trim() ? value : null; }

function timezoneUnavailable(): AppError {
  return new AppError("A verified tenant timezone is required before lead date filtering.", { status: 503, code: "TENANT_TIMEZONE_UNAVAILABLE" });
}

export async function getTenantTimezone(tenantId: string): Promise<string> {
  const { data, error } = await getSupabaseAdminClient().from("tenants").select("timezone").eq("tenant_id", tenantId).single();
  if (error || !data || typeof data.timezone !== "string" || data.timezone === "UTC") throw timezoneUnavailable();
  return data.timezone;
}

/**
 * The company timezone for a signed-in request. The login check already read it (context.timezone), so here it is
 * only validated, by the same rule as getTenantTimezone; a context that does not carry it is read from the database.
 */
export async function resolveTenantTimezone(context: { tenantId: string; timezone?: string | null }): Promise<string> {
  if (context.timezone === undefined) return getTenantTimezone(context.tenantId);
  if (typeof context.timezone !== "string" || context.timezone === "UTC") throw timezoneUnavailable();
  return context.timezone;
}
export function resolveDateRange(request: LeadSearchRequest, timezone: string): { from: string; to: string } | null {
  let from = request.dateFrom; let to = request.dateTo;
  if (request.quickFilter === "today") from = to = localDate(new Date(), timezone);
  if (request.quickFilter === "month") { const today = localDate(new Date(), timezone); from = `${today.slice(0, 7)}-01`; to = today; }
  if (!from && !to) return null;
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new AppError("Select a valid inclusive date range.", { status: 400, code: "INVALID_DATE_RANGE" });
  return { from: zonedMidnight(from, timezone).toISOString(), to: zonedMidnight(addDays(to, 1), timezone).toISOString() };
}
export function localDate(date: Date, timezone: string): string { return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date); }
export function addDays(date: string, days: number): string { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
export function zonedMidnight(date: string, timezone: string): Date { let instant = new Date(`${date}T00:00:00.000Z`); for (let i = 0; i < 2; i += 1) { const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(instant); const item = (type: string) => Number(parts.find((part) => part.type === type)?.value); const rendered = Date.UTC(item("year"), item("month") - 1, item("day"), item("hour"), item("minute")); instant = new Date(instant.getTime() - (rendered - Date.parse(`${date}T00:00:00.000Z`))); } return instant; }
export function normalizeIndianPhone(value: string): string | null { const digits = value.replace(/\D/g, ""); if (!digits) return null; if (/^91\d{10}$/.test(digits)) return digits; if (/^0\d{10}$/.test(digits)) return `91${digits.slice(1)}`; if (/^\d{10}$/.test(digits)) return `91${digits}`; return digits; }
