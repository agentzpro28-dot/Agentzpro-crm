"use client";

import { ChevronLeft, ChevronRight, RotateCw } from "lucide-react";
import { useCallback, useState, type DragEvent } from "react";
import { TaskBell } from "@/components/task-bell";
import { LABEL_TONES } from "@/features/leads/label-tones";
import { budgetOf, formatRupees } from "@/features/leads/lead-details";
import { LeadDrawer } from "@/features/leads/lead-drawer";
import { INITIAL_LEAD_STATUS, type LeadStatus } from "@/features/leads/lead-options";
import { ALL_STAGES, BOARD_STAGES, COLUMN_MAX, COLUMN_PAGE, NEXT_STEP, STAGE_ENTRY, nextStatus, previousStatus } from "@/features/pipeline/pipeline-stages";
import { SaleDialog } from "@/features/pipeline/sale-dialog";
import { usePipeline } from "@/features/pipeline/use-pipeline";
import { LEAD_STAGES, STAGE_DOTS, type LeadStage } from "@/features/today/lead-stages";
import type { PipelineCard, PipelineRequest } from "@/lib/server/pipeline-service";
import styles from "./pipeline.module.css";

const nameOf = (card: PipelineCard) => card.leadName ?? "Unnamed Lead";

export function PipelinePageClient() {
  const [includeLost, setIncludeLost] = useState(false);
  const [limits, setLimits] = useState<PipelineRequest["limits"]>({});
  const { data, error, load, hold } = usePipeline({ includeLost, limits });
  const [open, setOpen] = useState<{ card: PipelineCard; pending?: LeadStatus } | null>(null);
  const [sale, setSale] = useState<PipelineCard | null>(null);
  const [dragged, setDragged] = useState<PipelineCard | null>(null);
  const [over, setOver] = useState<LeadStage | null>(null);

  // Stable on purpose: the drawer and the dialog move the focus whenever they are given a new close handler.
  const closeSale = useCallback(() => setSale(null), []);
  const closeLead = useCallback(() => { setOpen(null); void load(); }, [load]);

  /** Saves nothing: it opens the lead with the new status picked, and that is saved with a task or a note. */
  function move(card: PipelineCard, status: LeadStatus | null) {
    if (!status) return;
    if (LEAD_STAGES[status] === "Won") setSale(card);
    else setOpen({ card, pending: status });
  }

  function endDrag() {
    setDragged(null);
    setOver(null);
    hold(false);
  }

  function drop(event: DragEvent, stage: LeadStage) {
    event.preventDefault();
    const card = dragged;
    endDrag();
    if (card && LEAD_STAGES[card.status] !== stage) move(card, STAGE_ENTRY[stage]);
  }

  const stages: readonly LeadStage[] = includeLost && data?.withLost ? ALL_STAGES : BOARD_STAGES;
  const openValue = BOARD_STAGES.reduce((total, stage) => total + (stage === "Won" ? 0 : data?.columns[stage]?.budget ?? 0), 0);

  return <div className={`mvp-leads ${styles.page}`}>
    <header className="mvp-page-header">
      <div><h1>Pipeline</h1><p>See the next step for every buyer.</p></div>
      <TaskBell />
    </header>
    <div className={styles.bar}>
      <label className={styles.lost}><input type="checkbox" checked={includeLost} onChange={(event) => setIncludeLost(event.target.checked)} />Show lost</label>
      {data ? <strong>{formatRupees(openValue)} open</strong> : null}
    </div>

    {error ? <div className="mvp-inline-error" role="alert"><span>{error}</span><button type="button" onClick={() => void load()}><RotateCw size={14} aria-hidden="true" /> Try again</button></div> : null}

    {!data ? (error ? null : <div role="status" aria-label="Loading the pipeline" className={styles.board}>
      {BOARD_STAGES.map((stage) => <div key={stage} className={styles.placeholder} />)}
    </div>) : <div className={styles.board}>
      {stages.map((stage) => {
        const column = data.columns[stage] ?? { count: 0, budget: 0, cards: [] };
        return <section key={stage} className={styles.column} data-stage={stage} data-over={(dragged && over === stage) || undefined} aria-label={stage}
          onDragOver={(event) => { if (!dragged) return; event.preventDefault(); if (over !== stage) setOver(stage); }} onDrop={(event) => drop(event, stage)}>
          <div className={styles.panel}>
            <h2><span>{stage}</span><span>{column.count}</span></h2>
            <p className={styles.sum}>{formatRupees(column.budget)}</p>
            {column.cards.length === 0 ? <p className={styles.empty}>No leads here</p> : <ul className={styles.cards}>
              {column.cards.map((card) => <Card key={card.leadId} card={card} stage={stage} dragging={dragged?.leadId === card.leadId}
                onOpen={() => setOpen({ card })} onMove={(status) => move(card, status)} onDragStart={() => { hold(true); setDragged(card); }} onDragEnd={endDrag} />)}
            </ul>}
            {column.count > column.cards.length && column.cards.length > 0 ? (column.cards.length < COLUMN_MAX
              ? <button type="button" className={styles.more} aria-label={`Show more in ${stage}`}
                onClick={() => setLimits((current) => ({ ...current, [stage]: Math.min((current[stage] ?? COLUMN_PAGE) + COLUMN_PAGE, COLUMN_MAX) }))}>Show more</button>
              : <p className={styles.empty}>Showing the first {COLUMN_MAX}. Find the others on the Leads page.</p>) : null}
          </div>
        </section>;
      })}
    </div>}

    {sale ? <SaleDialog leadName={nameOf(sale)} onClose={closeSale} onConfirm={() => { setSale(null); setOpen({ card: sale, pending: STAGE_ENTRY.Won }); }} /> : null}
    {open ? <LeadDrawer key={open.card.leadId} timezone={data?.timezone ?? "Asia/Kolkata"} onClose={closeLead} initialPendingStatus={open.pending}
      lead={{
        id: open.card.leadId, leadName: open.card.leadName, phone: open.card.phone, email: open.card.email, facebookPage: open.card.facebookPage ?? "", adName: open.card.adName ?? "",
        status: open.card.status, label: open.card.label, assignedUserId: open.card.assignedUserId, assigneeName: open.card.ownerName,
      }}
      onStatusChange={(_id, status) => { setOpen((current) => (current ? { ...current, card: { ...current.card, status } } : current)); void load(); }}
      onOpenTaskChange={() => undefined} /> : null}
  </div>;
}

