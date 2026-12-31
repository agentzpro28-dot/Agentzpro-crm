"use client";

import { Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { NoteSummary } from "@/features/leads/ai-assist";
import type { LeadTaskState } from "@/features/leads/lead-drawer";
import { NOTE_MAX_LENGTH, TASK_DESCRIPTION_MAX_LENGTH, TASK_TITLE_PRESETS, type LeadStatus } from "@/features/leads/lead-options";
import { LeadRequestError, createTask, fetchOpenTask, todayIn, updateTask } from "@/features/leads/lead-task-client";
import { OptionPicker } from "@/features/leads/option-picker";
import { DUE_IN_PAST_MESSAGE, isDueChoice, isNotFuture, zonedDateTime } from "@/features/leads/task-schedule";
import { TimeField } from "@/features/leads/time-field";
import { readError } from "@/features/leads/use-lead-filters";
import type { LeadTask } from "@/lib/server/lead-timeline-service";

const NOTE_ERROR = "The note could not be saved.";
const SUMMARY_ERROR = "The note could not be summarised.";
const TITLE_OPTIONS = TASK_TITLE_PRESETS.map((preset) => ({ value: preset, label: preset }));

/** The AI's suggestion as the person is editing it. "" = not picked. */
interface Suggestion { points: string; title: string; date: string; time: string }

const messageOf = (cause: unknown, fallback: string) => (cause instanceof Error && !(cause instanceof TypeError) ? cause.message : fallback);

/**
 * A new note, saved exactly as typed. "Summarise" asks the AI for the key points and the next step; the person checks
 * them, and "Save and set it" adds the task first and then the note, so a permanent note is never written twice.
 */
export function LeadNoteForm({ leadId, timezone, tasks, locked, pendingStatus, onTaskCreated, onSaved }: {
  leadId: string; timezone: string; tasks: LeadTaskState;
  /** No task can be added while the lead is New Lead (step 1 comes first). */
  locked: boolean;
  /** The unsaved status choice, saved with the task. */
  pendingStatus: LeadStatus | null;
  onTaskCreated: (savedStatus: LeadStatus | null) => void;
  onSaved: () => Promise<void>;
}) {
  const noteId = useId();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  // Counts up whenever the note changes or the drawer closes; an AI reply is used only when its number is still current.
  const turn = useRef(0);
  useEffect(() => () => { turn.current += 1; }, []);

  function dropReading() { turn.current += 1; setReading(false); }

  async function summarise() {
    const mine = ++turn.current;
    setReading(true); setError(null); setSuggestion(null);
    try {
      const response = await fetch(`/api/leads/${leadId}/note-summary`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: body.trim() }) });
      if (!response.ok) throw new Error(await readError(response, SUMMARY_ERROR));
      const read = await response.json() as NoteSummary;
      if (mine !== turn.current) return;
      setSuggestion({ points: read.keyPoints.join("\n"), title: read.title ?? "", date: read.dueDate ?? "", time: read.dueTime ?? "" });
    } catch (cause) {
      if (mine === turn.current) setError(messageOf(cause, SUMMARY_ERROR));
    } finally {
      if (mine === turn.current) setReading(false);
    }
  }

  async function saveNote() {
    const response = await fetch(`/api/leads/${leadId}/notes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: body.trim() }) });
    if (!response.ok) throw new Error(await readError(response, NOTE_ERROR));
    setBody("");
    setSuggestion(null);
    try {
      await onSaved();
    } catch (cause) {
      // The note itself is in; only what follows it (a picked status) failed.
      throw new Error(messageOf(cause, "Saved, but the status was not updated."));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !body.trim()) return;
    dropReading();
    setBusy(true); setError(null);
    try {
      await saveNote();
    } catch (cause) {
      setError(messageOf(cause, NOTE_ERROR));
    } finally {
      setBusy(false);
    }
  }

  function showOpenTask(task: LeadTask | null) {
    tasks.setOpenTask(task);
    tasks.report(task !== null, task?.title ?? null);
  }

  /** Adds the suggested task, after completing the current one. False when it was not added; the reason is then on screen. */
  async function addTask(next: Suggestion): Promise<boolean> {
    let completed = false;
    try {
      if (tasks.openTask) {
        await updateTask(leadId, tasks.openTask.id, { action: "complete" }, "The current task could not be completed.");
        completed = true;
        showOpenTask(null);
        tasks.setJustClosed(true);
        tasks.onChanged();
      }
      const created = await createTask(leadId, { title: next.title, description: next.points.trim() || null, dueDate: next.date, dueTime: next.time, ...(pendingStatus ? { status: pendingStatus } : {}) });
      showOpenTask(created);
      tasks.setJustClosed(false);
      onTaskCreated(pendingStatus);
      tasks.onChanged();
      return true;
    } catch (cause) {
      const reason = messageOf(cause, "The connection was lost.");
      const refused = cause instanceof LeadRequestError && cause.status < 500 && cause.status !== 409;
      // The task may exist all the same (added, then the status or the reply failed) or have changed elsewhere: look.
      const now = refused ? undefined : await fetchOpenTask(leadId).catch(() => undefined);
      if (now !== undefined) {
        showOpenTask(now);
        tasks.onChanged();
        if (now?.title === next.title && new Date(now.dueAt).getTime() === zonedDateTime(next.date, next.time, timezone).getTime()) {
          tasks.setJustClosed(false);
          setSuggestion(null);
          setError(`The task was added. Press Save note to save the note. ${reason}`);
          return false;
        }
      }
      setError(completed ? `The current task was completed, but the new one was not added. ${reason}` : reason);
      return false;
    }
  }

  async function saveAndSet() {
    if (!suggestion || busy || !ready) return;
    if (isNotFuture(zonedDateTime(suggestion.date, suggestion.time, timezone))) { setError(DUE_IN_PAST_MESSAGE); return; }
    setBusy(true); setError(null);
    try {
      if (!await addTask(suggestion)) return;
      // The task is in. From here only the note is left, so a retry can never add the task again.
      setSuggestion(null);
      try {
        await saveNote();
      } catch (cause) {
        setError(`The task was added, but the note was not saved. Press Save note to try again. ${messageOf(cause, NOTE_ERROR)}`);
      }
    } finally {
      setBusy(false);
    }
  }

  const { openTask } = tasks;
  // A repeating task opens its next turn when completed, and a visit is closed with its result on the Site visits page.
  const mustFinishFirst = openTask ? openTask.repeatRule !== "none" || openTask.title.trim().toLowerCase() === "site visit" : false;
  const blocked = locked ? "Do step 1 first: change the status above."
    : openTask === undefined ? (tasks.loadError ? "The current task could not be loaded." : "Loading task...")
      : mustFinishFirst ? `Finish the open task "${openTask?.title}" first, or save only the note.` : null;
  const ready = suggestion !== null && !blocked && body.trim() !== "" && suggestion.title !== "" && isDueChoice(suggestion.date, suggestion.time);

  return <form className="mvp-note-form" onSubmit={(event) => void submit(event)}>
    <label htmlFor={noteId} className="mvp-lead-drawer__section-title">Add a note</label>
    {error ? <div className="mvp-inline-error" role="alert">{error}</div> : null}
    <textarea id={noteId} className="mvp-settings-input mvp-lead-drawer__textarea" rows={3} maxLength={NOTE_MAX_LENGTH} value={body} readOnly={busy}
      onChange={(event) => { dropReading(); setBody(event.target.value); }} placeholder="What did the customer say?" />
    <div className="mvp-note-form__footer">
      <span className="mvp-note-form__count">{body.length}/{NOTE_MAX_LENGTH}</span>
      <div className="mvp-note-form__buttons">
        <button type="button" className="mvp-task-button mvp-ai-button" disabled={busy || reading || !body.trim()} onClick={() => void summarise()}><Sparkles size={15} aria-hidden="true" />{reading ? "Reading..." : "Summarise"}</button>
        <button type="submit" className="mvp-task-button mvp-task-button--primary" disabled={busy || !body.trim()}>{busy ? "Saving..." : "Save note"}</button>
      </div>
    </div>
    {suggestion ? <SummaryBox suggestion={suggestion} today={todayIn(timezone)} busy={busy} blocked={blocked} ready={ready} action={openTask ? "Complete current task and set this one" : "Save and set it"}
      onChange={(change) => { setError(null); setSuggestion({ ...suggestion, ...change }); }} onDismiss={() => setSuggestion(null)} onSave={() => void saveAndSet()} /> : null}
    <p className="mvp-note-form__hint">Notes can&apos;t be edited or deleted once saved.</p>
  </form>;
}

function SummaryBox({ suggestion, today, busy, blocked, ready, action, onChange, onDismiss, onSave }: {
  suggestion: Suggestion; today: string; busy: boolean; blocked: string | null; ready: boolean; action: string;
  onChange: (change: Partial<Suggestion>) => void; onDismiss: () => void; onSave: () => void;
}) {
  const headingId = useId();
  const titleLabelId = useId();
  return <section className="mvp-ai-summary" aria-labelledby={headingId}>
    <h4 id={headingId} className="mvp-ai-summary__head"><Sparkles size={15} aria-hidden="true" />Written by AI. Check before saving.</h4>
    <label className="mvp-task-card__field"><span>Key points</span>
      <textarea className="mvp-settings-input mvp-lead-drawer__textarea" rows={3} maxLength={TASK_DESCRIPTION_MAX_LENGTH} value={suggestion.points} disabled={busy} onChange={(event) => onChange({ points: event.target.value })} />
    </label>
    <div className="mvp-task-card__field"><span id={titleLabelId}>Next task</span>
      <OptionPicker labelId={titleLabelId} value={suggestion.title} options={TITLE_OPTIONS} placeholder="Select a task" onChange={(title) => onChange({ title })} />
    </div>
    <label className="mvp-task-card__field"><span>Task date</span>
      <input className="mvp-settings-input" type="date" min={today} value={suggestion.date} disabled={busy} onChange={(event) => onChange({ date: event.target.value })} />
    </label>
    <TimeField label="Task time" value={suggestion.time} onChange={(time) => onChange({ time })} />
    {blocked ? <p className="mvp-ai-status" role="status">{blocked}</p> : null}
    <div className="mvp-ai-summary__actions">
      <button type="button" className="mvp-task-button" disabled={busy} onClick={onDismiss}>Dismiss</button>
      <button type="button" className="mvp-task-button mvp-task-button--primary" disabled={busy || !ready} onClick={onSave}>{action}</button>
    </div>
  </section>;
}
