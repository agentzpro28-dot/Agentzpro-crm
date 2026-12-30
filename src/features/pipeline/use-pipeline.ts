import { useCallback, useEffect, useRef, useState } from "react";
import { TASKS_CHANGED_EVENT } from "@/components/task-bell";
import { readError } from "@/features/leads/use-lead-filters";
import type { PipelineBoard, PipelineRequest } from "@/lib/server/pipeline-service";

/** Catches what the live stream does not send. */
const REFRESH_MS = 60_000;
/** Live signals come in bursts: the first refetches at once, the rest of the next moment share one more refetch. */
const COOLDOWN_MS = 750;
const LOST = "The connection was lost. Check your internet and try again.";

/** withLost: whether this board was asked for with its lost leads, so an unread column is never shown as empty. */
type LoadedBoard = PipelineBoard & { withLost: boolean };

/** Loads the board and keeps it fresh while the tab is visible. A failed refresh keeps what is on screen. */
export function usePipeline({ includeLost, limits }: PipelineRequest) {
  const [data, setData] = useState<LoadedBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const held = useRef(false);
  const waiting = useRef<LoadedBoard | null>(null);
  const query = new URLSearchParams({ ...(includeLost ? { lost: "1" } : {}), limits: JSON.stringify(limits) }).toString();

  const load = useCallback(async () => {
    const id = ++requestId.current;
    let next: LoadedBoard | null = null;
    let failure: string | null = null;
    try {
      const response = await fetch(`/api/pipeline?${query}`);
      if (response.ok) next = { ...await response.json() as PipelineBoard, withLost: includeLost };
      else failure = await readError(response, "The pipeline could not be loaded.");
    } catch {
      failure = LOST;
    }
    // A newer request is on its way: only its answer counts.
    if (id !== requestId.current) return;
    if (next && held.current) waiting.current = next;
    else if (next) setData(next);
    setError(failure);
  }, [query, includeLost]);

  /** While a card is dragged the board must not move under it: a new board waits until the card is let go. */
  const hold = useCallback((on: boolean) => {
    held.current = on;
    if (on || !waiting.current) return;
    setData(waiting.current);
    waiting.current = null;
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

  return { data, error, load, hold };
}
