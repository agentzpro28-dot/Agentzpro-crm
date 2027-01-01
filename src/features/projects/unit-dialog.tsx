"use client";

import { useState, type FormEvent } from "react";
import { fromLakhs, toLakhs } from "@/features/leads/lead-details";
import { Dialog, Failure } from "@/features/projects/dialog";
import {
  cleanUnitType, FACING_MAX, FLOOR_MAX, FLOOR_MIN, PRICE_MIN, ROW_LABEL_MAX, SIZE_MAX, UNIT_NUMBER_MAX, UNIT_TYPE_MAX, unitTitle,
  type ProjectSummary, type ProjectUnit, type UnitFields,
} from "@/features/projects/project-options";
import { send, type SendFailure } from "@/features/projects/use-projects";
import styles from "./projects.module.css";

/** Adds a unit to the project, or edits or deletes the given one. onDone gets the saved unit, or null when it was deleted. */
export function UnitDialog({ project, unit, towerId, onClose, onDone, onFailed }: {
  project: ProjectSummary; unit: ProjectUnit | null; towerId: string | null; onClose: () => void;
  onDone: (message: string, unit: ProjectUnit | null) => void; onFailed: (failure: SendFailure) => void;
}) {
  const flat = project.type === "flat";
  const [form, setForm] = useState({
    tower: (unit ? unit.towerId : towerId) ?? "", place: unit ? String(unit.floor ?? unit.rowLabel ?? "") : "", number: unit?.number ?? "",
    type: unit?.type ?? (flat ? "" : "Plot"), size: unit?.sizeSqft ? String(unit.sizeSqft) : "", facing: unit?.facing ?? "", price: toLakhs(unit?.price ?? null),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const towers = project.towers.filter((tower) => tower.id !== null);
  const field = (name: keyof typeof form) => ({
    value: form[name], disabled: busy, onChange: (event: { target: { value: string } }) => setForm((current) => ({ ...current, [name]: event.target.value })),
  });

  function read(): UnitFields | string {
    const place = form.place.trim();
    const floor = flat && /^-?\d+$/.test(place) ? Number(place) : null;
    if (flat && (floor === null || floor < FLOOR_MIN || floor > FLOOR_MAX)) return "Enter the floor as a number. The ground floor is 0.";
    if (!flat && !place) return "Enter the row, for example A.";
    if (!form.number.trim()) return "Enter the unit number.";
    if (!form.type.trim()) return "Enter the type, for example 3 BHK.";
    const size = form.size.replace(/,/g, "").trim();
    if (size && (!/^\d+(\.\d{1,2})?$/.test(size) || Number(size) <= 0 || Number(size) > SIZE_MAX)) return "Enter the size as a number, for example 1420.";
    const price = fromLakhs(form.price);
    if (!price || price < PRICE_MIN) return "Enter the price in lakhs, for example 75.";
    return {
      towerId: form.tower || null, floor, rowLabel: flat ? null : place, number: form.number.trim(), type: cleanUnitType(form.type),
      sizeSqft: size ? Number(size) : null, facing: form.facing.trim() || null, price,
    };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const fields = read();
    if (typeof fields === "string") { setError(fields); return; }
    setBusy(true); setError(null);
    const outcome = unit
      ? await send<ProjectUnit>("PATCH", `/api/units/${unit.id}`, { action: "save", projectId: project.id, seenUpdatedAt: unit.updatedAt, unit: fields })
      : await send<ProjectUnit>("POST", `/api/projects/${project.id}/units`, fields);
    setBusy(false);
    if (outcome.ok) onDone(`${unitTitle(outcome.data)}: ${unit ? "saved." : "added."}`, outcome.data);
    else { setError(outcome.message); onFailed(outcome); }
  }

  async function remove(target: ProjectUnit) {
    if (busy) return;
    setBusy(true); setError(null);
    const outcome = await send("DELETE", `/api/units/${target.id}`);
    setBusy(false);
    if (outcome.ok) onDone(`${unitTitle(target)}: deleted.`, null);
    else { setError(outcome.message); setAsking(false); onFailed(outcome); }
  }

  return <Dialog title={unit ? `Edit ${unitTitle(unit)}` : `Add ${flat ? "unit" : "plot"}`} busy={busy} onClose={onClose}>
    <form className="mvp-call-in__form" noValidate onSubmit={(event) => void submit(event)}>
      {flat && (towers.length > 0) ? <label className="mvp-call-in__field"><span>Tower</span>
        <select className="mvp-settings-input" {...field("tower")}><option value="">No tower</option>{towers.map((tower) => <option key={tower.id} value={tower.id!}>{tower.name}</option>)}</select></label> : null}
      <div className="mvp-call-in__pair">
        <label className="mvp-call-in__field"><span>{flat ? "Floor" : "Row"} <em>*</em></span>
          <input {...field("place")} inputMode={flat ? "numeric" : "text"} maxLength={ROW_LABEL_MAX} placeholder={flat ? "9" : "A"} /></label>
        <label className="mvp-call-in__field"><span>{flat ? "Unit" : "Plot"} number <em>*</em></span>
          <input {...field("number")} maxLength={UNIT_NUMBER_MAX} placeholder={flat ? "901" : "A3"} /></label>
        <label className="mvp-call-in__field"><span>Type <em>*</em></span>
          <input {...field("type")} maxLength={UNIT_TYPE_MAX} placeholder={flat ? "3 BHK" : "Plot"} /></label>
        <label className="mvp-call-in__field"><span>Price (lakhs) <em>*</em></span>
          <input {...field("price")} inputMode="decimal" placeholder="75" /></label>
        <label className="mvp-call-in__field"><span>Size (sq ft)</span>
          <input {...field("size")} inputMode="decimal" placeholder={flat ? "1420" : "1200"} /></label>
        <label className="mvp-call-in__field"><span>Facing</span>
          <input {...field("facing")} maxLength={FACING_MAX} placeholder="West" /></label>
      </div>
      <Failure message={error} />
      <div className="mvp-call-in__actions">
        <button type="button" className="mvp-call-in__cancel" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="mvp-date-popover__apply mvp-call-in__save" disabled={busy}>{busy ? "Saving..." : unit ? "Save" : "Add"}</button>
      </div>
      {unit?.status === "available" ? <div className={styles.more}>
        {asking ? <>
          <span>Delete {unitTitle(unit)}?</span>
          <button type="button" className={styles.danger} disabled={busy} onClick={() => void remove(unit)}>Yes, delete</button>
          <button type="button" className={styles.small} disabled={busy} onClick={() => setAsking(false)}>No</button>
        </> : <button type="button" className={styles.danger} disabled={busy} onClick={() => setAsking(true)}>Delete {flat ? "unit" : "plot"}</button>}
      </div> : null}
    </form>
  </Dialog>;
}
