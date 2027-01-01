"use client";

import { Check, FileSpreadsheet, Pencil, Plus, RotateCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TaskBell } from "@/components/task-bell";
import { BuildingView } from "@/features/projects/building-view";
import { ImportDialog } from "@/features/projects/import-dialog";
import { ProjectDialog } from "@/features/projects/project-dialog";
import { countUnits, leftText, STATUS_LABELS, UNIT_STATUSES, unitLines, unitTitle, type ProjectSummary, type ProjectUnit, type UnitStatus } from "@/features/projects/project-options";
import { UnitDialog } from "@/features/projects/unit-dialog";
import { UnitPanel } from "@/features/projects/unit-panel";
import { send, useFresh, type SendFailure } from "@/features/projects/use-projects";
import type { ProjectPage } from "@/lib/server/project-service";
import styles from "./projects.module.css";

const DONE_MESSAGE_MS = 5_000;
/** The tower choice for units without a tower. */
const NO_TOWER = "none";

type Open = { kind: "add-project" } | { kind: "edit-project"; project: ProjectSummary } | { kind: "import"; project: ProjectSummary }
  | { kind: "unit"; project: ProjectSummary; unit: ProjectUnit | null; towerId: string | null };
interface Done { text: string; undo?: { unit: ProjectUnit; to: UnitStatus } }

