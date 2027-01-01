"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import styles from "./projects.module.css";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]";

/** The window behind every form on the Projects page. busy keeps it open until the save has answered. */
export function Dialog({ title, wide, busy, onClose, children }: { title: string; wide?: boolean; busy: boolean; onClose: () => void; children: ReactNode }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(() => {});
  useEffect(() => { close.current = () => { if (!busy) onClose(); }; });

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const items = () => [...panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []];
    items()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close.current(); return; }
      if (event.key !== "Tab") return;
      const all = items();
      if (all.length === 0) return;
      const inside = panel.current?.contains(document.activeElement);
      if (event.shiftKey ? document.activeElement === all[0] || !inside : document.activeElement === all.at(-1) || !inside) {
        event.preventDefault();
        (event.shiftKey ? all.at(-1) : all[0])?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); opener?.focus?.(); };
  }, []);

  return <div className="mvp-call-in__backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close.current(); }}>
    <div className={`mvp-call-in ${wide ? styles.wide : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel}>
      <div className="mvp-call-in__header"><h2 id={titleId}>{title}</h2></div>
      {children}
    </div>
  </div>;
}

export function Failure({ message }: { message: string | null }) {
  return message ? <div className="mvp-inline-error" role="alert">{message}</div> : null;
}
