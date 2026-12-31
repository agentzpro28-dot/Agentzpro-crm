// The words of the Site visits page, shared by the page, the API checks and the server. Keep the codes and the limits in
// step with supabase/migrations/20261231120000_site_visits.sql, which also decides what each result does to the lead.
export const PICKUP_TYPES = ["not_needed", "pickup_booked", "buyer_drives"] as const;
export type PickupType = (typeof PICKUP_TYPES)[number];
export const PICKUP_LABELS: Record<PickupType, string> = { not_needed: "Not needed", pickup_booked: "Pickup booked", buyer_drives: "Buyer drives" };

export const FEEDBACK_RESULTS = ["loved_it", "price_high", "needs_time", "not_suitable"] as const;
export type FeedbackResult = (typeof FEEDBACK_RESULTS)[number];
export const FEEDBACK_LABELS: Record<FeedbackResult, string> = { loved_it: "Loved it", price_high: "Price is high", needs_time: "Needs time", not_suitable: "Not suitable" };

/** These two save only with a next step chosen by the team; the others get a call the next day at 11:00 am. */
export const RESULTS_NEEDING_NEXT_STEP = ["not_suitable", "no_show"] as const;
export type VisitResult = FeedbackResult | "no_show";
export const VISIT_RESULTS = [...FEEDBACK_RESULTS, "no_show"] as const satisfies readonly VisitResult[];

export function needsNextStep(result: VisitResult): boolean {
  return (RESULTS_NEEDING_NEXT_STEP as readonly VisitResult[]).includes(result);
}

export const DRIVER_NAME_MAX = 100;
export const DRIVER_PHONE_MAX = 30;
export const PICKUP_PLACE_MAX = 200;

export const VISIT_LISTS = ["planned", "waiting", "undated", "feedback"] as const;
export type VisitList = (typeof VISIT_LISTS)[number];
/** Rows each list starts with, and how many "Show more" adds. */
export const LIST_PAGE = 50;
export const LIST_MAX = 1000;

export interface Pickup {
  pickupType: PickupType; driverName: string | null; driverPhone: string | null;
  /** HH:mm on the visit's own day. */
  pickupTime: string | null;
  pickupPlace: string | null;
}
