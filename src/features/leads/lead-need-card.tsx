"use client";

import { Wallet } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { BUYER_NEED_MAX_LENGTH, fromLakhs, toLakhs, type LeadDetails } from "@/features/leads/lead-details";
import { readError } from "@/features/leads/use-lead-filters";

const SAVE_ERROR = "The need and budget could not be saved.";

/** What the buyer wants and can spend. Saved on its own button: it needs no task or note and has no timeline entry. */
export function LeadNeedCard({ leadId, details, onSaved }: { leadId: string; details: LeadDetails; onSaved?: (details: LeadDetails) => void }) {
  const id = useId();
  const [saved, setSaved] = useState(details);
  const [need, setNeed] = useState(details.need ?? "");
  const [from, setFrom] = useState(() => toLakhs(details.budgetFrom));
  const [to, setTo] = useState(() => toLakhs(details.budgetTo));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const changed = need.trim() !== (saved.need ?? "") || from.trim() !== toLakhs(saved.budgetFrom) || to.trim() !== toLakhs(saved.budgetTo);
  const edit = (set: (value: string) => void) => (event: { target: { value: string } }) => { set(event.target.value); setError(null); setDone(false); };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !changed) return;
    const budgetFrom = fromLakhs(from);
    const budgetTo = fromLakhs(to);
    if (budgetFrom === undefined || budgetTo === undefined) { setError("Enter the budget as a number in lakhs, for example 75."); return; }
    if (budgetFrom !== null && budgetTo !== null && budgetFrom > budgetTo) { setError("\"Budget from\" cannot be more than \"Budget to\"."); return; }
    setBusy(true); setError(null);
    try {
      const response = await fetch(`/api/leads/${leadId}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ details: { need: need.trim() || null, budgetFrom, budgetTo } }),
      });
      if (!response.ok) throw new Error(await readError(response, SAVE_ERROR));
      const next = await response.json() as LeadDetails;
      setSaved(next);
      setNeed(next.need ?? ""); setFrom(toLakhs(next.budgetFrom)); setTo(toLakhs(next.budgetTo));
      setDone(true);
      onSaved?.(next);
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : SAVE_ERROR);
    } finally {
      setBusy(false);
    }
  }

  return <form className="mvp-form-answers" aria-labelledby={`${id}-title`} noValidate onSubmit={(event) => void submit(event)}>
    <header className="mvp-form-answers__head">
      <span className="mvp-form-answers__icon" aria-hidden="true"><Wallet size={16} /></span>
      <h3 id={`${id}-title`}>Need and budget</h3>
    </header>
    <div className="mvp-need__grid">
      <label className="mvp-need__wide"><span>Need</span>
        <input className="mvp-settings-input" value={need} maxLength={BUYER_NEED_MAX_LENGTH} disabled={busy} placeholder="2 BHK, Tambaram" onChange={edit(setNeed)} /></label>
      <label><span>Budget from (lakhs)</span>
        <input className="mvp-settings-input" inputMode="decimal" value={from} disabled={busy} placeholder="50" onChange={edit(setFrom)} /></label>
      <label><span>Budget to (lakhs)</span>
        <input className="mvp-settings-input" inputMode="decimal" value={to} disabled={busy} placeholder="75" onChange={edit(setTo)} /></label>
    </div>
    {error ? <div className="mvp-inline-error" role="alert">{error}</div> : null}
    <div className="mvp-need__footer">
      <span role="status">{done && !changed ? "Saved" : "100 lakhs = 1 crore"}</span>
      <button type="submit" className="mvp-task-button mvp-task-button--primary" disabled={busy || !changed}>{busy ? "Saving..." : "Save"}</button>
    </div>
  </form>;
}
