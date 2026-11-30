import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import type { RoofandFloorLeadOutcome } from "@/lib/roofandfloor/roofandfloor";
import { checkRoofandFloorRate } from "@/lib/server/roofandfloor/roofandfloor-rate-limit";
import { ROOFANDFLOOR_PAYLOAD_MESSAGES, RoofandFloorPayloadError, MAX_ROOFANDFLOOR_WEBHOOK_BODY_BYTES, isEmptyRoofandFloorRequest, mapRoofandFloorLead } from "@/lib/server/roofandfloor/roofandfloor-lead-mapper";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";

/** The URL token: 32 random bytes, base64url without padding (43 characters). */
export const ROOFANDFLOOR_WEBHOOK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * What the RoofandFloor webhook answers.
 *   200 "Lead received"  saved (`duplicate`: already saved, or added as a note to the lead with this phone).
 *   400 / 415            not saved: no lead could be read from it (no mobile/email, not one lead object...) / a body
 *                        that is not JSON, form data or URL parameters. The raw copy is kept and listed under Failed
 *                        requests in the card. Never 200: 200 means the lead was saved.
 *   200 "Webhook ready"  an empty URL check.
 *   401                  an API-Key header was sent and it is not this company's key: not saved. The raw copy is kept
 *                        and listed under Failed requests ("Wrong API key"), so the owner sees the wrong setup.
 *   404 / 413            a wrong, replaced or expired URL / a body over 64 KB: never accepted as sent.
 *   429                  too many leads this minute (try again after `retryAfterSeconds`).
 *   500                  a failure on our side; RoofandFloor may retry, and a retry of the same enquiry is never saved twice.
 */
export type RoofandFloorIntakeResult =
  | { status: 200; message: "Lead received"; duplicate: boolean; outcome: RoofandFloorLeadOutcome; leadId: string }
  | { status: 200; message: "Webhook ready" }
  | { status: 400 | 401 | 404 | 413 | 415 | 500; message: string }
  | { status: 429; message: string; retryAfterSeconds: number };

export interface IncomingRoofandFloorRequest {
  method: "GET" | "POST";
  headers: Headers;
  /** The URL parameters (a repeated one is a list). */
  query: Record<string, unknown>;
  rawBody: string;
}

/** The integration the URL token belongs to (find_roofandfloor_integration), and which of its URLs was used. */
export interface RoofandFloorIntegrationMatch {
  id: string;
  tenant_id: string;
  field_mapping: unknown;
  url_version: "current" | "previous";
}

/**
 * What the request log's error_message says when a request was not saved (besides ROOFANDFLOOR_PAYLOAD_MESSAGES). The
 * Integrations card turns each into a short label (roofandfloor-integration-service.ts).
 */
export const ROOFANDFLOOR_LOG_MESSAGES = {
  urlReplaced: "This webhook URL is no longer active.",
  serverError: "Temporary failure on our side. RoofandFloor may send it again.",
  /** Also the 401 reply's "reason". */
  wrongApiKey: "Wrong API key.",
} as const;

/** The optional header RoofandFloor may send with each lead: the same secret as the URL token (the spec page says so). */
export const ROOFANDFLOOR_API_KEY_HEADER = "api-key";

const UNKNOWN_WEBHOOK = "Unknown webhook.";
const TEMPORARY_FAILURE = "Temporary failure, retry later.";
const MAX_LOGGED_HEADERS = 50;
const MAX_LOGGED_HEADER_LENGTH = 1000;
// Headers added by our own hosting, not sent by RoofandFloor: they would only fill the log. The sender's IP is kept in
// its own column (source_ip).
const DROPPED_HEADER = /^(x-vercel-|x-middleware-|x-invoke-|x-nextjs-|x-invocation-id$|x-matched-path$|x-real-ip$|x-forwarded-host$|x-forwarded-proto$|x-forwarded-port$|forwarded$)/;
// Anything that may carry a credential is logged as hidden, never as sent.
const HIDDEN_HEADER = /(cookie|authorization|token|secret|key|signature|password|auth|session|credential)/;

