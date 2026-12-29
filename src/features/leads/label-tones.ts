import type { LeadLabel } from "@/features/leads/lead-options";

/** The colour name of each label, for the leads table's Label box and the drawer's label tag (globals.css). UI only. */
export const LABEL_TONES = { Hot: "hot", Warm: "warm", Cold: "cold", "Not Interested": "not-interested" } as const satisfies Record<LeadLabel, string>;
