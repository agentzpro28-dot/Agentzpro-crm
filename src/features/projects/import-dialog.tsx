"use client";

import { Download } from "lucide-react";
import { useRef, useState } from "react";
import { formatRupees } from "@/features/leads/lead-details";
import { Dialog, Failure } from "@/features/projects/dialog";
import { floorName, IMPORT_FILE_MAX_BYTES, STATUS_LABELS, unitCount, UNIT_STATUSES, type ImportOutcome, type ImportRow, type ProjectSummary } from "@/features/projects/project-options";
import { readUnitSheet, type RowError } from "@/features/projects/unit-sheet";
import { send, type SendFailure } from "@/features/projects/use-projects";
import styles from "./projects.module.css";

const ERRORS_SHOWN = 50;
const ROWS_SHOWN = 8;
interface Ready { importId: string; fileName: string; rows: ImportRow[]; newTowers: string[] }

/** Template, preview with errors by row, import, and undo of the last import. */
export function ImportDialog({ project, onClose, onDone, onFailed }: {
  project: ProjectSummary; onClose: () => void; onDone: (message: string) => void; onFailed: (failure: SendFailure) => void;
}) {
  const [busy, setBusy] = useState<"reading" | "saving" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [errors, setErrors] = useState<RowError[]>([]);
  const [ready, setReady] = useState<Ready | null>(null);
  const [asking, setAsking] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const flat = project.type === "flat";
  const last = project.lastImport;

  async function choose(file: File | undefined) {
    if (!file || busy) return;
    setProblem(null); setErrors([]); setReady(null);
    if (!/\.xlsx$/i.test(file.name)) { setProblem("Choose an Excel file that ends in .xlsx."); return; }
    if (file.size > IMPORT_FILE_MAX_BYTES) { setProblem("The file is larger than 5 MB."); return; }
    setBusy("reading");
    try {
      const { readSheet } = await import("read-excel-file/browser");
      const read = readUnitSheet(await readSheet(file), project.type);
      if (read.problem) { setProblem(read.problem); return; }
      if (read.errors.length > 0) { setErrors(read.errors); return; }
      const next = { importId: crypto.randomUUID(), fileName: file.name.slice(-200), rows: read.rows };
      const outcome = await send<ImportOutcome>("POST", `/api/projects/${project.id}/import`, { ...next, checkOnly: true });
      if (!outcome.ok) { setProblem(outcome.message); return; }
      if (outcome.data.existing.length > 0) { setErrors(alreadySaved(outcome.data.existing, read.rows)); return; }
      setReady({ ...next, newTowers: outcome.data.newTowers });
    } catch {
      setProblem("The file could not be read. Save it again in Excel as .xlsx and try once more.");
    } finally {
      setBusy(null);
      // The same file can be chosen again after it was corrected.
      if (picker.current) picker.current.value = "";
    }
  }

  async function save() {
    if (!ready || busy) return;
    setBusy("saving"); setProblem(null);
    const { importId, fileName, rows } = ready;
    const outcome = await send<ImportOutcome>("POST", `/api/projects/${project.id}/import`, { importId, fileName, rows, checkOnly: false });
    setBusy(null);
    if (!outcome.ok) { setProblem(outcome.message); return; }
    if (outcome.data.existing.length > 0) { setErrors(alreadySaved(outcome.data.existing, rows)); setReady(null); return; }
    onDone(`${unitCount(outcome.data.added)} imported.`);
  }

  async function undo(importId: string) {
    if (busy) return;
    setBusy("saving"); setProblem(null);
    const outcome = await send<{ removed: number }>("DELETE", `/api/projects/${project.id}/import?import=${importId}`);
    setBusy(null); setAsking(false);
    if (outcome.ok) onDone(`Import undone: ${unitCount(outcome.data.removed)} removed.`);
    else { setProblem(outcome.message); onFailed(outcome); }
  }

  return <Dialog title={`Import units: ${project.name}`} wide busy={busy !== null} onClose={onClose}>
    <div className="mvp-call-in__form">
      <a className={styles.template} href={`/templates/${flat ? "units-flats" : "units-plots"}.xlsx`} download><Download size={16} aria-hidden="true" />Download the template</a>
      <label className="mvp-call-in__field"><span>Excel file (.xlsx)</span>
        <input ref={picker} className={styles.file} type="file" accept=".xlsx" disabled={busy !== null} onChange={(event) => void choose(event.target.files?.[0])} /></label>
      <div role="status" className={styles.note}>{busy === "reading" ? "Checking the file..." : ""}</div>
      <Failure message={problem} />
      {errors.length > 0 ? <div className={styles.errors} role="alert">
        <strong>{errors.length === 1 ? "1 row needs" : `${errors.length.toLocaleString("en-IN")} rows need`} a correction. Nothing was saved.</strong>
        <ul>{errors.slice(0, ERRORS_SHOWN).map((item) => <li key={item.row}><b>Row {item.row}:</b> {item.message}</li>)}</ul>
        {errors.length > ERRORS_SHOWN ? <p>And {(errors.length - ERRORS_SHOWN).toLocaleString("en-IN")} more.</p> : null}
      </div> : null}
      {ready ? <section className={styles.preview} aria-label="Preview">
        <strong>{unitCount(ready.rows.length)}: {UNIT_STATUSES.map((status) => `${ready.rows.filter((row) => row.status === status).length.toLocaleString("en-IN")} ${STATUS_LABELS[status].toLowerCase()}`).join(", ")}</strong>
        {ready.newTowers.length > 0 ? <p>New towers: {ready.newTowers.join(", ")}</p> : null}
        <div className={styles.scroll}><table>
          <thead><tr>{flat ? <th>Tower</th> : null}<th>{flat ? "Floor" : "Row"}</th><th>Unit</th><th>Type</th><th>Size</th><th>Facing</th><th>Price</th><th>Status</th></tr></thead>
          <tbody>{ready.rows.slice(0, ROWS_SHOWN).map((row) => <tr key={row.row}>
            {flat ? <td>{row.tower ?? "-"}</td> : null}<td>{row.floor === null ? row.rowLabel : floorName(row.floor).replace("floor ", "")}</td><td>{row.number}</td><td>{row.type}</td>
            <td>{row.sizeSqft?.toLocaleString("en-IN") ?? "-"}</td><td>{row.facing ?? "-"}</td><td>{formatRupees(row.price)}</td><td>{STATUS_LABELS[row.status]}</td>
          </tr>)}</tbody>
        </table></div>
        {ready.rows.length > ROWS_SHOWN ? <p>And {(ready.rows.length - ROWS_SHOWN).toLocaleString("en-IN")} more.</p> : null}
      </section> : null}
      <div className="mvp-call-in__actions">
        <button type="button" className="mvp-call-in__cancel" disabled={busy !== null} onClick={onClose}>Close</button>
        <button type="button" className="mvp-date-popover__apply mvp-call-in__save" disabled={!ready || busy !== null} onClick={() => void save()}>
          {busy === "saving" ? "Saving..." : ready ? `Import ${unitCount(ready.rows.length)}` : "Import"}</button>
      </div>
      {last && !ready ? <div className={styles.more}>
        <span>Last import: {last.fileName}, {unitCount(last.unitCount)}</span>
        {asking ? <>
          <button type="button" className={styles.danger} disabled={busy !== null} onClick={() => void undo(last.id)}>Yes, remove these units</button>
          <button type="button" className={styles.small} disabled={busy !== null} onClick={() => setAsking(false)}>No</button>
        </> : <button type="button" className={styles.small} disabled={busy !== null} onClick={() => setAsking(true)}>Undo import</button>}
      </div> : null}
    </div>
  </Dialog>;
}

function alreadySaved(existing: number[], rows: ImportRow[]): RowError[] {
  const numbers = new Map(rows.map((row) => [row.row, row.number]));
  return existing.map((row) => ({ row, message: `Unit ${numbers.get(row) ?? ""} is already in this project.` }));
}