/** SHA-256 of the URL token, as stored in roofandfloor_integrations.url_token_hash / previous_url_token_hash. */
export function hashRoofandFloorWebhookToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export class RoofandFloorLeadIntakeService {
  /** A request to /api/webhooks/roofandfloor/<token>. The company comes only from the token, never from the request. */
  public async ingestFromWebhook(urlToken: string, request: IncomingRoofandFloorRequest): Promise<RoofandFloorIntakeResult> {
    if (!ROOFANDFLOOR_WEBHOOK_TOKEN_PATTERN.test(urlToken)) return { status: 404, message: UNKNOWN_WEBHOOK };
    // The real size too: a chunked post carries no content-length for the route to check.
    if (Buffer.byteLength(request.rawBody, "utf8") > MAX_ROOFANDFLOOR_WEBHOOK_BODY_BYTES) return { status: 413, message: "Payload too large." };

    const tokenHash = hashRoofandFloorWebhookToken(urlToken);
    const { data, error } = await getSupabaseAdminClient().rpc("find_roofandfloor_integration", { p_token_hash: tokenHash });
    if (error) return failure("INTEGRATION_LOOKUP_FAILED");
    const match = (Array.isArray(data) ? data[0] : data) as RoofandFloorIntegrationMatch | null | undefined;
    // Not logged: a request that does not reach a company's integration must never fill anyone's log.
    if (!match) return { status: 404, message: UNKNOWN_WEBHOOK };
    return this.ingestForIntegration(match, tokenHash, request);
  }

  /**
   * One request for a known, active integration. The raw request is written to roofandfloor_webhook_logs BEFORE it is read,
   * so an enquiry that cannot be read (unexpected field names, a new format) is never lost: our support team keeps its
   * copy, and the owner sees it under Failed requests in the card.
   */
  public async ingestForIntegration(integration: RoofandFloorIntegrationMatch, tokenHash: string, request: IncomingRoofandFloorRequest): Promise<RoofandFloorIntakeResult> {
    const tenantId = integration.tenant_id;

    const rate = await checkRoofandFloorRate(integration.id);
    if (!rate.allowed) {
      log("RATE_LIMITED", tenantId);
      return { status: 429, message: "Too many leads. Try again shortly.", retryAfterSeconds: rate.retryAfterSeconds };
    }
    const contentType = request.headers.get("content-type");
    const leadRequest = { method: request.method, contentType, query: request.query, rawBody: request.rawBody };
    const db = getSupabaseAdminClient();
    // The raw copy as the log keeps it (the API-Key header itself is stored as "[hidden]").
    const logCopy = {
      tenant_id: tenantId,
      integration_id: integration.id,
      http_method: request.method,
      url_version: integration.url_version,
      headers: loggableRoofandFloorHeaders(request.headers),
      query_params: request.query,
      raw_body: request.rawBody,
      content_type: clip(contentType, 300),
      user_agent: clip(request.headers.get("user-agent"), 500),
      source_ip: clip(roofandfloorSourceIp(request.headers), 100),
    };

    // The optional API-Key header, checked before anything else (an empty URL check too, so a wrong setup shows at once).
    const apiKey = await checkRoofandFloorApiKey(request.headers, tokenHash, integration.id);
    if (apiKey === "lookup_failed") return failure("API_KEY_LOOKUP_FAILED", tenantId);
    if (apiKey === "wrong") {
      log("WRONG_API_KEY", tenantId);
      const { error: wrongKeyLogError } = await db.from("roofandfloor_webhook_logs").insert({
        ...logCopy, status: "failed", error_message: ROOFANDFLOOR_LOG_MESSAGES.wrongApiKey, processed_at: new Date().toISOString(),
      });
      if (wrongKeyLogError) log("LOG_WRITE_FAILED", tenantId);
      return { status: 401, message: ROOFANDFLOOR_LOG_MESSAGES.wrongApiKey };
    }

    // A URL check (nothing sent at all): nothing to save or log.
    if (isEmptyRoofandFloorRequest(leadRequest)) {
      log("EMPTY_REQUEST", tenantId);
      return { status: 200, message: "Webhook ready" };
    }

    const { data: logRow, error: logError } = await db.from("roofandfloor_webhook_logs")
      .insert(logCopy)
      .select("id")
      .single();
    // Without its raw copy the lead is not taken: RoofandFloor is told to retry, so nothing is saved unseen.
    if (logError || !logRow) return failure("LOG_WRITE_FAILED", tenantId);
    const logId = String((logRow as { id: unknown }).id);

    let lead;
    try {
      lead = await mapRoofandFloorLead(leadRequest, { fieldMapping: integration.field_mapping });
    } catch (mapError) {
      if (mapError instanceof RoofandFloorPayloadError) return notReadable(logId, tenantId, mapError.message);
      await markFailed(logId, tenantId, ROOFANDFLOOR_LOG_MESSAGES.serverError);
      return failure("LEAD_MAP_FAILED", tenantId);
    }

    const { data: outcome, error: ingestError } = await db.rpc("ingest_roofandfloor_lead", {
      p_tenant_id: tenantId,
      p_integration_id: integration.id,
      p_log_id: logId,
      p_token_hash: tokenHash,
      p_lead_ref: lead.leadRef,
      p_project_name: lead.projectName,
      p_enquiry_summary: lead.enquirySummary,
      p_field_data: lead.fieldData,
      p_raw_payload: lead.rawPayload,
    });
    if (ingestError) {
      // The URL was replaced, expired or stopped between the lookup and the save.
      if (ingestError.code === "P0002") {
        await markFailed(logId, tenantId, ROOFANDFLOOR_LOG_MESSAGES.urlReplaced);
        return { status: 404, message: UNKNOWN_WEBHOOK };
      }
      // The database's own check: no usable mobile and no email (e.g. a phone with no digits).
      if (ingestError.code === "22023") return notReadable(logId, tenantId, ROOFANDFLOOR_PAYLOAD_MESSAGES.noContact);
      await markFailed(logId, tenantId, ROOFANDFLOOR_LOG_MESSAGES.serverError);
      return failure("LEAD_INGEST_FAILED", tenantId);
    }
    const result = outcome as { outcome?: unknown; lead_id?: unknown } | null;
    const kind: RoofandFloorLeadOutcome = result?.outcome === "merged" || result?.outcome === "duplicate" ? result.outcome : "stored";
    log(kind === "stored" ? "LEAD_STORED" : kind === "merged" ? "LEAD_MERGED" : "DUPLICATE_LEAD", tenantId);
    return { status: 200, message: "Lead received", duplicate: kind !== "stored", outcome: kind, leadId: String(result?.lead_id ?? "") };
  }
}

