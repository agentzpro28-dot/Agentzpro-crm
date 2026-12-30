import { useCallback, useEffect, useRef, useState } from "react";
import { TASKS_CHANGED_EVENT } from "@/components/task-bell";
import { readError } from "@/features/leads/use-lead-filters";
import type { TodayOverview } from "@/lib/server/today-service";

/** Catches what the live stream does not send: a call becoming due, and a colleague moving or closing a task. */
const REFRESH_MS = 60_000;
/** Live signals come in bursts: the first refetches at once, the rest of the next moment share one more refetch. */
const COOLDOWN_MS = 750;
const LOST = "The connection was lost. Check your internet and try again.";

/** Loads the Today page and keeps it fresh while the tab is visible. A failed refresh keeps what is on screen. */
export function useToday() {
  const [data, setData] = useState<TodayOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    let next: TodayOverview | null = null;
    let failure: string | null = null;
    try {
      const response = await fetch("/api/today");
      if (response.ok) next = await response.json() as TodayOverview;
      else failure = await readError(response, "Today's list could not be loaded.");
    } catch {
      failure = LOST;
    }
    // A newer request is on its way: only its answer counts.
    if (id !== requestId.current) return;
    if (next) setData(next);
    setError(failure);
  }, []);

  useEffect(() => {
    let disposed = false;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let cooldown: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    const arm = () => {
      clearTimeout(refresh);
      refresh = disposed || document.hidden ? undefined : setTimeout(run, REFRESH_MS);
    };
    function run() {
      clearTimeout(refresh);
      void load().finally(arm);
    }
    const endCooldown = () => {
      cooldown = undefined;
      if (pending) onChanged();
    };
    function onChanged() {
      if (cooldown) { pending = true; return; }
      pending = false;
      run();
      cooldown = setTimeout(endCooldown, COOLDOWN_MS);
    }
    const first = setTimeout(run, 0);
    window.addEventListener(TASKS_CHANGED_EVENT, onChanged);
    // The shell sends TASKS_CHANGED_EVENT when the tab comes back, so this only stops and restarts the timer.
    document.addEventListener("visibilitychange", arm);
    return () => {
      disposed = true;
      clearTimeout(first); clearTimeout(refresh); clearTimeout(cooldown);
      window.removeEventListener(TASKS_CHANGED_EVENT, onChanged);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [load]);

  return { data, error, load };
}
