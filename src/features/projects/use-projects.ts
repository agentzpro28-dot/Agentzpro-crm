import { useCallback, useEffect, useRef, useState } from "react";
import { readError } from "@/features/leads/use-lead-filters";

/** Projects change rarely; this catches a colleague's changes while the page stays open. */
const REFRESH_MS = 60_000;
const LOST = "The connection was lost. Check your internet and try again.";

/**
 * Loads one address and keeps it fresh while the tab is visible. A failed refresh keeps what is on screen, and the answer
 * for another address (another tower) is never shown. url null loads nothing.
 */
export function useFresh<T>(url: string | null, failure: string) {
  const [answer, setAnswer] = useState<{ url: string; data: T } | null>(null);
  const [problem, setProblem] = useState<{ url: string; message: string } | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!url) return;
    const id = ++requestId.current;
    let next: { data: T } | null = null;
    let message = LOST;
    try {
      const response = await fetch(url);
      if (response.ok) next = { data: await response.json() as T };
      else message = await readError(response, failure);
    } catch { /* the connection was lost */ }
    // A newer request is on its way: only its answer counts.
    if (id !== requestId.current) return;
    if (next) setAnswer({ url, data: next.data });
    setProblem(next ? null : { url, message });
  }, [url, failure]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      clearTimeout(timer);
      void load().finally(() => { clearTimeout(timer); if (!disposed && !document.hidden) timer = setTimeout(run, REFRESH_MS); });
    };
    const onVisible = () => { if (document.hidden) clearTimeout(timer); else run(); };
    timer = setTimeout(run, 0);
    document.addEventListener("visibilitychange", onVisible);
    return () => { disposed = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [load]);

  return {
    data: answer && answer.url === url ? answer.data : null,
    error: problem && problem.url === url ? problem.message : null,
    load,
  };
}

/** stale: what this person had on screen was changed or removed by someone else, so trying the same again cannot work. */
export interface SendFailure { ok: false; message: string; stale: boolean }
export type SendOutcome<T> = { ok: true; data: T } | SendFailure;
const STALE_CODES = ["PROJECT_CHANGED", "PROJECT_NOT_FOUND"];

/** Saves one change. Never throws. */
export async function send<T>(method: "POST" | "PATCH" | "DELETE", url: string, body?: object): Promise<SendOutcome<T>> {
  try {
    const response = await fetch(url, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
    if (response.ok) return { ok: true, data: await response.json() as T };
    const copy = response.clone();
    const message = await readError(response, "This could not be saved. Try again.");
    const answer = await copy.json().catch(() => null) as { error?: { code?: string } } | null;
    return { ok: false, message, stale: STALE_CODES.includes(answer?.error?.code ?? "") };
  } catch {
    return { ok: false, message: LOST, stale: false };
  }
}
