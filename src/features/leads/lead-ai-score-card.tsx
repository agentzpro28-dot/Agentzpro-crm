import { Sparkles } from "lucide-react";
import { useId } from "react";
import type { LeadAiScore } from "@/features/leads/ai-score";
import { LABEL_TONES } from "@/features/leads/label-tones";

const EMPTY_TEXT: Record<Exclude<LeadAiScore["state"], "scored">, string> = {
  waiting: "Not scored yet.",
  by_hand: "Added by your team. No AI score.",
  team: "Labelled by your team. No AI score.",
  unavailable: "The AI score could not be loaded.",
};

/** The score AI gave the lead when it arrived, and why. Read-only; `label` is the lead's label now, which the team may have changed. */
export function LeadAiScoreCard({ score, label }: { score: LeadAiScore; label?: string }) {
  const headingId = useId();
  return <section className="mvp-form-answers" aria-labelledby={headingId}>
    <header className="mvp-form-answers__head">
      <span className="mvp-form-answers__icon" aria-hidden="true"><Sparkles size={16} /></span>
      <h3 id={headingId}>AI score</h3>
      {score.state === "scored" ? <span className={`mvp-pill mvp-pill--${(LABEL_TONES as Record<string, string>)[score.label] ?? "gray"} mvp-ai-score__label`}>{score.label}</span> : null}
    </header>
    {score.state !== "scored" ? <p className="mvp-form-answers__empty">{EMPTY_TEXT[score.state]}</p> : <div className="mvp-ai-score">
      {score.score !== null ? <p className="mvp-ai-score__number"><strong>{score.score}</strong><span> out of 100</span></p> : null}
      {score.reasons.length ? <ul className="mvp-ai-score__reasons">{score.reasons.map((reason, index) => <li key={`${index}-${reason}`}>{reason}</li>)}</ul> : null}
      {label && label !== score.label ? <p className="mvp-form-answers__empty">Your team changed the label to {label}.</p> : null}
    </div>}
  </section>;
}
