import type { LeadStatus } from "@/features/leads/lead-options";

/** The sales stage each status belongs to, with the colour of its dot. Display only: a stage is never saved. */
export type LeadStage = "New" | "Trying to reach" | "Details shared" | "Site visit" | "Deciding" | "Won" | "Lost";

export const LEAD_STAGES = {
  "New Lead": "New",
  Working: "New",
  "Didn't pick the call": "Trying to reach",
  "Not reachable": "Trying to reach",
  "Details send via WhatsApp": "Details shared",
  "WhatsApp Done": "Details shared",
  "Site visit pending": "Site visit",
  "Site visit done": "Site visit",
  "Final call": "Deciding",
  "Asking Time for Taking Decision": "Deciding",
  "Next project": "Deciding",
  Sale: "Won",
  Closed: "Won",
  Disqualified: "Lost",
  Archived: "Lost",
} as const satisfies Record<LeadStatus, LeadStage>;

export const STAGE_DOTS: Record<LeadStage, string> = {
  New: "#f4b52a", "Trying to reach": "#92400e", "Details shared": "#0f766e", "Site visit": "#7c3aed",
  Deciding: "#be185d", Won: "#15803d", Lost: "#6b7280",
};
