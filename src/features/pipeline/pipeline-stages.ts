import type { LeadStatus } from "@/features/leads/lead-options";
import { LEAD_STAGES, type LeadStage } from "@/features/today/lead-stages";

/** The board's columns, left to right. "Lost" is added by its own switch. */
export const BOARD_STAGES = ["New", "Trying to reach", "Details shared", "Site visit", "Deciding", "Won"] as const satisfies readonly LeadStage[];
export const ALL_STAGES = [...BOARD_STAGES, "Lost"] as const satisfies readonly LeadStage[];

/** Cards each column starts with, and how many "Show more" adds. */
export const COLUMN_PAGE = 50;
export const COLUMN_MAX = 1000;

/** The status a lead gets when it is moved into a column. "Working" for New: a "New Lead" cannot hold a task. */
export const STAGE_ENTRY: Record<LeadStage, LeadStatus> = {
  New: "Working", "Trying to reach": "Didn't pick the call", "Details shared": "Details send via WhatsApp",
  "Site visit": "Site visit pending", Deciding: "Final call", Won: "Sale", Lost: "Disqualified",
};

/** One step with an arrow, or null at the end of the board. A pending site visit is done before the lead moves on. */
export function nextStatus(status: LeadStatus): LeadStatus | null {
  if (status === "Site visit pending") return "Site visit done";
  const index = (BOARD_STAGES as readonly LeadStage[]).indexOf(LEAD_STAGES[status]);
  return index >= 0 && index < BOARD_STAGES.length - 1 ? STAGE_ENTRY[BOARD_STAGES[index + 1]] : null;
}

export function previousStatus(status: LeadStatus): LeadStatus | null {
  if (status === "Site visit done") return "Site visit pending";
  const index = (BOARD_STAGES as readonly LeadStage[]).indexOf(LEAD_STAGES[status]);
  return index > 0 ? STAGE_ENTRY[BOARD_STAGES[index - 1]] : null;
}

/** The "Next" line of a card: a fixed rule per status, no AI. */
export const NEXT_STEP: Record<LeadStatus, string> = {
  "New Lead": "Call today and ask for a visit",
  Working: "Call and note what they need",
  "Didn't pick the call": "Try WhatsApp, then call at 6 pm",
  "Not reachable": "Check the number, then try WhatsApp",
  "Details send via WhatsApp": "Call and ask for a visit",
  "WhatsApp Done": "Call and ask for a visit",
  "Site visit pending": "Confirm the visit time",
  "Site visit done": "Share the final price",
  "Final call": "Ask for the decision",
  "Asking Time for Taking Decision": "Agree a date to call back",
  "Next project": "Tell them about the next project",
  Sale: "Send the paperwork list",
  Closed: "Nothing to do",
  Disqualified: "Nothing to do",
  Archived: "Nothing to do",
};
