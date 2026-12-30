"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { TIME_PATTERN, addCalendarDays, nowInZone, zonedDateTime } from "@/features/leads/task-schedule";

/** Asks when the site visit is. The time is checked here first, because the call task is closed before the visit is saved. */
export function VisitDialog({ leadName, timezone, onClose, onSave }: {
  leadName: string; timezone: string; onClose: () => void; onSave: (due: { dueDate: string; dueTime: string }) => void;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const today = nowInZone(timezone).date;
  const [date, setDate] = useState(() => addCalendarDays(today, 1));
  const [time, setTime] = useState("11:00");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("input")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
      if (event.key !== "Tab") return;
      const items = panel.current?.querySelectorAll<HTMLElement>("button, input");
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
    onSave({ dueDate: date, dueTime: time });
  };

  return <div className="mvp-call-in__backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="mvp-call-in" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel}>
      <div className="mvp-call-in__header">
        <h2 id={titleId}>Site visit with {leadName}</h2>
        <button type="button" className="mvp-dropdown-close" aria-label="Close" onClick={onClose}><X size={14} /></button>
      </div>
      <form className="mvp-call-in__form" noValidate onSubmit={submit}>
        <label className="mvp-call-in__field"><span>Date</span>
          <input type="date" required min={today} value={date} onChange={(event) => { setDate(event.target.value); setError(null); }} /></label>
        <label className="mvp-call-in__field"><span>Time</span>
          <input type="time" required value={time} onChange={(event) => { setTime(event.target.value); setError(null); }} /></label>
        {error ? <div className="mvp-inline-error" role="alert">{error}</div> : null}
        <div className="mvp-call-in__actions">
          <button type="button" className="mvp-call-in__cancel" onClick={onClose}>Cancel</button>
          <button type="submit" className="mvp-date-popover__apply mvp-call-in__save">Save visit</button>
        </div>
      </form>
    </div>
  </div>;
}
