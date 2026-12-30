"use client";

import { useEffect, useId, useRef } from "react";

/** Asked before a lead moves to Won. Saying yes opens the lead details, where the sale is saved with a task or a note. */
export function SaleDialog({ leadName, onClose, onConfirm }: { leadName: string; onClose: () => void; onConfirm: () => void }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const buttons = () => [...panel.current?.querySelectorAll<HTMLElement>("button") ?? []];
    buttons().at(-1)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
      if (event.key !== "Tab") return;
      const items = buttons();
      const [first, last] = [items[0], items[items.length - 1]];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); opener?.focus?.(); };
  }, [onClose]);

  return <div className="mvp-call-in__backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="mvp-call-in" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel}>
      <div className="mvp-call-in__header"><h2 id={titleId}>Mark as Sale?</h2></div>
      <div className="mvp-call-in__form">
        <p style={{ margin: 0 }}>{leadName} moves to Won after you add a note or a task.</p>
        <div className="mvp-call-in__actions">
          <button type="button" className="mvp-call-in__cancel" onClick={onClose}>Cancel</button>
          <button type="button" className="mvp-date-popover__apply mvp-call-in__save" onClick={onConfirm}>Mark as Sale</button>
        </div>
      </div>
    </div>
  </div>;
}
