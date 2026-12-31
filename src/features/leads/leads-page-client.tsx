"use client";

import { BellRing, Download, ListTodo, PhoneCall, Plus, Trash2, UserRound } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { LEAD_LABELS, LEAD_STATUSES, MAX_BULK_DELETE_LEADS, SOURCES_WITHOUT_PAGE_AD, isFinalLeadStatus, statusHighlight, type LeadLabel, type LeadSource, type LeadStatus, type ShownLeadLabel } from "@/features/leads/lead-options";
import { AddCallInLeadDialog } from "@/features/leads/add-call-in-lead-dialog";
import { LABEL_TONES } from "@/features/leads/label-tones";
import { budgetOf, formatRupees, type LeadDetails } from "@/features/leads/lead-details";
import { LeadDrawer } from "@/features/leads/lead-drawer";
import { LeadActiveFilters, LeadFilterBar } from "@/features/leads/lead-filters";
import { RowDropdown } from "@/features/leads/row-dropdown";
import { readError, useLeadFilters } from "@/features/leads/use-lead-filters";
import { LEAD_SORT_LABELS, sortRequest, useLeadSort, type LeadSort } from "@/features/leads/use-lead-sort";
import { useLeadSources } from "@/features/leads/use-lead-sources";
import { useNewLeadsCount, type NewLeadsSnapshot } from "@/features/leads/use-new-leads-count";
import { LEAD_STAGES, STAGE_DOTS } from "@/features/today/lead-stages";
import { LeadAlertsNudge } from "@/components/task-bell";
import { SHOW_NEW_LEADS_EVENT } from "@/lib/live-events";

// While the connection checks load, the Source filter offers only Telecaller (always available), so no option ever
// appears and then disappears.
const LOADING_SOURCES: readonly LeadSource[] = ["telecaller"];

type LeadLabelSource = "default" | "ai" | "telecaller";
type Lead = { id: string; leadgenId: string; leadName: string | null; phone: string | null; email?: string | null; facebookPage: string; adName: string; leadDate: string; status: LeadStatus; secondStatus?: LeadStatus | null; label: ShownLeadLabel; labelSource: LeadLabelSource; assignedUserId?: string | null; assigneeName?: string | null; hasOpenTask?: boolean; openTaskTitle?: string | null; source?: LeadSource; details?: LeadDetails; samePhone?: number; needsAttention?: boolean };

const PAGE_SIZE = 50;
const COLUMNS = ["Lead ID", "Client Name", "Date", "Status", "Label", "Stage", "Need", "Budget", "Phone", "Page", "Ad Name", "Assigned To"];
const COLUMN_COUNT = COLUMNS.length + 2;

/** The row's background, one meaning at a time: sold, needs attention, new. Undefined = plain. */
function rowTone(lead: Lead): "sold" | "attention" | "new" | undefined {
  if (LEAD_STAGES[lead.status] === "Won") return "sold";
  if (LEAD_STAGES[lead.status] === "Lost") return undefined;
  if (lead.needsAttention) return "attention";
  return lead.status === "New Lead" ? "new" : undefined;
}

function StageCell({ status }: { status: LeadStatus }) {
  const stage = LEAD_STAGES[status];
  return <span className="mvp-lead-stage"><i style={{ background: STAGE_DOTS[stage] }} aria-hidden="true" />{stage}</span>;
}

/**
 * A lead's second status, shown first inside its Status box: a small white tag in the second status's own colour, then
 * a comma before the main status. The table passes it only when the lead has one that differs from the main status
 * (the same status is shown once), so a box without it keeps its fixed width.
 */
function SecondStatusTag({ secondStatus }: { secondStatus: LeadStatus }) {
  return <><span className="mvp-second-status-tag" data-tone={statusHighlight(secondStatus)} title={`Second status: ${secondStatus}`}>{secondStatus}</span><span className="mvp-second-status-comma" aria-hidden="true">,</span></>;
}