/** Not saved: kept, listed as failed, answered 415 for an unsupported body and 400 otherwise (see RoofandFloorIntakeResult). */
async function notReadable(logId: string, tenantId: string, message: string): Promise<RoofandFloorIntakeResult> {
  log("NOT_READABLE", tenantId);
  await markFailed(logId, tenantId, message);
  return { status: message === ROOFANDFLOOR_PAYLOAD_MESSAGES.unsupportedType ? 415 : 400, message };
}

/**
 * The optional API-Key header (the spec: "If an API-Key header is also sent, it must be this account's key").
 *   absent         not sent, or sent empty: the URL token alone authenticates the request.
 *   match          the key of this URL; or, during the 7-day handover after a Regenerate, the key of this same
 *                  company's other URL (RoofandFloor may update the URL and the key at different times, and a real lead
 *                  must not be refused for that).
 *   wrong          any other value.
 *   lookup_failed  the handover lookup could not be done (answered 500, so RoofandFloor retries).
 * Compared as SHA-256 hashes in constant time.
 */
async function checkRoofandFloorApiKey(headers: Headers, tokenHash: string, integrationId: string): Promise<"absent" | "match" | "wrong" | "lookup_failed"> {
  const sent = headers.get(ROOFANDFLOOR_API_KEY_HEADER)?.trim();
  if (!sent) return "absent";
  const sentHash = hashRoofandFloorWebhookToken(sent);
  if (timingSafeEqual(Buffer.from(sentHash, "hex"), Buffer.from(tokenHash, "hex"))) return "match";
  if (!ROOFANDFLOOR_WEBHOOK_TOKEN_PATTERN.test(sent)) return "wrong";
  const { data, error } = await getSupabaseAdminClient().rpc("find_roofandfloor_integration", { p_token_hash: sentHash });
  if (error) return "lookup_failed";
  const match = (Array.isArray(data) ? data[0] : data) as RoofandFloorIntegrationMatch | null | undefined;
  return match && match.id === integrationId ? "match" : "wrong";
}

/**
 * The request headers as the log keeps them: our hosting's own headers dropped, anything that may carry a credential
 * hidden, at most 50, each at most 1,000 characters.
 */
export function loggableRoofandFloorHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  let count = 0;
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    if (DROPPED_HEADER.test(key)) continue;
    if (count >= MAX_LOGGED_HEADERS) break;
    result[key] = HIDDEN_HEADER.test(key) ? "[hidden]" : value.slice(0, MAX_LOGGED_HEADER_LENGTH);
    count += 1;
  }
  return result;
}

/** The sender's IP as our hosting saw it: the first x-forwarded-for value, else x-real-ip. */
export function roofandfloorSourceIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || null;
}

function clip(value: string | null, max: number): string | null {
  const text = value?.trim();
  return text ? text.slice(0, max) : null;
}

/** Best effort: a log row left "received" still shows under Failed requests ("Not saved") after a few minutes. */
async function markFailed(logId: string, tenantId: string, message: string): Promise<void> {
  try {
    const { error } = await getSupabaseAdminClient().from("roofandfloor_webhook_logs")
      .update({ status: "failed", error_message: message.slice(0, 500), processed_at: new Date().toISOString() })
      .eq("id", logId)
      .eq("tenant_id", tenantId)
      .eq("status", "received");
    if (error) log("LOG_UPDATE_FAILED", tenantId);
  } catch {
    log("LOG_UPDATE_FAILED", tenantId);
  }
}

function failure(code: string, tenantId?: string): RoofandFloorIntakeResult {
  log(code, tenantId);
  return { status: 500, message: TEMPORARY_FAILURE };
}

// Ids and codes only: never an answer, a phone number, an email or the URL token.
function log(code: string, tenantId?: string): void {
  const line = JSON.stringify({ operation: "roofandfloor_lead_webhook", code, ...(tenantId ? { tenant_id: tenantId } : {}) });
  if (code.endsWith("FAILED")) console.error(line);
  else console.info(line);
}
