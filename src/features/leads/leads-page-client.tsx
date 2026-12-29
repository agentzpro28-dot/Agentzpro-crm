"use client";

import { BellRing, Download, ListTodo, PhoneCall, Plus, Trash2, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { LEAD_LABELS, LEAD_STATUSES, SOURCES_WITHOUT_PAGE_AD, isFinalLeadStatus, statusHighlight, type LeadLabel, type LeadSource, type LeadStatus } from "@/features/leads/lead-options";
import { AddCallInLeadDialog } from "@/features/leads/add-call-in-lead-dialog";
import { LABEL_TONES } from "@/features/leads/label-tones";
import { LeadDrawer } from "@/features/leads/lead-drawer";
import { LeadActiveFilters, LeadFilterBar } from "@/features/leads/lead-filters";
import { RowDropdown } from "@/features/leads/row-dropdown";
import { readError, useLeadFilters } from "@/features/leads/use-lead-filters";
import { useLeadSources } from "@/features/leads/use-lead-sources";
import { useNewLeadsCount, type NewLeadsSnapshot } from "@/features/leads/use-new-leads-count";
import { LeadAlertsNudge } from "@/components/task-bell";
import { SHOW_NEW_LEADS_EVENT } from "@/lib/live-events";

// While the connection checks load, the Source filter offers only Telecaller (always available), so no option ever
// appears and then disappears.
const LOADING_SOURCES: readonly LeadSource[] = ["telecaller"];

type LeadLabelSource = "default" | "ai" | "telecaller";
type Lead = { id: string; leadgenId: string; leadName: string | null; phone: string | null; email?: string | null; facebookPage: string; adName: string; leadDate: string; status: LeadStatus; secondStatus?: LeadStatus | null; label: LeadLabel; labelSource: LeadLabelSource; assignedUserId?: string | null; assigneeName?: string | null; hasOpenTask?: boolean; openTaskTitle?: string | null; source?: LeadSource };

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

export function LeadsPageClient({ focusLeadId }: Readonly<{ focusLeadId?: string }> = {}) {
  const [leads, setLeads] = useState<Lead[]>([]);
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
    let active = true;
    async function loadLeads() {
      setLoading(true);
      setNewLeadsSnapshot(undefined);
      try {
        const body: Record<string, unknown> = { ...filters.filterBody(), pageSize: 100 };
        const response = await fetch("/api/leads/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw new Error(await readError(response, "Leads could not be loaded."));
        const result = await response.json() as { items: Lead[]; timezone: string; cursor?: string | null };
        if (active) {
          setLeads(result.items); setTimezone(result.timezone); setSelectedLeadIds([]);
          if (typeof result.cursor === "string" || result.cursor === null) setNewLeadsSnapshot({ body, cursor: result.cursor });
        }
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "Leads could not be loaded."); }
      finally { if (active) setLoading(false); }
    }
    void loadLeads();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterBody() is a pure function of exactly these values
  }, [quick, status, label, assignee, source, from, to, pageRecordId, adId, campaignId, search, reloadKey]);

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

  const toggleLeadSelection = (leadId: string) => {
    setSelectedLeadIds((current) => current.includes(leadId) ? current.filter((id) => id !== leadId) : [...current, leadId]);
  };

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
  async function updateLabel(leadId: string, currentLabel: LeadLabel, nextLabel: LeadLabel): Promise<void> {
    if (nextLabel === currentLabel) return;
    const warned = globalThis.confirm(`Change label from ${currentLabel} to ${nextLabel}? This will be saved as the final label.`);
    if (!warned) return;
    try {
      const response = await fetch(`/api/leads/${leadId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ label: nextLabel }) });
      if (!response.ok) throw new Error(await readError(response, "The label could not be updated."));
      const updated = await response.json() as { label: LeadLabel; labelSource: LeadLabelSource };
      setLeads((current) => current.map((existing) => existing.id === leadId ? { ...existing, label: updated.label, labelSource: updated.labelSource } : existing));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The label could not be updated.");
    }
  }

  /**
   * Picking a status in a row saves nothing. It opens the lead's drawer with the choice pending, so the telecaller
   * adds the follow-up (step 2 task / step 3 note) that the status is saved with. The row's dropdown stays bound to
   * lead.status, so it keeps showing the saved status until then.
   */
  function updateStatus(leadId: string, currentStatus: LeadStatus, nextStatus: LeadStatus): void {
    if (nextStatus === currentStatus) return;
    setDrawerPendingStatus(nextStatus);
    setDrawerLeadId(leadId);
  }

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
  const closeDrawer = useCallback(() => setDrawerLeadId(null), []);
  const closeAddLead = useCallback(() => setIsAddLeadOpen(false), []);
  // A new call-in lead can bring a filter choice the page has not loaded yet (a Google Ads campaign, or the first
  // unattributed Google Ads lead), so the filter choices reload together with the table. Deleting does the same.
  const { reloadOptions } = filters;
  const handleLeadAdded = useCallback(() => { setIsAddLeadOpen(false); setReloadKey((key) => key + 1); reloadOptions(); }, [reloadOptions]);
  // The bar's Show: reload with the same filters (new leads can bring a new ad or campaign to the filter choices) and
  // go to the top, where the new leads are.
  const showNewLeads = useCallback(() => { setReloadKey((key) => key + 1); reloadOptions(); window.scrollTo({ top: 0, behavior: "smooth" }); }, [reloadOptions]);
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
      <button className="mvp-gradient-button mvp-gradient-button--delete" type="button" disabled={selectedLeadIds.length === 0 || isDeleting} onClick={() => void deleteSelectedLeads()}>
        <Trash2 size={16} />{isDeleting ? "Deleting..." : selectedLeadIds.length > 0 ? `Delete (${selectedLeadIds.length})` : "Delete"}
      </button>
      <button className="mvp-gradient-button mvp-gradient-button--download" type="button" onClick={() => void download()}>
        <Download size={16} />Download
      </button>
    </>} />
    {error ? <div className="mvp-inline-error">{error}</div> : null}
    <LeadActiveFilters filters={filters} />
    <LeadAlertsNudge />
    {newLeadCount > 0 ? <div className="notice notice--info mvp-new-leads-banner" role="status">
      <BellRing size={18} aria-hidden="true" />
      <div><strong>{newLeadCount > 99 ? "99+" : newLeadCount} new lead{newLeadCount === 1 ? "" : "s"} arrived.</strong></div>
      <div className="notice__action"><button type="button" className="button button--secondary" onClick={showNewLeads}>Show</button></div>
    </div> : null}
    <section className="mvp-table-wrap"><table className="mvp-table"><thead><tr><th aria-hidden="true" /><th className="mvp-lead-profile-cell">Profile</th>{["Lead ID", "Client Name", "Date", "Status", "Label", "Phone", "Page", "Ad Name", "Assigned To"].map((heading) => <th key={heading}>{heading}</th>)}</tr></thead><tbody>
      {loading ? <tr><td className="mvp-empty" colSpan={11}>Loading leads...</td></tr> : null}
      {!loading && leads.length === 0 ? <tr><td className="mvp-empty" colSpan={11}>No leads match these filters.</td></tr> : null}
      {leads.map((lead) => <tr key={lead.id}><td><input type="checkbox" aria-label={`Select ${lead.leadName ?? "Unnamed Lead"}`} checked={selectedLeadIds.includes(lead.id)} onChange={() => toggleLeadSelection(lead.id)} /></td><td className="mvp-lead-profile-cell">
        <button type="button" className="mvp-lead-profile-button" onClick={() => { setDrawerPendingStatus(null); setDrawerLeadId(lead.id); }} aria-label={`Open profile of ${lead.leadName ?? "Unnamed Lead"}`}><UserRound size={20} aria-hidden="true" /><span className="mvp-lead-profile-tip" aria-hidden="true">Click to view the details</span></button>
      </td><td>{lead.leadgenId || "-"}</td><td><span className="mvp-lead-name-cell">
        <span className="mvp-lead-name">{lead.leadName ?? "Unnamed Lead"}{lead.source === "telecaller" ? <span className="mvp-call-in-marker" role="img" aria-label="Added by telecaller" title="Added by telecaller"><PhoneCall size={13} aria-hidden="true" /></span> : null}</span>
        {lead.hasOpenTask === false && !isFinalLeadStatus(lead.status) ? <span className="mvp-no-task-marker" title="No follow-up scheduled">No task</span> : null}
        {lead.hasOpenTask && lead.openTaskTitle ? <span className="mvp-lead-task-title" title={`Task: ${lead.openTaskTitle}`}><ListTodo size={12} aria-hidden="true" /><span>{lead.openTaskTitle}</span></span> : null}
      </span></td><td>{new globalThis.Date(lead.leadDate).toLocaleDateString("en-IN", { timeZone: timezone })}</td><td>
        <RowDropdown ariaLabel={`Change status for ${lead.leadName ?? "Unnamed Lead"}`} value={lead.status} options={LEAD_STATUSES} width={200} tone={statusHighlight(lead.status)}
          open={openRowDropdown === `${lead.id}:status`} onOpenChange={(next) => setOpenRowDropdown(next ? `${lead.id}:status` : null)}
          onChange={(next) => void updateStatus(lead.id, lead.status, next)} prefix={lead.secondStatus && lead.secondStatus !== lead.status ? <SecondStatusTag secondStatus={lead.secondStatus} /> : undefined} />
      </td><td className="mvp-label-cell">
        <RowDropdown ariaLabel={`Change label for ${lead.leadName ?? "Unnamed Lead"}`} value={lead.label} options={LEAD_LABELS} width={140} tone={LABEL_TONES[lead.label]}
          open={openRowDropdown === `${lead.id}:label`} onOpenChange={(next) => setOpenRowDropdown(next ? `${lead.id}:label` : null)}
          onChange={(next) => void updateLabel(lead.id, lead.label, next)} />
        {lead.labelSource === "ai" ? <span className="mvp-label-source mvp-label-source--ai" title="Set by AI">AI</span> : null}
        {lead.labelSource === "telecaller" ? <span className="mvp-label-source mvp-label-source--telecaller" title="Set by a telecaller">Telecaller</span> : null}
      </td><td>{lead.phone ?? "-"}</td><td>{lead.facebookPage}</td><td>{lead.adName}</td><td>
        <AssigneeCell name={lead.assigneeName ?? null} />
      </td></tr>)}
    </tbody></table></section>
    {drawerLead ? <LeadDrawer key={drawerLead.id} lead={drawerLead} initialPendingStatus={drawerPendingStatus ?? undefined} scrollToTimeline={focusedLead?.id === drawerLead.id} timezone={timezone} onClose={closeDrawer} assignees={filters.options.assignees} isOwner={filters.options.isOwner} onAssigneeChange={applyAssignee} onStatusChange={applyStatus} onSecondStatusChange={applySecondStatus} onOpenTaskChange={applyOpenTask} /> : null}
    <button className="mvp-fab-add" type="button" aria-label="Add call-in lead" onClick={() => setIsAddLeadOpen(true)}>
      <Plus size={26} aria-hidden="true" />
      <span className="mvp-fab-add__tip" aria-hidden="true">Add Lead</span>
    </button>
    {isAddLeadOpen ? <AddCallInLeadDialog onClose={closeAddLead} onSaved={handleLeadAdded} /> : null}
  </div>;
}
