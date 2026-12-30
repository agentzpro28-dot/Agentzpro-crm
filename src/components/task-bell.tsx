"use client";

import { AlarmClock, Bell, BellOff, BellRing, Clock, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { formatDateTime } from "@/lib/date-utils";
import { useNewLeadAlerts } from "@/features/leads/use-new-lead-alerts";
import { readLeadChange } from "@/lib/lead-change-signal";
import { LEADS_CHANGED_EVENT } from "@/lib/live-events";
import { openLiveStream, type LiveStream } from "@/lib/live-stream";
import type { TaskNotification } from "@/lib/server/task-notification-service";
import logoIcon from "@/logo-icon.png";

interface Feed { items: TaskNotification[]; unread: number }
/** Reminder cards shown at once; older ones are still in the bell. */
const MAX_TOASTS = 3;
/** Fired on window when the live stream says tasks may have changed; the Tasks page refetches on it. */
export const TASKS_CHANGED_EVENT = "agentz:tasks-changed";
export { LEADS_CHANGED_EVENT };
/**
 * How long the live stream may stay quiet before /leads stops trusting it. The stream route ends every stream after
 * at most 280 s and the browser reconnects at most 5 s later, which says "live" again, so a working stream is never
 * quiet this long; a connection that died without an error counts as down after it.
 */
const LIVE_STREAM_QUIET_MS = 330_000;
/**
 * While the live stream is down and the tab is visible, reminders are read this often instead. A stream the browser gave
 * up on (the server refused it) is opened again at the same moment, because an EventSource never retries a refusal.
 */
const STREAM_DOWN_CHECK_MS = 60_000;
/** EventSource.CLOSED, kept here so the shell never reads the global (tests remove it on teardown). */
const EVENT_SOURCE_CLOSED = 2;
const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

function urlBase64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

/** "Follow up with Ravi in 15 min" / "Follow up with Ravi now": the heading of every reminder. */
export function reminderHeading(item: Pick<TaskNotification, "kind" | "leadName">): string {
  return `Follow up with ${item.leadName ?? "this lead"} ${item.kind === "due_now" ? "now" : "in 15 min"}`;
}

type PushState = "unsupported" | "ask" | "on" | "blocked";
interface TaskAlerts {
  feed: Feed;
  pushState: PushState;
  enablePush: () => Promise<void>;
  disablePush: () => Promise<void>;
  markRead: (body: { all: true } | { ids: string[] }) => Promise<void>;
  clearAll: () => Promise<void>;
}
const TaskAlertsContext = createContext<TaskAlerts | null>(null);
/**
 * Asks whether the shell's live stream is delivering lead changes right now. A function, not a value, so asking
 * never re-renders a page. Outside the shell it always answers no, so the caller keeps its own checks.
 */
const LiveStreamContext = createContext<() => boolean>(() => false);
/**
 * "Turn on notifications" for the /leads page: the same browser switch as the Tasks bell (one permission covers task
 * reminders and new-lead pop-ups). Shown only while notifications are off; nothing outside the shell.
 */
export function LeadAlertsNudge() {
  const alerts = useContext(TaskAlertsContext);
  if (!alerts || (alerts.pushState !== "ask" && alerts.pushState !== "blocked")) return null;
  if (alerts.pushState === "blocked") return <span className="mvp-bell__nudge mvp-leads-nudge mvp-leads-nudge--blocked" role="note"><BellOff size={14} aria-hidden="true" /> Notifications are blocked. Allow them in the site settings to get new-lead alerts.</span>;
  return <button type="button" className="mvp-bell__nudge mvp-leads-nudge" onClick={() => void alerts.enablePush()}><BellRing size={14} aria-hidden="true" /> Turn on notifications to get new-lead alerts</button>;
}

export function useLiveStreamUp(): () => boolean {
  return useContext(LiveStreamContext);
}

/**
 * Lives in the shell so reminders reach the member on every page: it owns the live stream, the alert list, browser
 * push and the reminder cards. The bell that shows the list is `TaskBell`, placed on the Tasks page.
 */
export function TaskAlertsProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [feed, setFeed] = useState<Feed>({ items: [], unread: 0 });
  const [toasts, setToasts] = useState<TaskNotification[]>([]);
  const known = useRef<Set<string> | null>(null);
  const streamUp = useRef(false);
  /** The last read was refused as signed out: the backup check stops until the tab comes back into view. */
  const signedOut = useRef(false);
  const isStreamUp = useCallback(() => streamUp.current, []);

  const load = useCallback(async (announce: boolean) => {
    try {
      const response = await fetch("/api/notifications");
      signedOut.current = response.status === 401;
      if (!response.ok) return;
      const next = await response.json() as Feed;
      const seen = known.current;
      // Several can arrive together (a tab coming back from the background), newest first like the feed.
      const fresh = announce && seen ? next.items.filter((item) => !item.read && !seen.has(item.id)) : [];
      // A card stays until the member clicks OK or opens the lead; one marked read elsewhere (the bell, another tab)
      // leaves too.
      const unread = new Set(next.items.filter((item) => !item.read).map((item) => item.id));
      setToasts((current) => [...fresh, ...current.filter((item) => unread.has(item.id))].slice(0, MAX_TOASTS));
      known.current = new Set(next.items.map((item) => item.id));
      setFeed(next);
    } catch {
      // The bell is a convenience; a failed fetch just leaves the last list in place.
    }
  }, []);

  // The "New lead" pop-up while this tab is in the background (it listens to the lead events this stream fires).
  useNewLeadAlerts(isStreamUp);

  useEffect(() => {
    const first = setTimeout(() => void load(false), 0);
    // One live stream for the whole shell (the Tasks page listens to the window events below instead of opening
    // its own; the dashboard and the lead timeline share the same connection through openLiveStream). It stays open
    // while the tab is in the background, so a new lead can still raise the "New lead" pop-up there (the dashboard
    // and the timeline close their own handles while hidden; this one keeps the connection). A catch-up runs on return.
    let source: LiveStream | null = null;
    // Up only once the server says "live" on this connection: from then on every lead write reaches the page. Any
    // doubt (an error, "degraded", unreadable data, a stream quiet for too long) counts as down, and /leads and the
    // background pop-up then run their own once-a-minute check, as before.
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const markDown = () => { clearTimeout(quiet); quiet = undefined; streamUp.current = false; };
    const markUp = () => {
      clearTimeout(quiet);
      quiet = setTimeout(markDown, LIVE_STREAM_QUIET_MS);
      if (streamUp.current) return;
      streamUp.current = true;
      // A lead saved while the stream was down or still connecting sent no signal, so /leads checks once now.
      window.dispatchEvent(new Event(LEADS_CHANGED_EVENT));
    };
    const open = () => {
      source?.close();
      const next = openLiveStream();
      source = next;
      // While the tab is in the background only the lead event goes out (for the "New lead" pop-up): the bell and the
      // Tasks page wait for the catch-up on return, as they did when a hidden tab held no stream (browser push covers
      // reminders meanwhile).
      next.addEventListener("task_reminder", () => {
        if (document.hidden) return;
        void load(true);
        window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
      });
      next.addEventListener("change", (event) => {
        if (!document.hidden) window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
        window.dispatchEvent(new CustomEvent(LEADS_CHANGED_EVENT, { detail: readLeadChange((event as MessageEvent<unknown>).data) }));
      });
      next.addEventListener("status", (event) => {
        let state: unknown;
        try { state = (JSON.parse((event as MessageEvent<string>).data) as { state?: unknown }).state; } catch { state = undefined; }
        if (state === "live") markUp();
        else markDown();
      });
      // The browser reconnects by itself (or gives up); either way nothing arrives until the server says "live" again.
      next.onerror = () => { if (source === next) markDown(); };
    };
    // Hidden: nothing changes, the connection stays open. Back in view: reconnect only if the browser gave up on the
    // connection meanwhile, then the same catch-up as always (the bell, the Tasks page, the /leads bar check).
    const onVisibility = () => {
      if (document.hidden) return;
      if (!source || source.readyState === EVENT_SOURCE_CLOSED) open();
      void load(true);
      window.dispatchEvent(new Event(TASKS_CHANGED_EVENT));
      window.dispatchEvent(new Event(LEADS_CHANGED_EVENT));
    };
    // The backup while the stream is down. It sends nothing while the stream is up, while the tab is hidden (the return
    // catches up above) or once signed out, and leaves a stream alone that the browser is reconnecting by itself.
    let backup: ReturnType<typeof setTimeout> | undefined;
    const armBackup = () => {
      backup = setTimeout(() => {
        armBackup();
        if (streamUp.current || document.hidden || signedOut.current) return;
        if (!source || source.readyState === EVENT_SOURCE_CLOSED) open();
        void load(true);
      }, STREAM_DOWN_CHECK_MS);
    };
    armBackup();
    // Opened even in a tab that starts in the background, so its first new lead can raise the pop-up too.
    open();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { clearTimeout(first); clearTimeout(backup); document.removeEventListener("visibilitychange", onVisibility); source?.close(); markDown(); };
  }, [load]);

  // Browser push: offered only where the browser supports it and the member has not decided yet.
  const [pushState, setPushState] = useState<PushState>("unsupported");
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !VAPID_PUBLIC_KEY) return;
      setPushState(Notification.permission === "granted" ? "on" : Notification.permission === "denied" ? "blocked" : "ask");
      // Already allowed on this device: hand the existing subscription to whoever is signed in now, so a second
      // member on a shared device gets their own pushes (and the previous member stops getting them).
      if (Notification.permission === "granted") {
        void navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready)
          .then((registration) => registration.pushManager.getSubscription())
          .then((subscription) => {
            const json = subscription?.toJSON();
            // Allowed but turned off here (no subscription): offer to enable again instead of claiming it is on.
            if (!json?.endpoint) { setPushState("ask"); return; }
            return fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }) });
          })
          .catch(() => undefined);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  async function enablePush() {
    try {
      if (await Notification.requestPermission() !== "granted") { setPushState("blocked"); return; }
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(VAPID_PUBLIC_KEY) });
      const json = subscription.toJSON();
      const response = await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }) });
      setPushState(response.ok ? "on" : "ask");
    } catch {
      setPushState("ask");
    }
  }

  async function disablePush() {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await fetch("/api/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: subscription.endpoint }) });
        await subscription.unsubscribe();
      }
      setPushState("ask");
    } catch {
      // Stay "on" so the button does not claim a state change that did not happen.
    }
  }

  async function markRead(body: { all: true } | { ids: string[] }) {
    await fetch("/api/notifications/read", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    await load(false);
  }

  async function clearAll() {
    await fetch("/api/notifications/clear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ all: true }) }).catch(() => undefined);
    await load(false);
  }

  function dismissToast(id: string) {
    setToasts((current) => current.filter((item) => item.id !== id));
    void markRead({ ids: [id] });
  }

  return <TaskAlertsContext.Provider value={{ feed, pushState, enablePush, disablePush, markRead, clearAll }}>
    <LiveStreamContext.Provider value={isStreamUp}>{children}</LiveStreamContext.Provider>
    {/* Always mounted so screen readers announce a card the moment it is added. */}
    <div className="mvp-reminder-stack" aria-live="polite">
      {toasts.map((item) => <div key={item.id} className={item.kind === "due_now" ? "mvp-reminder mvp-reminder--now" : "mvp-reminder"} role="group" aria-label="Task reminder">
        <div className="mvp-reminder__brand">
          <Image className="mvp-reminder__logo" src={logoIcon} alt="" width={30} height={30} />
          <span><strong>AgentzPro</strong><small>Task reminder</small></span>
        </div>
        <strong className="mvp-reminder__title">{reminderHeading(item)}</strong>
        <p className="mvp-reminder__task">{item.taskTitle}</p>
        <p className="mvp-reminder__due"><Clock size={13} aria-hidden="true" /> Due {formatDateTime(item.dueAt)}</p>
        <div className="mvp-reminder__actions">
          <Link className="mvp-reminder__open" href={`/leads?lead=${item.leadId}`} onClick={() => dismissToast(item.id)}>Open lead</Link>
          <button type="button" className="mvp-reminder__ok" onClick={() => dismissToast(item.id)}>OK</button>
        </div>
      </div>)}
    </div>
  </TaskAlertsContext.Provider>;
}

function timeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1_440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1_440)}d`;
}

/** Bell with an unread count and the member's task alerts in a popover. Shown at the top right of the Tasks page. */
export function TaskBell() {
  const alerts = useContext(TaskAlertsContext);
  const [open, setOpen] = useState(false);
  // "Clearing…" while the request runs, so the member sees it working and cannot press it twice.
  const [clearing, setClearing] = useState(false);
  // The panel closes on Escape or a click anywhere outside it, as well as with its close button.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const onPointer = (event: PointerEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPointer); };
  }, [open]);
  if (!alerts) return null;
  const { feed, pushState, enablePush, disablePush, markRead, clearAll } = alerts;

  return <div className="mvp-bell" ref={root}>
    {/* Shown only while browser notifications are off here; it opens this panel, where the switch is. */}
    {pushState === "ask" || pushState === "blocked" ? <button type="button" className="mvp-bell__nudge" onClick={() => setOpen(true)}>Turn on notifications to get task reminders</button> : null}
    <button type="button" className="mvp-bell__button" aria-label={`Task alerts, ${feed.unread} unread`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <Bell size={20} aria-hidden="true" />
      {feed.unread > 0 ? <span className="mvp-bell__badge">{feed.unread > 9 ? "9+" : feed.unread}</span> : null}
    </button>
    {open ? <div className="mvp-bell__panel" role="dialog" aria-label="Task alerts">
      <div className="mvp-bell__head">
        <div className="mvp-bell__title"><strong>Task alerts</strong>{feed.unread > 0 ? <span className="mvp-bell__new">{feed.unread} new</span> : null}</div>
        <span className="mvp-bell__actions">
          {feed.unread > 0 ? <button type="button" className="mvp-bell__markall" onClick={() => void markRead({ all: true })}>Mark all read</button> : null}
          {feed.items.length > 0 ? <button type="button" className="mvp-bell__markall mvp-bell__clear" disabled={clearing} aria-busy={clearing}
            onClick={() => { setClearing(true); void clearAll().finally(() => setClearing(false)); }}>{clearing ? "Clearing…" : "Clear all"}</button> : null}
          <button type="button" className="mvp-bell__close" aria-label="Close alerts" onClick={() => setOpen(false)}><X size={16} aria-hidden="true" /></button>
        </span>
      </div>
      {pushState === "ask" || pushState === "on" ? <div className="mvp-bell__setting">
        <span className="mvp-bell__setting-icon"><BellRing size={16} aria-hidden="true" /></span>
        <span className="mvp-bell__setting-text"><strong>Browser notifications</strong><small>{pushState === "on" ? "On: alerts reach you even when this tab is in the background." : "Get alerts even when this tab is in the background."}</small></span>
        <button type="button" role="switch" aria-checked={pushState === "on"} aria-label="Browser notifications" className="mvp-bell__switch"
          onClick={() => void (pushState === "on" ? disablePush() : enablePush())}><span /></button>
      </div> : null}
      {pushState === "blocked" ? <p className="mvp-bell__hint"><BellOff size={14} aria-hidden="true" /> Notifications are blocked in this browser. Allow them in the site settings to get alerts in the background.</p> : null}
      {feed.items.length === 0 ? <div className="mvp-bell__empty">
        <span className="mvp-bell__empty-icon"><Bell size={26} aria-hidden="true" /></span>
        <strong>You&apos;re all caught up</strong>
        <p>Reminders show up here 15 minutes before a task is due, and again when it is due.</p>
      </div> : <ul>
        {feed.items.map((item) => <li key={item.id}>
          <Link href={`/leads?lead=${item.leadId}`} className={item.read ? "mvp-bell__item" : "mvp-bell__item mvp-bell__item--unread"} onClick={() => { setOpen(false); if (!item.read) void markRead({ ids: [item.id] }); }}>
            <span className={item.kind === "due_now" ? "mvp-bell__item-icon mvp-bell__item-icon--now" : "mvp-bell__item-icon"}>
              {item.kind === "due_now" ? <AlarmClock size={16} aria-hidden="true" /> : <Clock size={16} aria-hidden="true" />}
            </span>
            <span className="mvp-bell__item-body">
              <strong>{reminderHeading(item)}</strong>
              <small>{item.taskTitle}</small>
            </span>
            <span className="mvp-bell__item-time">{timeAgo(item.createdAt)}{item.read ? null : <i aria-label="Unread" />}</span>
          </Link>
        </li>)}
      </ul>}
    </div> : null}
  </div>;
}