export function ProjectsPageClient() {
  const { data, error, load } = useFresh<ProjectPage>("/api/projects", "Projects could not be loaded.");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [tower, setTower] = useState<string | null>(null);
  const [unitId, setUnitId] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Checked before the state is: two clicks in the same moment must still save once.
  const saving = useRef(false);
  const details = useRef<HTMLElement>(null);

  const isOwner = data?.isOwner ?? false;
  const active = useMemo(() => data?.projects.filter((project) => project.isActive) ?? [], [data]);
  const hidden = useMemo(() => data?.projects.filter((project) => !project.isActive) ?? [], [data]);
  // A hidden one when there is no other: the owner must always be able to open it and show it again.
  const project = data?.projects.find((item) => item.id === projectId) ?? active[0] ?? hidden[0] ?? null;
  const towers = project?.towers ?? [];
  const chosen = towers.find((item) => (item.id ?? NO_TOWER) === tower) ?? towers[0];
  const towerId = chosen?.id ?? null;
  const units = useFresh<ProjectUnit[]>(project ? `/api/projects/${project.id}/units${towerId ? `?tower=${towerId}` : ""}` : null, "Units could not be loaded.");
  const loadUnits = units.load;
  const lines = useMemo(() => unitLines(units.data ?? []), [units.data]);
  const unit = units.data?.find((item) => item.id === unitId) ?? lines.flatMap((line) => line.units).find((item) => item.status === "available") ?? lines[0]?.units[0] ?? null;

  const reload = useCallback(async () => { await Promise.all([load(), loadUnits()]); }, [load, loadUnits]);
  const close = useCallback(() => setOpen(null), []);

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), DONE_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [done]);

  function finish(text: string, refresh = reload) { setOpen(null); setFailure(null); setDone({ text }); void refresh(); }

  /** The window stays open with its message, unless it shows values that are no longer true. */
  function failed(outcome: SendFailure) {
    if (outcome.stale) { setOpen(null); setFailure(outcome.message); }
    void reload();
  }

  async function changeStatus(target: ProjectUnit, status: UnitStatus, undoing = false) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true); setDone(null); setFailure(null);
    // Keeps this unit on screen: without a choice the page shows the first available one.
    setUnitId(target.id);
    const outcome = await send<ProjectUnit>("PATCH", `/api/units/${target.id}`, { action: "status", seen: target.status, status });
    if (outcome.ok) setDone({ text: `${unitTitle(target)}: ${STATUS_LABELS[status].toLowerCase()}.`, ...(undoing ? {} : { undo: { unit: outcome.data, to: target.status } }) });
    else setFailure(`${unitTitle(target)}: ${outcome.message}`);
    // The buttons stay locked until the page shows the new state.
    await reload();
    saving.current = false;
    setBusy(false);
  }

  function selectUnit(id: string) {
    setUnitId(id);
    // When the details are below the building (narrow window), move to them.
    if (window.matchMedia?.("(max-width: 1100px)").matches) details.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  const tab = (item: ProjectSummary) => <button key={item.id} type="button" aria-pressed={item.id === project?.id}
    onClick={() => { setProjectId(item.id); setTower(null); setUnitId(null); }}>{item.name}</button>;
  const counts = chosen ? countUnits([chosen]) : null;

  return <div className={`mvp-leads ${styles.page}`}>
    <header className="mvp-page-header">
      <div><h1>Projects</h1><p>{data && active.length > 0 ? leftText(active) : "What is free to sell"}</p></div>
      <div className={styles.header}>
        {isOwner && data && data.projects.length > 0 ? <button type="button" className={styles.add} onClick={() => setOpen({ kind: "add-project" })}><Plus size={17} aria-hidden="true" />Add project</button> : null}
        <TaskBell />
      </div>
    </header>

    {error ? <div className="mvp-inline-error" role="alert"><span>{error}</span><button type="button" onClick={() => void load()}><RotateCw size={14} aria-hidden="true" /> Try again</button></div> : null}
    {failure ? <div className="mvp-inline-error" role="alert"><span>{failure}</span><button type="button" aria-label="Close message" onClick={() => setFailure(null)}><X size={14} aria-hidden="true" /></button></div> : null}

    {!data ? (error ? null : <div role="status" aria-label="Loading projects" className={styles.layout}><div className={styles.placeholder} /><div className={styles.placeholder} /></div>)
      : !project ? <section className={styles.start}>
        <h2>No projects yet</h2>
        {isOwner ? <>
          <p>Add your first project. Then add its units one by one, or import them from Excel.</p>
          <button type="button" className={styles.add} onClick={() => setOpen({ kind: "add-project" })}><Plus size={17} aria-hidden="true" />Add project</button>
        </> : <p>The company owner adds projects and units.</p>}
      </section>
      : <div className={styles.layout}>
        <section className={styles.stage} aria-label={project.name}>
          <div className={styles.top}>
            <div><h2>{project.name}{project.isActive ? "" : " (hidden)"}</h2>
              <p>{[project.location, project.reraNumber ? `RERA ${project.reraNumber}` : null].filter(Boolean).join(", ") || (project.type === "flat" ? "Gold units are still for sale." : "Gold plots are still for sale.")}</p></div>
            {isOwner ? <div className={styles.tools}>
              <button type="button" onClick={() => setOpen({ kind: "edit-project", project })}><Pencil size={15} aria-hidden="true" />Edit project</button>
              <button type="button" onClick={() => setOpen({ kind: "unit", project, unit: null, towerId })}><Plus size={15} aria-hidden="true" />Add {project.type === "flat" ? "unit" : "plot"}</button>
              <button type="button" onClick={() => setOpen({ kind: "import", project })}><FileSpreadsheet size={15} aria-hidden="true" />Import</button>
            </div> : null}
          </div>
          {data.projects.length > 1 ? <div className={styles.tabs} role="group" aria-label="Project">
            {active.map(tab)}
            {showHidden || (project && !project.isActive) ? hidden.map(tab) : null}
            {hidden.length > 0 ? <button type="button" className={styles.quiet} aria-expanded={showHidden} onClick={() => setShowHidden((value) => !value)}>{showHidden ? "Close hidden" : `Hidden (${hidden.length})`}</button> : null}
          </div> : null}
          {towers.length > 1 ? <div className={styles.tabs} role="group" aria-label="Tower">{towers.map((item) =>
            <button key={item.id ?? NO_TOWER} type="button" aria-pressed={item === chosen} onClick={() => { setTower(item.id ?? NO_TOWER); setUnitId(null); }}>{item.name === null ? "No tower" : /^(tower|block|wing)\b/i.test(item.name) ? item.name : `Tower ${item.name}`}</button>)}</div> : null}
          {counts ? <ul className={styles.counts}>{UNIT_STATUSES.map((status) => <li key={status}><i data-status={status} aria-hidden="true" />{STATUS_LABELS[status]} <b>{counts[status].toLocaleString("en-IN")}</b></li>)}</ul> : null}
          {units.error ? <div className="mvp-inline-error" role="alert"><span>{units.error}</span><button type="button" onClick={() => void loadUnits()}><RotateCw size={14} aria-hidden="true" /> Try again</button></div> : null}
          {units.data === null ? (units.error ? null : <p role="status" className={styles.none}>Loading units...</p>)
            : lines.length === 0 ? <p className={styles.none}>{isOwner ? `No units here yet. Add one, or import them from Excel.` : "No units here yet."}</p>
              : <BuildingView type={project.type} lines={lines} selectedId={unit?.id ?? null} onSelect={selectUnit} />}
        </section>
        <aside className={styles.details} aria-label="Unit details" ref={details}>
          {unit ? <UnitPanel project={project} unit={unit} isOwner={isOwner} busy={busy} onStatus={(status) => void changeStatus(unit, status)}
            onEdit={() => setOpen({ kind: "unit", project, unit, towerId })} /> : <p className={styles.kind}>Unit details show here.</p>}
        </aside>
      </div>}

    <div role="status" className={styles.status}>{done ? <div className={styles.toast}><Check size={18} aria-hidden="true" /><span>{done.text}</span>
      {done.undo ? <button type="button" className={styles.undo} disabled={busy} onClick={() => { const { unit: changed, to } = done.undo!; void changeStatus(changed, to, true); }}>Undo</button> : null}
      <button type="button" aria-label="Close message" onClick={() => setDone(null)}><X size={16} aria-hidden="true" /></button></div> : null}</div>

    {open?.kind === "add-project" || open?.kind === "edit-project" ? <ProjectDialog project={open.kind === "edit-project" ? open.project : null} onClose={close} onFailed={failed}
      onDone={(text, id) => { setProjectId(id); if (open.kind === "add-project") { setTower(null); setUnitId(null); } finish(text, id ? reload : load); }} /> : null}
    {open?.kind === "import" ? <ImportDialog project={open.project} onClose={close} onDone={(text) => finish(text)} onFailed={failed} /> : null}
    {open?.kind === "unit" ? <UnitDialog project={open.project} unit={open.unit} towerId={open.towerId} onClose={close} onFailed={failed}
      onDone={(text, saved) => { if (saved) setTower(saved.towerId ?? NO_TOWER); setUnitId(saved?.id ?? null); finish(text); }} /> : null}
  </div>;
}
