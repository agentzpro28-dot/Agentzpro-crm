"use client";

import { Plus, X } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Dialog, Failure } from "@/features/projects/dialog";
import {
  countUnits, LOCATION_MAX, nameKey, PROJECT_NAME_MAX, RERA_MAX, TOWER_NAME_MAX, TOWERS_MAX,
  type ProjectFields, type ProjectSummary, type ProjectType,
} from "@/features/projects/project-options";
import { send, type SendFailure } from "@/features/projects/use-projects";
import styles from "./projects.module.css";

interface TowerDraft { key: number; id: string | null; name: string; units: number }

/** Adds a project, or edits, hides or deletes the given one. onDone gets the project's id, or null when it was deleted. */
export function ProjectDialog({ project, onClose, onDone, onFailed }: {
  project: ProjectSummary | null; onClose: () => void; onDone: (message: string, projectId: string | null) => void; onFailed: (failure: SendFailure) => void;
}) {
  const nextKey = useRef(0);
  const [name, setName] = useState(project?.name ?? "");
  const [type, setType] = useState<ProjectType>(project?.type ?? "flat");
  const [location, setLocation] = useState(project?.location ?? "");
  const [rera, setRera] = useState(project?.reraNumber ?? "");
  const [towers, setTowers] = useState<TowerDraft[]>(() => (project?.towers ?? []).filter((tower) => tower.id !== null)
    .map((tower, index) => ({ key: -1 - index, id: tower.id, name: tower.name ?? "", units: tower.available + tower.booked + tower.sold })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const counts = countUnits(project?.towers ?? []);
  const hasUnits = counts.available + counts.booked + counts.sold > 0;

  async function run(work: () => ReturnType<typeof send<{ id: string }>>, message: string, deleted = false) {
    if (busy) return;
    setBusy(true); setError(null);
    const outcome = await work();
    setBusy(false);
    if (outcome.ok) onDone(message, deleted ? null : outcome.data.id);
    else { setError(outcome.message); setAsking(false); onFailed(outcome); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const names = type === "flat" ? towers.map((tower) => tower.name.trim()) : [];
    if (!name.trim()) { setError("Enter the project name."); return; }
    if (names.some((tower) => !tower)) { setError("Enter a name for each tower, or remove it."); return; }
    if (new Set(names.map(nameKey)).size !== names.length) { setError("Two towers cannot have the same name."); return; }
    const fields: ProjectFields = {
      name: name.trim(), type, location: location.trim() || null, reraNumber: rera.trim() || null,
      towers: type === "flat" ? towers.map((tower) => ({ id: tower.id, name: tower.name.trim() })) : [],
    };
    void run(() => (project
      ? send("PATCH", `/api/projects/${project.id}`, { action: "save", seenUpdatedAt: project.updatedAt, project: fields })
      : send("POST", "/api/projects", fields)), `${fields.name}: ${project ? "saved." : "project added."}`);
  }

  return <Dialog title={project ? "Edit project" : "Add project"} busy={busy} onClose={onClose}>
    <form className="mvp-call-in__form" noValidate onSubmit={submit}>
      <label className="mvp-call-in__field"><span>Project name <em>*</em></span>
        <input value={name} maxLength={PROJECT_NAME_MAX} disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
      <fieldset className={styles.choice} disabled={busy || hasUnits}>
        <legend>Type</legend>
        {(["flat", "plot"] as const).map((value) => <label key={value}>
          <input type="radio" name="project-type" checked={type === value} onChange={() => setType(value)} />{value === "flat" ? "Flats" : "Plots"}</label>)}
        {hasUnits ? <small>Fixed, because the project has units.</small> : null}
      </fieldset>
      <label className="mvp-call-in__field"><span>Location</span>
        <input value={location} maxLength={LOCATION_MAX} disabled={busy} placeholder="Tambaram, Chennai" onChange={(event) => setLocation(event.target.value)} /></label>
      <label className="mvp-call-in__field"><span>RERA number</span>
        <input value={rera} maxLength={RERA_MAX} disabled={busy} onChange={(event) => setRera(event.target.value)} /></label>
      {type === "flat" ? <div className={styles.towers} role="group" aria-label="Towers">
        <span>Towers <small>(leave empty for a single building)</small></span>
        {towers.map((tower, index) => <div key={tower.key}>
          <input className="mvp-settings-input" aria-label={`Tower ${index + 1} name`} value={tower.name} maxLength={TOWER_NAME_MAX} disabled={busy}
            onChange={(event) => setTowers((all) => all.map((item) => (item.key === tower.key ? { ...item, name: event.target.value } : item)))} />
          <button type="button" className={styles.icon} disabled={busy || tower.units > 0} aria-label={`Remove tower ${tower.name || index + 1}`}
            title={tower.units > 0 ? "This tower has units" : undefined} onClick={() => setTowers((all) => all.filter((item) => item.key !== tower.key))}><X size={16} aria-hidden="true" /></button>
        </div>)}
        {towers.length < TOWERS_MAX ? <button type="button" className={styles.small} disabled={busy}
          onClick={() => { const key = nextKey.current++; setTowers((all) => [...all, { key, id: null, name: "", units: 0 }]); }}><Plus size={15} aria-hidden="true" />Add tower</button> : null}
      </div> : null}
      <Failure message={error} />
      <div className="mvp-call-in__actions">
        <button type="button" className="mvp-call-in__cancel" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="mvp-date-popover__apply mvp-call-in__save" disabled={busy}>{busy ? "Saving..." : project ? "Save" : "Add project"}</button>
      </div>
      {project ? <div className={styles.more}>
        {asking ? <>
          <span>Delete {project.name}?</span>
          <button type="button" className={styles.danger} disabled={busy} onClick={() => void run(() => send("DELETE", `/api/projects/${project.id}`), `${project.name}: project deleted.`, true)}>Yes, delete</button>
          <button type="button" className={styles.small} disabled={busy} onClick={() => setAsking(false)}>No</button>
        </> : <>
          <button type="button" className={styles.small} disabled={busy}
            onClick={() => void run(() => send("PATCH", `/api/projects/${project.id}`, { action: "active", isActive: !project.isActive }), `${project.name}: ${project.isActive ? "project hidden." : "project shown again."}`)}>
            {project.isActive ? "Hide project" : "Show project again"}</button>
          {hasUnits ? null : <button type="button" className={styles.danger} disabled={busy} onClick={() => setAsking(true)}>Delete project</button>}
          {project.isActive ? <small>A hidden project keeps its units. Only you can see it.</small> : null}
        </>}
      </div> : null}
    </form>
  </Dialog>;
}
