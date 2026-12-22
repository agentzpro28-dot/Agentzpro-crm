import { LEAD_SOURCE_LABELS, LEAD_SOURCES, type LeadSource } from "@/features/leads/lead-options";

/** The "New lead" text shared by the web pop-up (use-new-lead-alerts.ts) and the phone push (mobile-push-service.ts). */

/** How a new lead is named in an alert, from its lead_data row. */
export function describeNewLead(row: { lead_name: unknown; lead_source: unknown; lead_platform: unknown }): { name: string; source: string } {
  const name = typeof row.lead_name === "string" && row.lead_name.trim() ? row.lead_name.trim() : "Unnamed Lead";
  // A call-in lead is shown as the telecaller's, like the table's marker; every other lead by its platform.
  const key = row.lead_source === "telecaller" ? "telecaller" : row.lead_platform;
  const source = (LEAD_SOURCES as readonly unknown[]).includes(key) ? LEAD_SOURCE_LABELS[key as LeadSource] : "New lead";
  return { name, source };
}

/** The alert's text: "New lead: Ravi" / "Facebook" for one lead, "3 new leads arrived" / "Latest: Ravi (Facebook)". */
export function newLeadAlertText(count: number, newest: { name: string; source: string }): { title: string; body: string } {
  return count === 1
    ? { title: `New lead: ${newest.name}`, body: newest.source }
    : { title: `${count > 99 ? "99+" : count} new leads arrived`, body: `Latest: ${newest.name} (${newest.source})` };
}
