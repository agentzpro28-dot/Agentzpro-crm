// The AI score of a lead (0 to 100) and the label it means. The label is always worked out here, never by the model,
// so a score and a label can never disagree.
export const HOT_FROM = 60;
export const WARM_FROM = 30;
export const AI_REASONS_MAX = 4;
export const AI_REASON_MAX_LENGTH = 100;

export function labelForScore(score: number): "Hot" | "Warm" | "Cold" {
  if (score >= HOT_FROM) return "Hot";
  return score >= WARM_FROM ? "Warm" : "Cold";
}

/** What the "AI score" card shows for one lead. */
export type LeadAiScore =
  /** Scored by AI. `score` is null for a lead labelled before scores were kept; `teamLabel` is the label a person gave instead. */
  | { state: "scored"; score: number | null; label: string; reasons: string[]; teamLabel: string | null }
  /** The AI has not scored it yet. */
  | { state: "waiting" }
  /** Added by hand: never sent to the AI. */
  | { state: "by_hand" }
  /** A person chose the label before the AI got to it, so the AI never will. */
  | { state: "team" }
  /** The score could not be read just now; the rest of the lead is unaffected. */
  | { state: "unavailable" };
