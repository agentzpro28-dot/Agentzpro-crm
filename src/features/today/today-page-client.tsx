"use client";

import { CalendarCheck, Check, Flame, Phone, RotateCw, Trophy, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { TaskBell } from "@/components/task-bell";
import { LABEL_TONES } from "@/features/leads/label-tones";
import { LeadDrawer } from "@/features/leads/lead-drawer";
import { LEAD_STAGES, STAGE_DOTS } from "@/features/today/lead-stages";
import { bookVisit, callTomorrow, isVisitTask, mustBookVisitInLead, noAnswer, runSteps, type ActionStep } from "@/features/today/today-actions";
import { clockTime, dayHeading, dueText, quietDays, whyFirst } from "@/features/today/today-format";
import { useToday } from "@/features/today/use-today";
import { VisitDialog } from "@/features/today/visit-dialog";
import type { TodayLead } from "@/lib/server/today-service";
import styles from "./today.module.css";

const DONE_MESSAGE_MS = 5_000;

/** A save that did not finish. It stays until it is retried or closed, also when its lead has left the list. */
interface Failure { leadId: string; name: string; message: string; remaining: ActionStep[] | null; done: string }

const nameOf = (lead: TodayLead) => lead.leadName ?? "Unnamed Lead";

export function TodayPageClient() {
  const { data, error, load } = useToday();
  const [open, setOpen] = useState<TodayLead | null>(null);
  const [visitFor, setVisitFor] = useState<TodayLead | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<Failure[]>([]);
  const [done, setDone] = useState<string | null>(null);
  // Checked before the state is: two clicks in the same moment must still save once.
  const saving = useRef(new Set<string>());

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), DONE_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [done]);

  const save = useCallback(async (lead: { leadId: string; name: string }, steps: ActionStep[], doneText: string, resumed = false) => {
    if (saving.current.has(lead.leadId)) return;
    saving.current.add(lead.leadId);
    setBusy(new Set(saving.current));
    setDone(null);
    const result = await runSteps(steps, resumed);
    // 404 / 409: the lead or its task changed elsewhere, so the same save can never work. The reload shows the new state.
    const changed = result !== null && (result.error.status === 404 || result.error.status === 409);
    setFailures((current) => {
      const others = current.filter((item) => item.leadId !== lead.leadId);
      if (!result) return others;
      return [...others, {
        leadId: lead.leadId, name: lead.name, done: doneText, remaining: changed ? null : result.remaining,
        message: changed ? "This lead was changed elsewhere. The list is up to date now." : result.message,
      }];
    });
    if (!result) setDone(doneText);
    // The buttons stay locked until the list shows the new state, so a slow reload cannot invite a second click.
    await load();
    saving.current.delete(lead.leadId);
    setBusy(new Set(saving.current));
  }, [load]);

  // Stable on purpose: the drawer and the dialog move the focus whenever they are given a new close handler.
  const closeVisit = useCallback(() => setVisitFor(null), []);
  const closeLead = useCallback(() => { setOpen(null); void load(); }, [load]);
  const timezone = data?.timezone ?? "Asia/Kolkata";

  const actions = (lead: TodayLead, main: boolean) => {
    const locked = busy.has(lead.leadId) || failures.some((item) => item.leadId === lead.leadId && item.remaining);
    const name = nameOf(lead);
    const target = { leadId: lead.leadId, name };
    const visit = isVisitTask(lead);
    return <div className={styles.actions}>
      {lead.phone ? <a className={styles.call} href={`tel:${lead.phone}`} aria-label={`Call ${name}`}><Phone size={18} aria-hidden="true" />Call</a> : null}
      <button type="button" disabled={locked} aria-label={`Visit booked: ${name}`}
        onClick={() => (mustBookVisitInLead(lead) ? setOpen(lead) : setVisitFor(lead))}>{visit ? "New visit time" : "Visit booked"}</button>
      {visit ? null : <>
        <button type="button" disabled={locked} aria-label={`Call tomorrow: ${name}`}
          onClick={() => void save(target, callTomorrow(lead, timezone), `${name}: call moved to tomorrow, 10:00 AM.`)}>Call tomorrow</button>
        <button type="button" disabled={locked} aria-label={`No answer: ${name}`}
          onClick={() => void save(target, noAnswer(lead, timezone), `${name}: next call tomorrow, 6:00 PM.`)}>No answer</button>
      </>}
      {main ? <button type="button" onClick={() => setOpen(lead)}>Open lead</button> : null}
    </div>;
  };

  const owner = (lead: TodayLead) => (data?.isOwner ? <span className={styles.owner}>{lead.ownerName ?? "Unassigned"}</span> : null);
  const [first, ...rest] = data?.calls ?? [];

  return <div className={`mvp-leads ${styles.page}`}>
    <header className="mvp-page-header">
      <div><h1>Today</h1><p>{data ? dayHeading(timezone) : "Who to call next, in the right order."}</p></div>
      <TaskBell />
    </header>

    {error ? <div className="mvp-inline-error" role="alert"><span>{error}</span><button type="button" onClick={() => void load()}><RotateCw size={14} aria-hidden="true" /> Try again</button></div> : null}
    {failures.map((item) => <div className="mvp-inline-error" role="alert" key={item.leadId}>
      <span><strong>{item.name}:</strong> {item.message}</span>
      <span className={styles.failureButtons}>
        {item.remaining ? <button type="button" disabled={busy.has(item.leadId)} onClick={() => void save(item, item.remaining!, item.done, true)}>{busy.has(item.leadId) ? "Saving..." : "Try again"}</button> : null}
        <button type="button" aria-label={`Close the message about ${item.name}`} onClick={() => setFailures((current) => current.filter((other) => other !== item))}><X size={14} aria-hidden="true" /></button>
      </span>
    </div>)}

    {!data ? (error ? null : <Loading />) : <>
      <section className={styles.numbers} aria-label="Numbers">
        <Tile icon={<Phone size={20} aria-hidden="true" />} value={data.callsTotal} label="Calls to make" />
        <Tile icon={<CalendarCheck size={20} aria-hidden="true" />} value={data.visitsTotal} label="Site visits today" />
        <Tile icon={<Flame size={20} aria-hidden="true" />} value={data.hotOpen} label="Hot leads" />
        <Tile icon={<Trophy size={20} aria-hidden="true" />} value={data.sales} label="Sales" />
      </section>
      <div className={styles.columns}>
        <div className={styles.column}>
          {first ? <section className={styles.main} aria-labelledby="today-first">
            <div className={styles.mainTop}><h2 id="today-first">Call first</h2><span className={styles.mainDue}>{dueText(first, timezone)}</span></div>
            <button type="button" className={styles.mainName} onClick={() => setOpen(first)}>{nameOf(first)}</button>
            <p className={styles.mainPhone}>{first.phone ?? "No phone number"}</p>
            <Tags lead={first} />
            <p className={styles.why}>{whyFirst(first)}</p>
            <p className={styles.mainMeta}>{first.task ? <span>{first.task.title}</span> : <span>First call</span>}{owner(first)}</p>
            {actions(first, true)}
          </section> : <section className={styles.empty}>
            <span aria-hidden="true"><Check size={24} /></span>
            <h2>All calls done.</h2><p>New hot leads will show up here first.</p>
          </section>}
          {rest.length > 0 ? <section className={styles.card}>
            <h2 className={styles.heading}>Then call</h2>
            <ul className={styles.list}>{rest.map((lead) => <li key={lead.leadId} data-late={lead.daysLate > 0 || undefined}>
              <div className={styles.rowTop}>
                <button type="button" className={styles.name} onClick={() => setOpen(lead)}>{nameOf(lead)}</button>
                <span className={lead.daysLate > 0 ? styles.late : styles.due}>{dueText(lead, timezone)}</span>
              </div>
              <Tags lead={lead} />
              <p className={styles.meta}><span>{lead.phone ?? "No phone number"}</span><span>{lead.task?.title ?? "First call"}</span>{owner(lead)}</p>
              {actions(lead, false)}
            </li>)}</ul>
            {data.callsTotal > data.calls.length ? <p className={styles.more}>Showing the first {data.calls.length} of {data.callsTotal} calls.</p> : null}
          </section> : null}
        </div>
        <div className={styles.column}>
          <section className={`${styles.card} ${styles.visits}`}>
            <h2 className={styles.heading}>Site visits today</h2>
            {data.visits.length === 0 ? <p className={styles.none}>No visits planned for today.</p> : <ul className={styles.list}>{data.visits.map((lead) => <li key={lead.leadId}>
              <div className={styles.rowTop}>
                <button type="button" className={styles.name} onClick={() => setOpen(lead)}>{nameOf(lead)}</button>
                <strong className={styles.time}>{lead.task ? clockTime(lead.task.dueAt, timezone) : ""}</strong>
              </div>
              <Tags lead={lead} />
              <p className={styles.meta}><span>{lead.phone ?? "No phone number"}</span>{owner(lead)}</p>
            </li>)}</ul>}
            {data.visitsTotal > data.visits.length ? <p className={styles.more}>Showing the first {data.visits.length} of {data.visitsTotal} visits.</p> : null}
          </section>
          <section className={`${styles.card} ${styles.cold}`}>
            <h2 className={styles.heading}>Going cold</h2>
            {data.cold.length === 0 ? <p className={styles.none}>No lead has been quiet for more than 4 days.</p> : <>
              <p className={styles.none}>{data.coldTotal === 1 ? "1 lead" : `${data.coldTotal} leads`} with no activity for more than 4 days.{data.coldTotal > data.cold.length ? " The strongest:" : ""}</p>
              <ul className={styles.list}>{data.cold.map((lead) => <li key={lead.leadId}>
                <div className={styles.rowTop}>
                  <button type="button" className={styles.name} onClick={() => setOpen(lead)}>{nameOf(lead)}</button>
                  <span className={styles.late}>{quietDays(lead)}</span>
                </div>
                <Tags lead={lead} />
                <p className={styles.meta}><span>{lead.phone ?? "No phone number"}</span>{owner(lead)}</p>
              </li>)}</ul>
            </>}
          </section>
        </div>
      </div>
    </>}

    <div role="status" className={styles.status}>{done ? <div className={styles.toast}><Check size={18} aria-hidden="true" /><span>{done}</span>
      <button type="button" aria-label="Close message" onClick={() => setDone(null)}><X size={16} aria-hidden="true" /></button></div> : null}</div>

    {visitFor ? <VisitDialog leadName={nameOf(visitFor)} timezone={timezone} onClose={closeVisit} onSave={(due) => {
      setVisitFor(null);
      void save({ leadId: visitFor.leadId, name: nameOf(visitFor) }, bookVisit(visitFor, due), `${nameOf(visitFor)}: site visit saved.`);
    }} /> : null}
    {open ? <LeadDrawer key={open.leadId} timezone={timezone} onClose={closeLead}
      lead={{
        id: open.leadId, leadName: open.leadName, phone: open.phone, email: open.email, facebookPage: open.facebookPage ?? "", adName: open.adName ?? "",
        status: open.status, label: open.label, assignedUserId: open.assignedUserId, assigneeName: open.ownerName,
      }}
      onStatusChange={(_id, status) => { setOpen((current) => (current ? { ...current, status } : current)); void load(); }} onOpenTaskChange={() => void load()} /> : null}
  </div>;
}

function Tags({ lead }: { lead: TodayLead }) {
  const stage = LEAD_STAGES[lead.status];
  return <div className={styles.tags}>
    <span className={`mvp-pill mvp-pill--${LABEL_TONES[lead.label]}`}>{lead.label}</span>
    <span className={styles.tag}><i style={{ background: STAGE_DOTS[stage] }} aria-hidden="true" />{lead.status}</span>
    <span className={styles.stage}>{stage}</span>
  </div>;
}

function Tile({ icon, value, label }: { icon: ReactNode; value: number; label: string }) {
  return <div className={styles.tile}><span className={styles.tileIcon}>{icon}</span><div><strong>{value}</strong><span>{label}</span></div></div>;
}

function Loading() {
  return <div role="status" aria-label="Loading today's list">
    <div className={styles.numbers}>{[0, 1, 2, 3].map((item) => <div key={item} className={`${styles.placeholder} ${styles.placeholderTile}`} />)}</div>
    <div className={styles.columns}><div className={`${styles.placeholder} ${styles.placeholderMain}`} /><div className={`${styles.placeholder} ${styles.placeholderMain}`} /></div>
  </div>;
}
