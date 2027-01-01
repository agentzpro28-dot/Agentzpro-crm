"use client";

import { Fragment, type CSSProperties } from "react";
import { STATUS_LABELS, unitTitle, type ProjectType, type UnitLine } from "@/features/projects/project-options";
import styles from "./projects.module.css";

/** Flats as floors of a building, plots as rows along a road. Gold is available, white is booked, dark is sold. */
export function BuildingView({ type, lines, selectedId, onSelect }: { type: ProjectType; lines: UnitLine[]; selectedId: string | null; onSelect: (unitId: string) => void }) {
  const units = lines.flatMap((line) => line.units);
  const size = {
    "--longest": lines.reduce((most, line) => Math.max(most, line.units.length), 1),
    "--unit-width": `${Math.min(units.reduce((most, unit) => Math.max(most, unit.number.length), 1), 12) * 9 + 16}px`,
  } as CSSProperties;
  return <div className={type === "flat" ? styles.building : styles.land} style={size}>
    {lines.map((line, index) => <Fragment key={line.key}>
      {/* Two rows of plots share one road, as on a site plan. */}
      {type === "plot" && index % 2 === 1 ? <div className={styles.road} aria-hidden="true">Road</div> : null}
      <div className={styles.line} role="group" aria-label={`${type === "flat" ? "Floor" : "Row"} ${line.label}`}>
        <span className={styles.lineName} aria-hidden="true">{line.label}</span>
        <div className={styles.units}>{line.units.map((unit) => <button key={unit.id} type="button" data-status={unit.status} aria-pressed={unit.id === selectedId}
          aria-label={`${unitTitle(unit)}, ${STATUS_LABELS[unit.status].toLowerCase()}`} title={unit.number} onClick={() => onSelect(unit.id)}>{unit.number}</button>)}</div>
      </div>
    </Fragment>)}
    {type === "flat" ? <div className={styles.door} aria-hidden="true" /> : null}
  </div>;
}
