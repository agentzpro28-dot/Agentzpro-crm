import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LeadAiScoreCard } from "@/features/leads/lead-ai-score-card";

describe("LeadAiScoreCard", () => {
  it("shows the score, label and reasons, and nothing about the team while the label is the AI's", () => {
    render(<LeadAiScoreCard score={{ state: "scored", score: 82, label: "Hot", reasons: ["Buying within 1 month", "Loan ready"], teamLabel: null }} />);
    expect(screen.getByText("82").parentElement).toHaveTextContent("82 out of 100");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Buying within 1 month", "Loan ready"]);
    expect(screen.queryByText(/Your team changed/)).not.toBeInTheDocument();
  });
  it("shows a score of 0, but no number for a lead labelled before scores were kept", () => {
    const { rerender } = render(<LeadAiScoreCard score={{ state: "scored", score: 0, label: "Cold", reasons: [], teamLabel: null }} />);
    expect(screen.getByText("0")).toBeInTheDocument();
    rerender(<LeadAiScoreCard score={{ state: "scored", score: null, label: "Warm", reasons: ["Budget fits"], teamLabel: null }} />);
    expect(screen.queryByText(/out of 100/)).not.toBeInTheDocument();
    expect(screen.getByText("Budget fits")).toBeInTheDocument();
  });
  it("says when the team changed the label", () => {
    render(<LeadAiScoreCard score={{ state: "scored", score: 82, label: "Hot", reasons: [], teamLabel: "Cold" }} />);
    expect(screen.getByText("Hot")).toBeInTheDocument();
    expect(screen.getByText("Your team changed the label to Cold.")).toBeInTheDocument();
  });
  it.each([["waiting", "Not scored yet."], ["by_hand", "Added by your team. No AI score."], ["team", "Labelled by your team. No AI score."], ["unavailable", "The AI score could not be loaded."]] as const)("%s", (state, text) => {
    render(<LeadAiScoreCard score={{ state }} />);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
