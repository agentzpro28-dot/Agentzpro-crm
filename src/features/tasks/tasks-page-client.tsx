"use client";

import { Repeat } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { TASKS_CHANGED_EVENT, TaskBell } from "@/components/task-bell";
import type { LeadStatus, TaskRepeatRule } from "@/features/leads/lead-options";
import { LeadDrawer, type DrawerLead } from "@/features/leads/lead-drawer";
import { formatTaskDue } from "@/features/leads/lead-task-client";
import { readError } from "@/features/leads/use-lead-filters";
import type { AssignableMember } from "@/lib/server/lead-assignment-service";
import type { TaskBucket, TaskOverview, TrackedTask } from "@/lib/server/task-tracking-service";

/** What the page shows: a refresh that skipped the member list keeps the one already shown. */
type ShownOverview = Omit<TaskOverview, "members"> & { members: AssignableMember[] };

const TABS: { bucket: TaskBucket; label: string }[] = [
  { bucket: "today", label: "Today" },
  { bucket: "upcoming", label: "Upcoming" },
  { bucket: "overdue", label: "Overdue" },
  { bucket: "done", label: "Done" },
];
const RANGES = [{ value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "all", label: "All time" }] as const;
/**
 * The list refetches this long after its last load. The live stream does not cover two things: a task slipping from
 * Today to Overdue as time passes (no database event), and a task another member adds, moves or closes (lead_tasks
 * sends no "change"). Only while the tab is visible: a hidden tab never polls, and the shell sends
 * TASKS_CHANGED_EVENT the moment it comes back.
 */
const REFRESH_MS = 30_000;
/**
 * Live signals can come in bursts (a bulk delete or assign). The first one refetches at once; any that land in the
 * next CHANGE_COOLDOWN_MS share one more refetch at its end, which also picks up a write that landed while the
 * first refetch was already running.
 */
const CHANGE_COOLDOWN_MS = 750;

