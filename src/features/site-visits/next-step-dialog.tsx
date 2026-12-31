"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { TIME_PATTERN, addCalendarDays, nowInZone, zonedDateTime } from "@/features/leads/task-schedule";
import styles from "./site-visits.module.css";

export interface NextStep { title: string; dueDate: string; dueTime: string }

/** Asks what happens next and when, for the two results that have no fixed next step. Nothing is saved without it. */
export function NextStepDialog({ heading, choices, timezone, onClose, onSave }: {
  heading: string; choices: readonly { title: string; label: string }[]; timezone: string; onClose: () => void; onSave: (next: NextStep) => void;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const today = nowInZone(timezone).date;
  const [title, setTitle] = useState(choices[0].title);
  const [date, setDate] = useState(() => addCalendarDays(today, 1));
  const [time, setTime] = useState("11:00");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("select")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
      if (event.key !== "Tab") return;
      const items = panel.current?.querySelectorAll<HTMLElement>("button, input, select");
      if (!items?.length) return;
      const [first, last] = [items[0], items[items.length - 1]];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); opener?.focus?.(); };
  }, [onClose]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!date || !TIME_PATTERN.test(time)) { setError("Choose a date and a time."); return; }
    if (zonedDateTime(date, time, timezone).getTime() <= Date.now()) { setError("Choose a time later than now."); return; }
    onSave({ title, dueDate: date, dueTime: time });
  };

  return <div className="mvp-call-in__backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="mvp-call-in" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel}>
      <div className="mvp-call-in__header">
        <h2 id={titleId}>{heading}</h2>
        <button type="button" className="mvp-dropdown-close" aria-label="Close" onClick={onClose}><X size={14} /></button>
      </div>
      <form className="mvp-call-in__form" noValidate onSubmit={submit}>
        <label className="mvp-call-in__field"><span>Next step</span>
          <select className={styles.select} value={title} onChange={(event) => setTitle(event.target.value)}>
            {choices.map((choice) => <option key={choice.title} value={choice.title}>{choice.label}</option>)}
          </select></label>
        <label className="mvp-call-in__field"><span>Date</span>
          <input type="date" required min={today} value={date} onChange={(event) => { setDate(event.target.value); setError(null); }} /></label>
        <label className="mvp-call-in__field"><span>Time</span>
          <input type="time" required value={time} onChange={(event) => { setTime(event.target.value); setError(null); }} /></label>
        {error ? <div className="mvp-inline-error" role="alert">{error}</div> : null}
        <div className="mvp-call-in__actions">
          <button type="button" className="mvp-call-in__cancel" onClick={onClose}>Cancel</button>
          <button type="submit" className="mvp-date-popover__apply mvp-call-in__save">Save</button>
        </div>
      </form>
    </div>
  </div>;
}
