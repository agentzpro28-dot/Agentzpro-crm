"use client";

import { Check, Phone, RotateCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { TaskBell } from "@/components/task-bell";
import { LABEL_TONES } from "@/features/leads/label-tones";
import { budgetOf, formatRupees } from "@/features/leads/lead-details";
import { LeadDrawer } from "@/features/leads/lead-drawer";
import { NextStepDialog } from "@/features/site-visits/next-step-dialog";
import { PickupBox } from "@/features/site-visits/pickup-box";
import { saveSiteVisit, useSiteVisits } from "@/features/site-visits/use-site-visits";
import { canGiveFeedback, visitWhen } from "@/features/site-visits/visit-format";
import { FEEDBACK_LABELS, FEEDBACK_RESULTS, LIST_MAX, LIST_PAGE, needsNextStep, type VisitList, type VisitResult } from "@/features/site-visits/visit-options";
import { LEAD_STAGES, STAGE_DOTS } from "@/features/today/lead-stages";
import { VisitDialog } from "@/features/today/visit-dialog";
import type { PlannedVisit, SiteVisitChange, SiteVisitRow, VisitLimits } from "@/lib/server/site-visit-service";
import styles from "./site-visits.module.css";

const DONE_MESSAGE_MS = 5_000;
const NOT_SUITABLE_STEPS = [{ title: "Call Back", label: "Call back" }, { title: "Follow Up", label: "Follow up" }, { title: "Site Visit", label: "New site visit" }];
const NO_SHOW_STEPS = [{ title: "Site Visit", label: "New site visit" }, { title: "Call Back", label: "Call back" }];

type Dialog = { kind: "date"; row: SiteVisitRow } | { kind: "next"; row: SiteVisitRow; visit: PlannedVisit; result: VisitResult };

const nameOf = (row: SiteVisitRow) => row.leadName ?? "Unnamed Lead";

export function SiteVisitsPageClient() {
  const [limits, setLimits] = useState<VisitLimits>({});
  const { data, error, load } = useSiteVisits(limits);
  const [open, setOpen] = useState<SiteVisitRow | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<{ leadId: string; name: string; message: string }[]>([]);
  const [done, setDone] = useState<string | null>(null);
  // Checked before the state is: two clicks in the same moment must still save once.
  const saving = useRef(new Set<string>());

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), DONE_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [done]);

  const save = useCallback(async (row: SiteVisitRow, change: SiteVisitChange, doneText: string): Promise<boolean> => {
    if (saving.current.has(row.leadId)) return false;
    saving.current.add(row.leadId);
    setBusy(new Set(saving.current));
    setDone(null);
    const outcome = await saveSiteVisit(row.leadId, change);
    setFailures((current) => {
      const others = current.filter((item) => item.leadId !== row.leadId);
      return outcome.ok ? others : [...others, { leadId: row.leadId, name: nameOf(row), message: outcome.message }];
    });
    if (outcome.ok) setDone(`${nameOf(row)}: ${doneText}`);
    // The buttons stay locked until the page shows the new state, so a slow reload cannot invite a second click.
    await load();
    saving.current.delete(row.leadId);
    setBusy(new Set(saving.current));
    return outcome.ok;
  }, [load]);

  // Stable on purpose: the drawer and the dialogs move the focus whenever they are given a new close handler.
  const closeDialog = useCallback(() => setDialog(null), []);
  const closeLead = useCallback(() => { setOpen(null); void load(); }, [load]);
  const timezone = data?.timezone ?? "Asia/Kolkata";

  function giveResult(row: SiteVisitRow, visit: PlannedVisit, result: VisitResult) {
    if (needsNextStep(result)) { setDialog({ kind: "next", row, visit, result }); return; }
    void save(row, { action: "result", taskId: visit.taskId, result }, "feedback saved. Next call tomorrow, 11:00 AM.");
  }

  const person = (row: SiteVisitRow, when?: string) => <>
    <div className={styles.top}>
      <button type="button" className={styles.name} onClick={() => setOpen(row)}>{nameOf(row)}</button>
      {when ? <strong className={styles.when}>{when}</strong> : null}
    </div>
    <p className={styles.need}>{row.need ?? "Need not added"}, {budgetOf(row) === null ? "budget not added" : formatRupees(budgetOf(row)!)}</p>
    <div className={styles.tags}>
      <span className={`mvp-pill mvp-pill--${LABEL_TONES[row.label]}`}>{row.label}</span>
      <span className={styles.tag}><i style={{ background: STAGE_DOTS[LEAD_STAGES[row.status]] }} aria-hidden="true" />{row.status}</span>
      <span className={styles.stage}>{LEAD_STAGES[row.status]}</span>
      {data?.isOwner ? <span className={styles.stage}>Owner: {row.ownerName ?? "Unassigned"}</span> : null}
    </div>
  </>;

  const call = (row: SiteVisitRow) => (row.phone
    ? <a className={styles.call} href={`tel:${row.phone}`} aria-label={`Call ${nameOf(row)}`}><Phone size={18} aria-hidden="true" />Call</a>
    : <span className={styles.stage}>No phone number</span>);

  const visitCard = (row: SiteVisitRow) => {
    const visit = row.visit;
    if (!visit) return null;
    const locked = busy.has(row.leadId);
    // Marked done elsewhere = it happened, also when that was before its planned day.
    const ready = !visit.open || canGiveFeedback(visit.dueAt, timezone);
    return <li key={visit.taskId}>
      {person(row, visitWhen(visit.dueAt, timezone))}
      {visit.open ? <PickupBox pickup={visit} disabled={locked} onSave={({ pickupType, driverName, driverPhone, pickupTime, pickupPlace }) =>
        save(row, { action: "pickup", taskId: visit.taskId, pickup: { pickupType, driverName, driverPhone, pickupTime, pickupPlace } }, "pickup saved.")} />
        : <p className={styles.hint}>Marked done in Tasks. Only the feedback is missing.</p>}
      <div className={styles.actions}>
        {call(row)}
        {visit.open ? <button type="button" disabled={locked} aria-label={`Reschedule ${nameOf(row)}`} onClick={() => setDialog({ kind: "date", row })}>Reschedule</button> : null}
        {ready ? <button type="button" disabled={locked} aria-label={`Did not come: ${nameOf(row)}`} onClick={() => giveResult(row, visit, "no_show")}>Did not come</button> : null}
      </div>
      <div className={styles.feedback} role="group" aria-label={`How was the visit? ${nameOf(row)}`}>
        <h3>How was the visit?</h3>
        {ready ? <>
          {visit.open && visit.repeats ? <p className={styles.hint}>This visit repeats. Saving a result ends the repeat.</p> : null}
          <div className={styles.actions}>{FEEDBACK_RESULTS.map((result) =>
            <button key={result} type="button" disabled={locked} onClick={() => giveResult(row, visit, result)}>{FEEDBACK_LABELS[result]}</button>)}</div>
        </> : <p className={styles.hint}>Opens on the day of the visit.</p>}
      </div>
    </li>;
  };

  const section = (list: VisitList, title: string, rows: ReactNode, empty?: string) => {
    if (!data || (data[list].length === 0 && !empty)) return null;
    const total = data.totals[list];
    const shown = data[list].length;
    return <section className={styles.section} data-list={list} aria-label={title}>
      <h2 className={styles.heading}>{title} <span>{total}</span></h2>
      {shown === 0 ? <p className={styles.empty}>{empty}</p> : <ul className={styles.list}>{rows}</ul>}
      {total > shown && shown > 0 ? (shown < LIST_MAX
        ? <button type="button" className={styles.more} aria-label={`Show more: ${title}`}
          onClick={() => setLimits((current) => ({ ...current, [list]: Math.min((current[list] ?? LIST_PAGE) + LIST_PAGE, LIST_MAX) }))}>Show more</button>
        : <p className={styles.empty}>Showing the first {LIST_MAX}.</p>) : null}
    </section>;
  };

  return <div className={`mvp-leads ${styles.page}`}>
    <header className="mvp-page-header">
      <div><h1>Site visits</h1><p>{data ? `${data.totals.open} planned, ${data.totals.today} today` : "Planned visits and feedback"}</p></div>
      <TaskBell />
    </header>

    {error ? <div className="mvp-inline-error" role="alert"><span>{error}</span><button type="button" onClick={() => void load()}><RotateCw size={14} aria-hidden="true" /> Try again</button></div> : null}
    {failures.map((item) => <div className="mvp-inline-error" role="alert" key={item.leadId}>
      <span><strong>{item.name}:</strong> {item.message}</span>
      <button type="button" aria-label={`Close the message about ${item.name}`} onClick={() => setFailures((current) => current.filter((other) => other !== item))}><X size={14} aria-hidden="true" /></button>
    </div>)}

    {!data ? (error ? null : <div role="status" aria-label="Loading site visits" className={styles.sections}>
      {[0, 1].map((item) => <div key={item} className={styles.placeholder} />)}
    </div>) : <div className={styles.sections}>
      {section("waiting", "Waiting for feedback", data.waiting.map(visitCard))}
      {section("planned", "Planned visits", data.planned.map(visitCard), "No visits planned.")}
      {section("undated", "No date yet", data.undated.map((row) => <li key={row.leadId}>
        {person(row)}
        {row.nextTask ? <p className={styles.hint}>Open task: {row.nextTask.title}, {visitWhen(row.nextTask.dueAt, timezone)}{row.nextTask.repeats ? "" : ". It is marked done when you set a date."}</p> : null}
        <div className={styles.actions}>
          {call(row)}
          {row.nextTask?.repeats
            ? <button type="button" onClick={() => setOpen(row)}>Open lead</button>
            : <button type="button" disabled={busy.has(row.leadId)} aria-label={`Set date: ${nameOf(row)}`} onClick={() => setDialog({ kind: "date", row })}>Set date</button>}
        </div>
      </li>))}
      {section("feedback", "Feedback received", data.feedback.map((row) => <li key={row.visit?.taskId ?? row.leadId} className={styles.answer}>
        <div>{person(row)}</div>
        <p><strong>{row.result ? FEEDBACK_LABELS[row.result] : ""}.</strong> {row.nextTask ? `Next: ${row.nextTask.title}, ${visitWhen(row.nextTask.dueAt, timezone)}` : "No next step"}</p>
      </li>))}
    </div>}

    <div role="status" className={styles.status}>{done ? <div className={styles.toast}><Check size={18} aria-hidden="true" /><span>{done}</span>
      <button type="button" aria-label="Close message" onClick={() => setDone(null)}><X size={16} aria-hidden="true" /></button></div> : null}</div>

    {dialog?.kind === "date" ? <VisitDialog leadName={nameOf(dialog.row)} timezone={timezone} onClose={closeDialog} onSave={(due) => {
      setDialog(null);
      const { row } = dialog;
      void save(row, row.visit ? { action: "reschedule", taskId: row.visit.taskId, due } : { action: "set_date", due }, "visit date saved.");
    }} /> : null}
    {dialog?.kind === "next" ? <NextStepDialog timezone={timezone} onClose={closeDialog}
      heading={dialog.result === "no_show" ? `${nameOf(dialog.row)} did not come` : `Not suitable for ${nameOf(dialog.row)}`}
      choices={dialog.result === "no_show" ? NO_SHOW_STEPS : NOT_SUITABLE_STEPS}
      onSave={(next) => { setDialog(null); void save(dialog.row, { action: "result", taskId: dialog.visit.taskId, result: dialog.result, next }, "saved with the next step."); }} /> : null}
    {open ? <LeadDrawer key={open.leadId} timezone={timezone} onClose={closeLead}
      lead={{
        id: open.leadId, leadName: open.leadName, phone: open.phone, email: open.email, facebookPage: open.facebookPage ?? "", adName: open.adName ?? "",
        status: open.status, label: open.label, assignedUserId: open.assignedUserId, assigneeName: open.ownerName,
      }}
      onStatusChange={(_id, status) => { setOpen((current) => (current ? { ...current, status } : current)); void load(); }} onOpenTaskChange={() => undefined} /> : null}
  </div>;
}