/** Who owns the lead: initial + name, or a quiet "Unassigned". Changed from the lead's detail drawer. */
function AssigneeCell({ name }: { name: string | null }) {
  if (!name) return <span className="mvp-assignee mvp-assignee--none">Unassigned</span>;
  return <span className="mvp-assignee" title={name}>
    <span className="mvp-assignee__avatar" aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "?"}</span>
    <span className="mvp-assignee__name">{name}</span>
  </span>;
}

/**
 * One lead in the table. Memoised, with handlers that never change: ticking a box or opening a dropdown redraws that row
 * only, however many leads "Show more" has added.
 */
const LeadTableRow = memo(function LeadTableRow({ lead, timezone, selected, selectable, openDropdown, onOpenDropdown, onToggle, onOpenProfile, onStatus, onLabel, onSamePhone }: {
  lead: Lead; timezone: string; selected: boolean; selectable: boolean;
  openDropdown: "status" | "label" | null; onOpenDropdown: (key: string | null) => void;
  onToggle: (leadId: string) => void; onOpenProfile: (leadId: string) => void;
  onStatus: (leadId: string, current: LeadStatus, next: LeadStatus) => void;
  onLabel: (leadId: string, current: ShownLeadLabel, next: LeadLabel) => Promise<void>;
  onSamePhone: (phone: string) => void;
}) {
  return <tr data-tone={rowTone(lead)}><td><input type="checkbox" aria-label={`Select ${lead.leadName ?? "Unnamed Lead"}`} checked={selected} disabled={!selectable} onChange={() => onToggle(lead.id)} /></td><td className="mvp-lead-profile-cell">
    <button type="button" className="mvp-lead-profile-button" onClick={() => onOpenProfile(lead.id)} aria-label={`Open profile of ${lead.leadName ?? "Unnamed Lead"}`}><UserRound size={20} aria-hidden="true" /><span className="mvp-lead-profile-tip" aria-hidden="true">Click to view the details</span></button>
  </td><td>{lead.leadgenId || "-"}</td><td><span className="mvp-lead-name-cell">
    <span className="mvp-lead-name">{lead.leadName ?? "Unnamed Lead"}{lead.source === "telecaller" ? <span className="mvp-call-in-marker" role="img" aria-label="Added by telecaller" title="Added by telecaller"><PhoneCall size={13} aria-hidden="true" /></span> : null}</span>
    {(lead.samePhone ?? 0) > 1 && lead.phone ? <button type="button" className="mvp-duplicate-tag" title={`${lead.samePhone} leads have this phone number. Show them.`} aria-label={`Duplicate: show the ${lead.samePhone} leads with the phone number of ${lead.leadName ?? "Unnamed Lead"}`} onClick={() => onSamePhone(lead.phone!)}>Duplicate</button> : null}
    {lead.hasOpenTask === false && !isFinalLeadStatus(lead.status) ? <span className="mvp-no-task-marker" title="No follow-up scheduled">No task</span> : null}
    {lead.hasOpenTask && lead.openTaskTitle ? <span className="mvp-lead-task-title" title={`Task: ${lead.openTaskTitle}`}><ListTodo size={12} aria-hidden="true" /><span>{lead.openTaskTitle}</span></span> : null}
  </span></td><td>{new globalThis.Date(lead.leadDate).toLocaleDateString("en-IN", { timeZone: timezone })}</td><td>
    <RowDropdown ariaLabel={`Change status for ${lead.leadName ?? "Unnamed Lead"}`} value={lead.status} options={LEAD_STATUSES} width={200} tone={statusHighlight(lead.status)}
      open={openDropdown === "status"} onOpenChange={(next) => onOpenDropdown(next ? `${lead.id}:status` : null)}
      onChange={(next) => onStatus(lead.id, lead.status, next)} prefix={lead.secondStatus && lead.secondStatus !== lead.status ? <SecondStatusTag secondStatus={lead.secondStatus} /> : undefined} />
  </td><td className="mvp-label-cell">
    <RowDropdown ariaLabel={`Change label for ${lead.leadName ?? "Unnamed Lead"}`} value={lead.label} options={LEAD_LABELS} width={140} tone={LABEL_TONES[lead.label]}
      open={openDropdown === "label"} onOpenChange={(next) => onOpenDropdown(next ? `${lead.id}:label` : null)}
      onChange={(next) => void onLabel(lead.id, lead.label, next as LeadLabel)} />
    {lead.labelSource === "ai" ? <span className="mvp-label-source mvp-label-source--ai" title="Set by AI">AI</span> : null}
    {lead.labelSource === "telecaller" && lead.label !== "Unlabelled" ? <span className="mvp-label-source mvp-label-source--telecaller" title="Set by a telecaller">Telecaller</span> : null}
  </td><td><StageCell status={lead.status} /></td><td className="mvp-lead-need" title={lead.details?.need ?? undefined}>{lead.details?.need ?? "-"}</td><td>{lead.details && budgetOf(lead.details) !== null ? formatRupees(budgetOf(lead.details)!) : "-"}</td><td>{lead.phone ?? "-"}</td><td>{lead.facebookPage}</td><td>{lead.adName}</td><td>
    <AssigneeCell name={lead.assigneeName ?? null} />
  </td></tr>;
});

