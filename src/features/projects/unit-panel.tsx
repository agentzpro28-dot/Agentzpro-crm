"use client";

import { Pencil } from "lucide-react";
import { formatRupees } from "@/features/leads/lead-details";
import { floorName, STATUS_LABELS, unitTitle, UNIT_STATUSES, type ProjectSummary, type ProjectUnit, type UnitStatus } from "@/features/projects/project-options";
import styles from "./projects.module.css";

/** Everything about the chosen unit. Only the owner can change its status or edit it. */
export function UnitPanel({ project, unit, isOwner, busy, onStatus, onEdit }: {
  project: ProjectSummary; unit: ProjectUnit; isOwner: boolean; busy: boolean; onStatus: (status: UnitStatus) => void; onEdit: () => void;
}) {
  const facts = [
    ["Price", formatRupees(unit.price)],
    ["Size", unit.sizeSqft ? `${unit.sizeSqft.toLocaleString("en-IN")} sq ft` : "Not added"],
    ["Facing", unit.facing ?? "Not added"],
    ["Per sq ft", unit.sizeSqft ? `₹${Math.round(unit.price / unit.sizeSqft).toLocaleString("en-IN")}` : "Not added"],
  ];
  return <>
    <p className={styles.kind}>{unit.floor === null ? project.name : `${unit.type}, ${floorName(unit.floor)}`}</p>
    <h2 className={styles.unitName}>{unitTitle(unit)}</h2>
    <dl className={styles.facts}>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    {isOwner ? <>
      <div className={styles.statuses} role="group" aria-label="Unit status">{UNIT_STATUSES.map((status) =>
        <button key={status} type="button" aria-pressed={status === unit.status} disabled={busy} onClick={() => { if (status !== unit.status) onStatus(status); }}>{STATUS_LABELS[status]}</button>)}</div>
      <button type="button" className={styles.small} disabled={busy} onClick={onEdit}><Pencil size={15} aria-hidden="true" />Edit {unit.floor === null ? "plot" : "unit"}</button>
    </> : <p className={styles.badge} data-status={unit.status}>{STATUS_LABELS[unit.status]}</p>}
  </>;
}
