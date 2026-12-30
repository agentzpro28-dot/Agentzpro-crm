// What the buyer wants and can spend: typed in by the team in the lead details, shown there and on the Pipeline page.
// Keep the limits in step with the checks in supabase/migrations/20261230180000_pipeline_board.sql.
export const BUYER_NEED_MAX_LENGTH = 200;
const LAKH = 100_000;
const CRORE = 10_000_000;
/** Whole rupees. */
export const BUDGET_MAX = 10_000 * CRORE;

export interface LeadDetails { need: string | null; budgetFrom: number | null; budgetTo: number | null }

/** 7500000 is "₹75 L", 77400000 is "₹7.74 Cr". */
export function formatRupees(value: number): string {
  const short = (unit: number) => (value / unit).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  // 99.996 lakh would round to "100 L", so it is already shown in crore.
  if (value >= CRORE - LAKH / 200) return `₹${short(CRORE)} Cr`;
  return value >= LAKH ? `₹${short(LAKH)} L` : `₹${value.toLocaleString("en-IN")}`;
}

/** The amount a lead counts with: its upper limit, or the lower one when only that is known. */
export function budgetOf(details: Pick<LeadDetails, "budgetFrom" | "budgetTo">): number | null {
  return details.budgetTo ?? details.budgetFrom;
}

/** What a budget box shows for a saved amount: lakhs, the way the team speaks about prices. */
export function toLakhs(value: number | null): string {
  return value === null ? "" : String(value / LAKH);
}

/** A budget box back to whole rupees: null when empty, undefined when it is not a usable amount. */
export function fromLakhs(text: string): number | null | undefined {
  const trimmed = text.replace(/,/g, "").trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,5})?$/.test(trimmed)) return undefined;
  const value = Math.round(Number(trimmed) * LAKH);
  return value >= 1 && value <= BUDGET_MAX ? value : undefined;
}