/** "Sold" and "Not Interested" are only shown here: the lead's saved label stays as it is. */
function labelOf(card: PipelineCard, stage: LeadStage): { text: string; tone: string } {
  if (stage === "Won") return { text: "Sold", tone: "sold" };
  if (stage === "Lost") return { text: "Not Interested", tone: LABEL_TONES["Not Interested"] };
  return { text: card.label, tone: LABEL_TONES[card.label] };
}

function Card({ card, stage, dragging, onOpen, onMove, onDragStart, onDragEnd }: {
  card: PipelineCard; stage: LeadStage; dragging: boolean; onOpen: () => void; onMove: (status: LeadStatus | null) => void; onDragStart: () => void; onDragEnd: () => void;
}) {
  const label = labelOf(card, stage);
  const budget = budgetOf(card);
  const back = previousStatus(card.status);
  const forward = nextStatus(card.status);
  return <li className={styles.card} draggable data-dragging={dragging || undefined} onDragEnd={onDragEnd}
    onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", nameOf(card)); onDragStart(); }}>
    <div className={styles.head}>
      <button type="button" className={styles.name} title={nameOf(card)} onClick={onOpen}>{nameOf(card)}</button>
      <span className={`mvp-pill mvp-pill--${label.tone} ${styles.label}`}>{label.text}</span>
    </div>
    <p className={styles.need}><span>{card.need ?? "Need not added"}</span><span>{budget === null ? "Budget not added" : formatRupees(budget)}</span></p>
    <span className={styles.status} data-new={card.status === INITIAL_LEAD_STATUS || undefined}><i style={{ background: STAGE_DOTS[stage] }} aria-hidden="true" />{card.status}</span>
    <p className={styles.next}><strong>Next:</strong> {NEXT_STEP[card.status]}</p>
    <div className={styles.arrows}>
      <button type="button" disabled={!back} aria-label={`Move ${nameOf(card)} back${back ? ` to ${back}` : ""}`} onClick={() => onMove(back)}><ChevronLeft size={20} aria-hidden="true" /></button>
      <button type="button" disabled={!forward} aria-label={`Move ${nameOf(card)} forward${forward ? ` to ${forward}` : ""}`} onClick={() => onMove(forward)}><ChevronRight size={20} aria-hidden="true" /></button>
    </div>
  </li>;
}
