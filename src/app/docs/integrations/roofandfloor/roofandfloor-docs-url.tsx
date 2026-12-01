"use client";

import { useEffect, useState } from "react";
import { getRoofandFloorOverview } from "@/services/crm-api-client";

/** What everyone who is not the signed-in owner sees (the spec page is public). */
export const ROOFANDFLOOR_DOCS_PLACEHOLDER_URL = "https://<your-domain>/api/webhooks/roofandfloor/<YOUR_TOKEN>";

/**
 * The webhook URL on the public spec page. The page itself stays static and public; this part asks the owner-only
 * Integrations API (the same one the card uses), which returns the URL only to the company owner who is signed in. For
 * anyone else (signed out, an employee, no URL yet, or any error) the placeholder stays. The URL is never taken from
 * the page's own link (no ?url= or ?token=), so a link can never make this page show someone else's URL.
 */
export function RoofandFloorDocsUrl() {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getRoofandFloorOverview()
      .then((overview) => { if (active && overview?.integration?.url) setUrl(overview.integration.url); })
      .catch(() => { /* Not the signed-in owner: the placeholder stays. */ });
    return () => { active = false; };
  }, []);

  if (!url) return <code>{ROOFANDFLOOR_DOCS_PLACEHOLDER_URL}</code>;
  // data-copy-text (see doc-to-text.ts): the docs "Copy page" button copies the placeholder instead of the owner's
  // secret URL, and leaves out the "shown only to you" note, so the secret URL is never pasted into a chatbot.
  return (
    <>
      <code data-copy-text={ROOFANDFLOOR_DOCS_PLACEHOLDER_URL}>{url}</code>{" "}
      <span data-copy-text="">(your company&apos;s own URL, shown only to you as the signed-in owner)</span>
    </>
  );
}
