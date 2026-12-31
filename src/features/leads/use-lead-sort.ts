import { useCallback, useState, useSyncExternalStore } from "react";

export type LeadSort = "strongest" | "newest";
export const LEAD_SORT_LABELS: Record<LeadSort, string> = { strongest: "Strongest first", newest: "Newest first" };
const STORAGE_KEY = "agentz:leads-sort";

let listeners: (() => void)[] = [];
const subscribe = (listener: () => void) => {
  listeners = [...listeners, listener];
  return () => { listeners = listeners.filter((item) => item !== listener); };
};
/** A browser that blocks storage simply starts with the default every time. */
const saved = (): LeadSort => {
  try { return localStorage.getItem(STORAGE_KEY) === "newest" ? "newest" : "strongest"; } catch { return "strongest"; }
};

/**
 * The order of the leads table, remembered in this browser. Null only until the saved choice is known (the server cannot
 * know it), so the table loads once, in the right order. showNewest() changes the order without changing the choice.
 */
export function useLeadSort() {
  const choice = useSyncExternalStore<LeadSort | null>(subscribe, saved, () => null);
  const [temporary, setTemporary] = useState<LeadSort | null>(null);
  const chooseSort = useCallback((next: LeadSort) => {
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* Not remembered; it still applies now. */ }
    setTemporary(next);
    for (const listener of listeners) listener();
  }, []);
  const showNewest = useCallback(() => setTemporary("newest"), []);
  return { sort: temporary ?? choice, chooseSort, showNewest };
}

/** The request fields of an order. */
export function sortRequest(sort: LeadSort): { sortField: "strength" | "leadDate" } {
  return { sortField: sort === "strongest" ? "strength" : "leadDate" };
}
