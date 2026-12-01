"use client";

import { ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";
import styles from "@/app/docs/integrations/docs.module.css";

/** How far the reader scrolls down before the button appears. */
const SHOW_AFTER_PX = 400;

/** Round "Back to top" button on the docs pages: shows once the reader has scrolled down and jumps to the top. */
export function DocsBackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const update = () => setVisible(window.scrollY > SHOW_AFTER_PX);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  if (!visible) return null;

  const scrollToTop = () => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  };

  return (
    <button type="button" className={styles.backToTop} onClick={scrollToTop} aria-label="Back to top" title="Back to top">
      <ArrowUp size={20} strokeWidth={2.25} aria-hidden="true" />
    </button>
  );
}
