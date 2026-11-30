/**
 * RoofandFloor, the real-estate portal, pushes each enquiry to the company's own secret URL
 * (/api/webhooks/roofandfloor/<token>). RoofandFloor is a pipeline of its own: its tables (roofandfloor_integrations,
 * roofandfloor_webhook_logs), its functions (save_roofandfloor_url, find_roofandfloor_integration, ingest_roofandfloor_lead), its field
 * reader, rate limit, services, API and card share no code with any other lead platform. Its leads are saved in
 * lead_data with lead_source "roofandfloor".
 */
export const ROOFANDFLOOR_LABEL = "RoofandFloor";
/** The lead's name when RoofandFloor sends none. */
export const ROOFANDFLOOR_DEFAULT_LEAD_NAME = "RoofandFloor Lead";
/** How long the old URL keeps working after the owner regenerates it (save_roofandfloor_url in the migration). */
export const ROOFANDFLOOR_PREVIOUS_URL_DAYS = 7;

/** Why a RoofandFloor request could not be saved, as the Integrations card shows it to the owner. */
export type RoofandFloorFailureReason = "Mobile number or email not found" | "Unsupported format" | "Wrong API key" | "Server error" | "Old webhook URL" | "Not saved";

/**
 * One request RoofandFloor sent that could not be saved, for the Integrations card (owner only): when, and why. The raw
 * request itself never reaches the browser; it stays in the log for our support team.
 */
export interface RoofandFloorFailedRequestView {
  id: string;
  createdAt: string;
  reason: RoofandFloorFailureReason;
}

export interface RoofandFloorOverview {
  canManage: boolean;
  /** The company created its RoofandFloor URL (it then shows in the Source filter, even if replaced or disconnected later). */
  hasIntegration: boolean;
  /** The owner disconnected RoofandFloor: every request is refused (404) until a new URL is generated. */
  disconnected: boolean;
  /**
   * Only for the owner, and only when the Integrations card asks (details): the URL to give RoofandFloor (null when its
   * stored copy cannot be read; the card then offers Regenerate), when the last lead arrived on this URL, the old URL
   * still working after a regenerate (until when, and its last lead since then) and the last 10 failed requests. Null
   * otherwise.
   */
  integration: {
    url: string | null;
    /**
     * The optional API-Key header value: the token at the end of the URL, not a second secret (null exactly when url is
     * null). It changes with the URL on a Regenerate.
     */
    apiKey: string | null;
    lastLeadAt: string | null;
    previousUrl: { validUntil: string; lastLeadAt: string | null } | null;
    /** The owner paused RoofandFloor leads: every request is refused (404) until Resume. */
    paused: boolean;
    failedRequests: RoofandFloorFailedRequestView[];
  } | null;
}

/** What became of one enquiry: stored = a new lead; merged = a note on the lead with the same phone; duplicate = a retry. */
export type RoofandFloorLeadOutcome = "stored" | "merged" | "duplicate";

/**
 * Whether the card warns that leads still arrive on the old URL: the newest lead came on the old URL (none yet on the
 * new one, or the old URL's lead is later). It comes back if RoofandFloor sends to the old URL again after the new one.
 */
export function roofandfloorLeadsStillOnOldUrl(currentLastLeadAt: string | null, previousLastLeadAt: string | null): boolean {
  if (!previousLastLeadAt) return false;
  if (!currentLastLeadAt) return true;
  return Date.parse(previousLastLeadAt) > Date.parse(currentLastLeadAt);
}