/** "in 2 h", "15 min ago": how far the due time is from now. */
export function relativeDue(dueAt: string, now = Date.now()): string {
  const minutes = Math.round((new Date(dueAt).getTime() - now) / 60_000);
  const abs = Math.abs(minutes);
  const text = abs < 1 ? "now" : abs < 60 ? `${abs} min` : abs < 1_440 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1_440)} d`;
  if (text === "now") return "due now";
  return minutes > 0 ? `in ${text}` : `${text} ago`;
}

export function TasksPageClient() {
  const [bucket, setBucket] = useState<TaskBucket>("today");
  const [member, setMember] = useState("");
  const [range, setRange] = useState<"7d" | "30d" | "all">("7d");
  const [data, setData] = useState<ShownOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<TrackedTask | null>(null);
  const requestId = useRef(0);
  const membersLoaded = useRef(false);

  /**
   * withMembers: also read the owner's member list (on open, on a filter change, when the tab comes back). The regular
   * refreshes skip it and keep the list shown, until one has been loaded at all.
   */
  const load = useCallback(async (withMembers: boolean) => {
    const id = ++requestId.current;
    const params = new URLSearchParams({ bucket, range });
    if (member) params.set("member", member);
    if (!withMembers && membersLoaded.current) params.set("members", "0");
    try {
      const response = await fetch(`/api/tasks?${params}`);
      if (!response.ok) throw new Error(await readError(response, "Tasks could not be loaded."));
      const next = await response.json() as TaskOverview;
      if (next.members !== null) membersLoaded.current = true;
      if (id === requestId.current) { setData((current) => ({ ...next, members: next.members ?? current?.members ?? [] })); setError(null); }
    } catch (cause) {
      if (id === requestId.current) setError(cause instanceof Error ? cause.message : "Tasks could not be loaded.");
    }
  }, [bucket, member, range]);

  // Changes made elsewhere arrive on the shell's live stream (the bell re-dispatches them as TASKS_CHANGED_EVENT).
  useEffect(() => {
    let disposed = false;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let cooldown: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    // Set when the tab comes back: the next load (the shell's signal, else the fallback refresh) reads the members too.
    let membersNext = false;
    const takeMembers = () => { const value = membersNext; membersNext = false; return value; };

    const armRefresh = () => {
      clearTimeout(refresh);
      refresh = disposed || document.hidden ? undefined : setTimeout(() => run(takeMembers()), REFRESH_MS);
    };
    function run(withMembers: boolean) {
      clearTimeout(refresh);
      refresh = undefined;
      void load(withMembers).finally(() => { if (!disposed) armRefresh(); });
    }
    const endCooldown = () => {
      if (!pending) { cooldown = undefined; return; }
      pending = false;
      run(takeMembers());
      cooldown = setTimeout(endCooldown, CHANGE_COOLDOWN_MS);
    };
    const onChanged = () => {
      if (cooldown) { pending = true; return; }
      run(takeMembers());
      cooldown = setTimeout(endCooldown, CHANGE_COOLDOWN_MS);
    };
    // Hidden: stop polling. Visible again: the shell's TASKS_CHANGED_EVENT refetches at once, so this only restarts
    // the regular refresh (fetching here as well would load the list twice on every return).
    const onVisibility = () => {
      if (!document.hidden) membersNext = true;
      armRefresh();
    };

    const first = setTimeout(() => run(true), 0);
    window.addEventListener(TASKS_CHANGED_EVENT, onChanged);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      clearTimeout(first); clearTimeout(refresh); clearTimeout(cooldown);
      window.removeEventListener(TASKS_CHANGED_EVENT, onChanged);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

  // Stable on purpose: the drawer moves the focus to its Close button whenever it is given a new close handler.
  const closeDrawer = useCallback(() => { setOpen(null); void load(false); }, [load]);

  const counts = data?.counts;
  const countOf = (tab: TaskBucket) => (counts ? counts[tab] : null);
  const drawerLead: DrawerLead | null = open ? {
    id: open.leadId, leadName: open.leadName, phone: open.leadPhone, email: open.lead.email,
    facebookPage: open.lead.facebookPage, adName: open.lead.adName, status: open.lead.status as LeadStatus,
    assignedUserId: open.lead.assignedUserId, assigneeName: open.ownerName,
  } : null;

  return <div className="mvp-leads">
    <header className="mvp-page-header"><div><h1>Tasks</h1><p>{data?.isOwner ? "Follow-ups across your team." : "Your follow-ups."}</p></div><TaskBell /></header>
    <div className="mvp-tasks__bar">
      <div className="mvp-tasks__tabs" role="tablist" aria-label="Task buckets">
        {TABS.map((tab) => <button key={tab.bucket} role="tab" type="button" aria-selected={bucket === tab.bucket}
          className={bucket === tab.bucket ? "mvp-tasks__tab mvp-tasks__tab--active" : "mvp-tasks__tab"} onClick={() => setBucket(tab.bucket)}>
          {tab.label}{countOf(tab.bucket) !== null ? <span className="mvp-tasks__count">{countOf(tab.bucket)}</span> : null}
        </button>)}
      </div>
      <div className="mvp-tasks__filters">
        {data?.isOwner ? <select aria-label="Team member" value={member} onChange={(event) => setMember(event.target.value)}>
          <option value="">All members</option>
          {data.members.map((item) => <option key={item.userId} value={item.userId}>{item.fullName}</option>)}
        </select> : null}
        {bucket === "done" ? <select aria-label="Done range" value={range} onChange={(event) => setRange(event.target.value as typeof range)}>
          {RANGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select> : null}
      </div>
    </div>
    {bucket === "done" && counts ? <p className="mvp-tasks__summary">{counts.doneOnTime} on time / {counts.done} done</p> : null}
    {error ? <div className="mvp-inline-error">{error}</div> : null}
    <section className="mvp-table-wrap"><table className="mvp-table mvp-tasks__table"><thead><tr>
      {["Lead", "Task", "Due", "Assigned To", bucket === "done" ? "Result" : "When"].map((heading) => <th key={heading}>{heading}</th>)}
    </tr></thead><tbody>
      {!data ? <tr><td className="mvp-empty" colSpan={5}>Loading tasks...</td></tr> : null}
      {data && data.items.length === 0 ? <tr><td className="mvp-empty" colSpan={5}>No {bucket} tasks.</td></tr> : null}
      {data?.items.map((task) => <tr key={task.id} className="mvp-tasks__row" tabIndex={0} onClick={() => setOpen(task)} onKeyDown={(event) => { if (event.key === "Enter") setOpen(task); }}>
        <td className="mvp-tasks__lead">{task.leadName ?? "Unnamed Lead"}</td>
        <td>{task.title}{task.repeatRule !== "none" ? <Repeat size={13} aria-label={`Repeats ${task.repeatRule}`} className="mvp-tasks__repeat" /> : null}</td>
        <td>{formatTaskDue(task.dueAt, data.timezone)}</td>
        <td>{task.ownerName ?? "Unassigned"}</td>
        <td>{bucket === "done"
          ? <><span className={task.onTime ? "mvp-pill mvp-tasks__ontime" : "mvp-pill mvp-tasks__late"}>{task.onTime ? "On time" : "Late"}</span>{task.rescheduled ? <small>Rescheduled</small> : null}</>
          : <span className={bucket === "overdue" ? "mvp-tasks__overdue" : undefined}>{relativeDue(task.dueAt)}</span>}</td>
      </tr>)}
    </tbody></table></section>
    {drawerLead && data ? <LeadDrawer key={drawerLead.id} lead={drawerLead} timezone={data.timezone} onClose={closeDrawer}
      onStatusChange={() => void load(false)} onOpenTaskChange={() => void load(false)} /> : null}
  </div>;
}

export type { TaskRepeatRule };
