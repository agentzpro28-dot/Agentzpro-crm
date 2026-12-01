"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import landing from "@/app/landing.module.css";
import styles from "@/app/docs/integrations/docs.module.css";
import { docToText } from "./doc-to-text";

type CopyState = "idle" | "copied" | "failed";

/** How long "Copied" or "Copy failed" stays on the button. */
const RESET_AFTER_MS = 2000;

const LABELS: Record<CopyState, string> = {
  idle: "Copy page",
  copied: "Copied",
  failed: "Copy failed",
};

/**
 * Wraps the doc and puts a "Copy page" button at its top right, under the Login button. One click copies the whole
 * doc as Markdown text (see docToText), ready to paste into ChatGPT or Claude.
 */
export function DocsCopyPage({ children }: { children: React.ReactNode }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const resetTimer = useRef<number | null>(null);
  const [state, setState] = useState<CopyState>("idle");

  useEffect(() => () => {
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
  }, []);

  const show = (next: CopyState) => {
    setState(next);
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => {
      resetTimer.current = null;
      setState("idle");
    }, RESET_AFTER_MS);
  };

  const copyPage = async () => {
    const article = frameRef.current?.querySelector("article");
    if (!article) {
      show("failed");
      return;
    }
    const text = docToText(article, `${window.location.origin}${window.location.pathname}`);
    try {
      // Throws when the browser has no clipboard access (for example a page not served over HTTPS).
      await navigator.clipboard.writeText(text);
      show("copied");
    } catch {
      show("failed");
    }
  };

  return (
    <div ref={frameRef} className={styles.docFrame}>
      <div className={styles.copyPage}>
        <button
          type="button"
          className={`${landing.pricingButton} ${styles.copyPageButton}`}
          onClick={() => void copyPage()}
        >
          {state === "copied"
            ? <Check size={16} strokeWidth={2.25} aria-hidden="true" />
            : <Copy size={16} strokeWidth={2.25} aria-hidden="true" />}
          <span aria-live="polite">{LABELS[state]}</span>
        </button>
      </div>
      {children}
    </div>
  );
}