export function LeadsPageClient({ focusLeadId }: Readonly<{ focusLeadId?: string }> = {}) {
  const [leads, setLeads] = useState<Lead[]>([]);
  /** Every lead that matches the filters, also those not loaded yet. Null until the first load. */
  const [total, setTotal] = useState<number | null>(null);
  const { sort, chooseSort, showNewest } = useLeadSort();
  const [loadingMore, setLoadingMore] = useState(false);
  /** Why the last load failed. A failed load is not an empty list, and the next good one clears it. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Where "Show more" continues, exactly as the server said: rows on screen may have been edited since. Null = all loaded. */
  const [next, setNext] = useState<unknown>(null);
  /** The request of the last full load; "Show more" always continues that one, never the live filter state. */
  const loadedBody = useRef<Record<string, unknown> | null>(null);
  const [timezone, setTimezone] = useState("UTC");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  // Which row's Status/Label panel is open ("<leadId>:status" | "<leadId>:label"); only one at a time.
  const [openRowDropdown, setOpenRowDropdown] = useState<string | null>(null);
  // The lead whose detail drawer (timeline, notes, task) is open.
  const [drawerLeadId, setDrawerLeadId] = useState<string | null>(null);
  // A status picked in the table row. It is not saved: the drawer opens with it as a pending choice, and it is saved
  // only together with a task or a note (so the timeline never shows a status change nobody followed up).
  const [drawerPendingStatus, setDrawerPendingStatus] = useState<LeadStatus | null>(null);
  const [isAddLeadOpen, setIsAddLeadOpen] = useState(false);
  // Bumped after a call-in lead is saved, so the table reloads with the current filters.
  const [reloadKey, setReloadKey] = useState(0);
  // The leads page opens on ALL leads with no filter applied; the shared hook owns the filter state and its options.
  const filters = useLeadFilters({ autoSelectDefaultAd: false, onError: setError });
  const { quick, status, label, assignee, source, from, to, pageRecordId, adId, campaignId, search } = filters;
  // Google Ads, webhook and 99acres leads have no Facebook Page or ad, so Page / Ad show greyed out. On Google Ads the
  // Campaign filter replaces them.
  const isGoogleAds = source === "google_ads";
  const pageAdDisabled = source !== "" && SOURCES_WITHOUT_PAGE_AD.includes(source);
  const { sources } = useLeadSources();
  // The last successful load (its request and cursor), for the "new leads arrived" bar. Unset while a load runs, or
  // when the cursor could not be read: the bar then stays off and the table works as before.
  const [newLeadsSnapshot, setNewLeadsSnapshot] = useState<NewLeadsSnapshot | undefined>(undefined);
  const newLeadCount = useNewLeadsCount(newLeadsSnapshot);

  useEffect(() => {
    // The saved order is known right after the first render; loading before that would load twice.
    if (!sort) return;
    const order = sortRequest(sort);
    let active = true;
    async function loadLeads() {
      setLoading(true);
      setNewLeadsSnapshot(undefined);
      try {
        const body: Record<string, unknown> = { ...filters.filterBody(), pageSize: PAGE_SIZE, ...order };
        const response = await fetch("/api/leads/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, withDetails: true }) });
        if (!response.ok) throw new Error(await readError(response, "Leads could not be loaded."));
        const result = await response.json() as { items: Lead[]; total?: number; next?: unknown; timezone: string; cursor?: string | null };
        if (active) {
          setLeads(result.items); setTotal(result.total ?? result.items.length); setTimezone(result.timezone); setSelectedLeadIds([]); setLoadError(null);
          setNext(result.next ?? null); loadedBody.current = body;
          if (typeof result.cursor === "string" || result.cursor === null) setNewLeadsSnapshot({ body, cursor: result.cursor });
        }
      } catch (cause) { if (active) setLoadError(cause instanceof Error ? cause.message : "Leads could not be loaded."); }
      finally { if (active) setLoading(false); }
    }
    void loadLeads();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterBody() is a pure function of exactly these values
  }, [quick, status, label, assignee, source, from, to, pageRecordId, adId, campaignId, search, reloadKey, sort]);

  /** Adds the next leads below the ones on screen. A lead whose label or status changed meanwhile can come again: it is shown once. */
  async function loadMore(): Promise<void> {
    const body = loadedBody.current;
    if (!body || !next || loading || loadingMore || isDeleting) return;
    setLoadingMore(true);
    try {
      const response = await fetch("/api/leads/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, after: next, withDetails: true }) });
      if (!response.ok) throw new Error(await readError(response, "Leads could not be loaded."));
      const result = await response.json() as { items: Lead[]; next?: unknown };
      // The filters or the order changed while this was on its way: it belongs to a table that is gone.
      if (loadedBody.current !== body) return;
      setNext(result.next ?? null);
      setLoadError(null);
      setLeads((current) => { const shown = new Set(current.map((lead) => lead.id)); return [...current, ...result.items.filter((lead) => !shown.has(lead.id))]; });
    } catch (cause) {
      if (loadedBody.current === body) setLoadError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "Leads could not be loaded.");
    }
    finally { setLoadingMore(false); }
  }

  async function download(): Promise<void> {
    try {
      // The export sends the same filters as the table (no pagination fields: its strict schema rejects them),
      // so a download can never disagree with the rows on screen.
      const response = await fetch("/api/leads/export", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(filters.filterBody()) });
      if (!response.ok) throw new Error(await readError(response, "Leads could not be exported."));
      // The file is streamed: a read that fails halfway ends it with an error, and nothing is saved.
      const file = await response.blob().catch(() => { throw new Error("Leads could not be exported."); });
      const url = URL.createObjectURL(file); const link = document.createElement("a");
      link.href = url; link.download = "agentzpro-leads.csv"; link.click(); URL.revokeObjectURL(url);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Leads could not be exported."); }
  }

  // The row handlers below are stable on purpose, see LeadTableRow.
  const toggleLeadSelection = useCallback((leadId: string) => {
    setSelectedLeadIds((current) => current.includes(leadId) ? current.filter((id) => id !== leadId) : [...current, leadId]);
  }, []);
  const openProfile = useCallback((leadId: string) => { setDrawerPendingStatus(null); setDrawerLeadId(leadId); }, []);

  /** Every lead with this number. The other filters go, because they could hide one of them. */
  const latestFilters = useRef(filters);
  useEffect(() => { latestFilters.current = filters; });
  const showSamePhone = useCallback((phone: string): void => {
    latestFilters.current.reset();
    latestFilters.current.setSearch(phone);
  }, []);

  /**
   * Deletes every checked lead. Irreversible, so a browser confirm popup names the count and warns
   * the data can never be recovered before anything is sent; a second popup confirms once the
   * database rows are actually gone.
   */
  async function deleteSelectedLeads(): Promise<void> {
    if (selectedLeadIds.length === 0) return;
    const count = selectedLeadIds.length;
    const warned = globalThis.confirm(`Delete ${count} lead${count === 1 ? "" : "s"}? This cannot be undone and the data can never be recovered.`);
    if (!warned) return;
    setIsDeleting(true);
    try {
      // One request for the whole selection (it never exceeds one page, MAX_BULK_DELETE_LEADS).
      const response = await fetch("/api/leads/bulk-delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: selectedLeadIds }) });
      const result = await response.json().catch(() => null) as { deletedIds?: unknown; error?: { message?: string; details?: { deletedIds?: unknown } } } | null;
      const deletedIds = response.ok ? result?.deletedIds : result?.error?.details?.deletedIds;
      // A deleted lead may have been the last one of a campaign (or the last unattributed one): refresh the choices
      // whenever any lead was deleted, also when another one in the same batch failed.
      if (Array.isArray(deletedIds) && deletedIds.length > 0) filters.reloadOptions();
      if (!response.ok) throw new Error(result?.error?.message ?? "Selected leads could not be deleted.");
      setLeads((current) => current.filter((lead) => !selectedLeadIds.includes(lead.id)));
      setTotal((current) => (current === null ? null : Math.max(0, current - count)));
      setSelectedLeadIds([]);
      globalThis.alert(`${count} lead${count === 1 ? "" : "s"} deleted.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Selected leads could not be deleted.");
    } finally {
      setIsDeleting(false);
    }
  }

  /**
   * A label change is the same "you're about to finalize something" shape as the bulk delete
   * above: a browser confirm popup names exactly what will change before anything is sent, and a
   * telecaller's choice here is final — it is the only thing that ever overrides the AI's label
   * (label_source flips to "telecaller" automatically in the database and is never touched again).
   * The <select> stays bound to lead.label, so declining the popup needs no separate revert: React
   * simply re-renders it back to the unchanged state.
   */
  const updateLabel = useCallback(async (leadId: string, currentLabel: ShownLeadLabel, nextLabel: LeadLabel): Promise<void> => {
    if (nextLabel === currentLabel) return;
    const warned = globalThis.confirm(`Change label from ${currentLabel} to ${nextLabel}? This will be saved as the final label.`);
    if (!warned) return;
    try {
      const response = await fetch(`/api/leads/${leadId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ label: nextLabel }) });
      if (!response.ok) throw new Error(await readError(response, "The label could not be updated."));
      const updated = await response.json() as { label: ShownLeadLabel; labelSource: LeadLabelSource };
      setLeads((current) => current.map((existing) => existing.id === leadId ? { ...existing, label: updated.label, labelSource: updated.labelSource } : existing));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The label could not be updated.");
    }
  }, []);

  /**
   * Picking a status in a row saves nothing. It opens the lead's drawer with the choice pending, so the telecaller
   * adds the follow-up (step 2 task / step 3 note) that the status is saved with. The row's dropdown stays bound to
   * lead.status, so it keeps showing the saved status until then.
   */
  const updateStatus = useCallback((leadId: string, currentStatus: LeadStatus, nextStatus: LeadStatus): void => {
    if (nextStatus === currentStatus) return;
    setDrawerPendingStatus(nextStatus);
    setDrawerLeadId(leadId);
  }, []);

  const applyStatus = useCallback((leadId: string, nextStatus: LeadStatus) => {
    setLeads((current) => current.map((existing) => existing.id === leadId ? { ...existing, status: nextStatus } : existing));
  }, []);
  const applySecondStatus = useCallback((leadId: string, secondStatus: LeadStatus | null) => {
    setLeads((current) => current.map((existing) => existing.id === leadId ? { ...existing, secondStatus } : existing));
  }, []);
  const applyOpenTask = useCallback((leadId: string, hasOpenTask: boolean, title?: string | null) => {
    setLeads((current) => current.map((existing) => existing.id === leadId ? { ...existing, hasOpenTask, openTaskTitle: hasOpenTask ? title ?? existing.openTaskTitle ?? null : null } : existing));
  }, []);
  const applyAssignee = useCallback((leadId: string, assignedUserId: string | null, assigneeName: string | null) => {
    setLeads((current) => current.map((existing) => existing.id === leadId ? { ...existing, assignedUserId, assigneeName } : existing));
  }, []);
  const applyDetails = useCallback((leadId: string, details: LeadDetails) => {
    setLeads((current) => current.map((existing) => existing.id === leadId ? { ...existing, details } : existing));
  }, []);
  /**
   * Closing a lead reads its row again: a note or a task may have ended "needs attention", which only the database can
   * tell. The row keeps its place. Best effort: if it fails, the row stays as it was.
   */
  const closeDrawer = useCallback(() => {
    setDrawerLeadId(null);
    if (!drawerLeadId) return;
    void fetch("/api/leads/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId: drawerLeadId, pageSize: 1, withDetails: true }) })
      .then(async (response) => response.ok ? (await response.json() as { items: Lead[] }).items[0] ?? null : null)
      .then((fresh) => { if (fresh) setLeads((current) => current.map((existing) => existing.id === fresh.id ? fresh : existing)); })
      .catch(() => undefined);
  }, [drawerLeadId]);
  const closeAddLead = useCallback(() => setIsAddLeadOpen(false), []);
  // A new call-in lead can bring a filter choice the page has not loaded yet (a Google Ads campaign, or the first
  // unattributed Google Ads lead), so the filter choices reload together with the table. Deleting does the same.
  const { reloadOptions } = filters;
  // Newest first, so the lead that was just added is on top.
  const handleLeadAdded = useCallback(() => { setIsAddLeadOpen(false); showNewest(); setReloadKey((key) => key + 1); reloadOptions(); }, [reloadOptions, showNewest]);
  // The bar's Show: reload with the same filters (new leads can bring a new ad or campaign to the filter choices) and
  // go to the top, where the new leads are: newest first, also when the table was on strongest first.
  const showNewLeads = useCallback(() => { showNewest(); setReloadKey((key) => key + 1); reloadOptions(); window.scrollTo({ top: 0, behavior: "smooth" }); }, [reloadOptions, showNewest]);
  // A click on a "New lead" pop-up brought this tab forward: the same as Show (sw.js / use-new-lead-alerts.ts).
  useEffect(() => {
    window.addEventListener(SHOW_NEW_LEADS_EVENT, showNewLeads);
    return () => window.removeEventListener(SHOW_NEW_LEADS_EVENT, showNewLeads);
  }, [showNewLeads]);
  // A task alert links here with ?lead=<id>: fetch that lead on its own (it may be filtered out or past the first
  // page) and open its drawer.
  const [focusedLead, setFocusedLead] = useState<Lead | null>(null);
  useEffect(() => {
    if (!focusLeadId) return;
    let active = true;
    void fetch("/api/leads/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId: focusLeadId, pageSize: 1 }) })
      .then(async (response) => response.ok ? (await response.json() as { items: Lead[] }).items[0] ?? null : null)
      .then((lead) => { if (active && lead) { setFocusedLead(lead); setDrawerPendingStatus(null); setDrawerLeadId(lead.id); } })
      .catch(() => undefined);
    return () => { active = false; };
  }, [focusLeadId]);
  const drawerLead = drawerLeadId ? leads.find((lead) => lead.id === drawerLeadId) ?? (focusedLead?.id === drawerLeadId ? focusedLead : null) : null;

  return <div className="mvp-leads">
    <LeadFilterBar filters={filters} showAssignee showSource showCampaign={isGoogleAds} pageAdDisabled={pageAdDisabled} sources={sources ?? LOADING_SOURCES} actions={<>
      <button className="mvp-gradient-button mvp-gradient-button--delete" type="button" disabled={selectedLeadIds.length === 0 || isDeleting || loadingMore} onClick={() => void deleteSelectedLeads()}>
        <Trash2 size={16} />{isDeleting ? "Deleting..." : selectedLeadIds.length > 0 ? `Delete (${selectedLeadIds.length})` : "Delete"}
      </button>
      <button className="mvp-gradient-button mvp-gradient-button--download" type="button" onClick={() => void download()}>
        <Download size={16} />Download
      </button>
    </>} />
    {error ? <div className="mvp-inline-error">{error}</div> : null}
    {loadError ? <div className="mvp-inline-error" role="alert"><span>{loadError}</span><button type="button" onClick={() => setReloadKey((key) => key + 1)}>Try again</button></div> : null}
    <LeadActiveFilters filters={filters} />
    <LeadAlertsNudge />
    {newLeadCount > 0 ? <div className="notice notice--info mvp-new-leads-banner" role="status">
      <BellRing size={18} aria-hidden="true" />
      <div><strong>{newLeadCount > 99 ? "99+" : newLeadCount} new lead{newLeadCount === 1 ? "" : "s"} arrived.</strong></div>
      <div className="notice__action"><button type="button" className="button button--secondary" onClick={showNewLeads}>Show</button></div>
    </div> : null}
    <div className="mvp-leads-bar">
      <strong role="status">{total === null ? "" : `${total.toLocaleString("en-IN")} lead${total === 1 ? "" : "s"}`}</strong>
      <div role="group" aria-label="Sort leads">
        {(Object.keys(LEAD_SORT_LABELS) as LeadSort[]).map((value) => <button key={value} type="button" aria-pressed={sort === value} onClick={() => chooseSort(value)}>{LEAD_SORT_LABELS[value]}</button>)}
      </div>
    </div>
    <section className="mvp-table-wrap"><table className="mvp-table mvp-table--leads" aria-busy={loading || undefined}><thead><tr><th aria-hidden="true" /><th className="mvp-lead-profile-cell">Profile</th>{COLUMNS.map((heading) => <th key={heading}>{heading}</th>)}</tr></thead><tbody>
      {loading && leads.length === 0 ? [0, 1, 2, 3, 4, 5].map((row) => <tr key={row} className="mvp-lead-placeholder"><td colSpan={COLUMN_COUNT}>{row === 0 ? <span className="sr-only">Loading leads...</span> : null}<span aria-hidden="true" /></td></tr>) : null}
      {!loading && leads.length === 0 && !loadError ? <tr><td className="mvp-empty" colSpan={COLUMN_COUNT}>{filters.hasActiveFilters
        ? <>No leads match. <button type="button" className="mvp-text-button" onClick={filters.reset}>Clear filters</button></> : "No leads yet."}</td></tr> : null}
      {leads.map((lead) => <LeadTableRow key={lead.id} lead={lead} timezone={timezone} selected={selectedLeadIds.includes(lead.id)}
        selectable={selectedLeadIds.length < MAX_BULK_DELETE_LEADS || selectedLeadIds.includes(lead.id)}
        openDropdown={openRowDropdown === `${lead.id}:status` ? "status" : openRowDropdown === `${lead.id}:label` ? "label" : null} onOpenDropdown={setOpenRowDropdown}
        onToggle={toggleLeadSelection} onOpenProfile={openProfile} onStatus={updateStatus} onLabel={updateLabel} onSamePhone={showSamePhone} />)}
    </tbody></table></section>
    {next && total !== null ? <button type="button" className="button button--secondary mvp-leads-more" disabled={loading || loadingMore || isDeleting} onClick={() => void loadMore()}>
      {loadingMore ? "Loading..." : `Show more (${leads.length} of ${total.toLocaleString("en-IN")})`}
    </button> : null}
    {drawerLead ? <LeadDrawer key={drawerLead.id} lead={drawerLead} initialPendingStatus={drawerPendingStatus ?? undefined} scrollToTimeline={focusedLead?.id === drawerLead.id} timezone={timezone} onClose={closeDrawer} assignees={filters.options.assignees} isOwner={filters.options.isOwner} onAssigneeChange={applyAssignee} onStatusChange={applyStatus} onSecondStatusChange={applySecondStatus} onOpenTaskChange={applyOpenTask} onDetailsChange={applyDetails} /> : null}
    <button className="mvp-fab-add" type="button" aria-label="Add call-in lead" onClick={() => setIsAddLeadOpen(true)}>
      <Plus size={26} aria-hidden="true" />
      <span className="mvp-fab-add__tip" aria-hidden="true">Add Lead</span>
    </button>
    {isAddLeadOpen ? <AddCallInLeadDialog onClose={closeAddLead} onSaved={handleLeadAdded} /> : null}
  </div>;
}
