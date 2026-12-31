"use client";

import { useId, useState, type FormEvent } from "react";
import { pickupClock } from "@/features/site-visits/visit-format";
import { DRIVER_NAME_MAX, DRIVER_PHONE_MAX, PICKUP_LABELS, PICKUP_PLACE_MAX, PICKUP_TYPES, type Pickup, type PickupType } from "@/features/site-visits/visit-options";
import styles from "./site-visits.module.css";

const NONE = { driverName: null, driverPhone: null, pickupTime: null, pickupPlace: null };

/**
 * How the buyer gets to the site. "Not needed" and "Buyer drives" are saved when picked; "Pickup booked" opens the
 * driver's details, which have their own Save. Leaving a booked pickup with saved details asks first, since they are lost. While they are open, a refresh of the page does not touch them.
 */
export function PickupBox({ pickup, disabled, onSave }: { pickup: Pickup; disabled: boolean; onSave: (next: Pickup) => Promise<boolean> }) {
  const id = useId();
  const [draft, setDraft] = useState<Pickup | null>(null);
  /** The other choice, while asking whether the saved driver details may go. */
  const [leaving, setLeaving] = useState<PickupType | null>(null);
  const shown = draft ?? pickup;
  const edit = (field: keyof typeof NONE) => (event: { target: { value: string } }) => setDraft({ ...shown, [field]: event.target.value || null });
  const details = [pickup.pickupTime ? pickupClock(pickup.pickupTime) : null, pickup.pickupPlace, pickup.driverName].filter(Boolean).join(", ");

  async function save(next: Pickup) {
    setDraft(next);
    const saved = await onSave(next);
    // A failed "Pickup booked" keeps what was typed; the other two have nothing to keep.
    if (saved || next.pickupType !== "pickup_booked") setDraft(null);
  }
  function choose(pickupType: PickupType) {
    if (pickupType !== "pickup_booked" && (details || pickup.driverPhone)) { setDraft(null); setLeaving(pickupType); return; }
    setLeaving(null);
    if (pickupType !== "pickup_booked") void save({ pickupType, ...NONE });
    else setDraft(pickup.pickupType === "pickup_booked" ? pickup : { pickupType, ...NONE });
  }
  const submit = (event: FormEvent) => { event.preventDefault(); if (draft) void save(draft); };

  return <form className={styles.pickup} onSubmit={submit}>
    <label className={styles.field} htmlFor={`${id}-type`}><span>Pickup</span></label>
    <div className={styles.pickupRow}>
      <select id={`${id}-type`} className={styles.select} value={leaving ?? shown.pickupType} disabled={disabled} onChange={(event) => choose(event.target.value as PickupType)}>
        {PICKUP_TYPES.map((type) => <option key={type} value={type}>{PICKUP_LABELS[type]}</option>)}
      </select>
      {!draft && !leaving && pickup.pickupType === "pickup_booked" ? <>
        {details ? <span>{details}</span> : null}
        {pickup.driverPhone ? <a href={`tel:${pickup.driverPhone}`}>{pickup.driverPhone}</a> : null}
        <button type="button" className={styles.link} disabled={disabled} onClick={() => setDraft(pickup)}>{details || pickup.driverPhone ? "Edit pickup" : "Add details"}</button>
      </> : null}
    </div>
    {leaving ? <div className={styles.confirm} role="group" aria-label="Remove the driver details?">
      <span>Remove the driver details?</span>
      <div className={styles.pickupButtons}>
        <button type="button" disabled={disabled} onClick={() => { setLeaving(null); void save({ pickupType: leaving, ...NONE }); }}>Remove</button>
        <button type="button" disabled={disabled} onClick={() => setLeaving(null)}>Keep</button>
      </div>
    </div> : null}
    {draft?.pickupType === "pickup_booked" ? <div className={styles.pickupForm}>
      <label className={styles.field}><span>Driver name</span><input value={shown.driverName ?? ""} maxLength={DRIVER_NAME_MAX} disabled={disabled} onChange={edit("driverName")} /></label>
      <label className={styles.field}><span>Driver phone</span><input type="tel" value={shown.driverPhone ?? ""} maxLength={DRIVER_PHONE_MAX} disabled={disabled} onChange={edit("driverPhone")} /></label>
      <label className={styles.field}><span>Pickup time</span><input type="time" value={shown.pickupTime ?? ""} disabled={disabled} onChange={edit("pickupTime")} /></label>
      <label className={styles.field}><span>Pickup place</span><input value={shown.pickupPlace ?? ""} maxLength={PICKUP_PLACE_MAX} disabled={disabled} onChange={edit("pickupPlace")} /></label>
      <div className={styles.pickupButtons}>
        <button type="submit" disabled={disabled}>Save pickup</button>
        <button type="button" disabled={disabled} onClick={() => setDraft(null)}>Cancel</button>
      </div>
    </div> : null}
  </form>;
}
