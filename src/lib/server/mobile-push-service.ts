import "server-only";

import { Expo, type ExpoPushErrorTicket, type ExpoPushMessage, type ExpoPushTicket } from "expo-server-sdk";
import { describeNewLead, newLeadAlertText } from "@/features/leads/new-lead-alert-text";
import { AppError } from "@/lib/server/app-error";
import { evaluateCrmAccess } from "@/lib/server/auth/access";
import type { ReminderRow } from "@/lib/server/push-service";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import type { TenantRequestContext } from "@/lib/server/tenant-context";

/**
 * Phone push for the mobile app, sent through Expo's push service (Firebase for Android, APNs for iPhone).
 *
 * The app reads each message's channel, data and (new leads) Android tag, so those must stay exactly as they are here:
 * D:\AgentzPro_Mobile_App src/features/notifications/push-contract.ts.
 */

export type MobilePlatform = "android" | "ios";

/** Our project's name in Expo's PUSH_TOO_MANY_EXPERIENCE_IDS answer. */
const EXPO_EXPERIENCE = "@agentzpros-team/agentzpro";
/** The SDK sets no time limit on a request; a hanging Expo must not hold a worker. */
export const EXPO_REQUEST_TIMEOUT_MS = 15_000;
/** No new request starts after this, so a run always ends well inside pg_net's 60 s and the 5-minute claim. */
export const SEND_BUDGET_MS = 30_000;
/** Expo's own Node SDK opens at most six connections. */
const MAX_PARALLEL_REQUESTS = 6;
const CLAIM_BATCHES = 50;
/** Apple and Google refuse a push over 4096 bytes. Up to 4 bytes a character, these stay far below it. */
const MAX_TITLE_LENGTH = 250;
const MAX_BODY_LENGTH = 500;

const NEW_LEAD_TTL_SECONDS = 3600;
const REMINDER_TTL_SECONDS = { due_soon: 900, due_now: 3600 } as const;

function logPush(code: string, details: Record<string, unknown> = {}): void {
  console.error(JSON.stringify({ operation: "mobile_push", code, ...details }));
}

let missingTokenLogged = false;

/**
 * Phone push is optional: without EXPO_ACCESS_TOKEN it is skipped (one log line per server start), like web push
 * without VAPID keys. A new client for every run on purpose: the SDK cannot cancel a request, and one Expo never answers
 * keeps its place among the client's six. A shared client would then hold back every later run on this server.
 */
function getExpo(): Expo | null {
  const token = process.env.EXPO_ACCESS_TOKEN?.trim();
  if (!token) {
    if (!missingTokenLogged) logPush("EXPO_ACCESS_TOKEN_MISSING");
    missingTokenLogged = true;
    return null;
  }
  return new Expo({ accessToken: token });
}

// ---------------------------------------------------------------------------
// The phone's key
// ---------------------------------------------------------------------------

/** An Expo push key: printable characters only, so nothing the database could refuse gets past this check. */
export function isMobilePushToken(value: string): boolean {
  return value.length <= 200 && /^[\x21-\x7e]+$/.test(value) && Expo.isExpoPushToken(value);
}

/** Saves the phone's key for the signed-in member. The same key moves to whoever registers it last (a shared phone). */
export async function saveMobilePushToken(context: TenantRequestContext, input: { token: string; platform: MobilePlatform }): Promise<void> {
  const { error } = await getSupabaseAdminClient().from("mobile_push_tokens").upsert({
    tenant_id: context.tenantId, user_id: context.userId, token: input.token, platform: input.platform,
  }, { onConflict: "token" });
  if (error) throw new AppError("Notifications could not be enabled.", { status: 500, code: "PUSH_SAVE_FAILED" });
}

export async function removeMobilePushToken(context: TenantRequestContext, token: string): Promise<void> {
  const { error } = await getSupabaseAdminClient().from("mobile_push_tokens").delete()
    .eq("tenant_id", context.tenantId).eq("user_id", context.userId).eq("token", token);
  if (error) throw new AppError("Notifications could not be disabled.", { status: 500, code: "PUSH_REMOVE_FAILED" });
}

/** Whether the key is saved at all, for anyone: the app then registers it again to take it over. */
export async function isMobilePushTokenRegistered(token: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdminClient().from("mobile_push_tokens").select("id").eq("token", token).maybeSingle();
  if (error) throw new AppError("Notifications could not be checked.", { status: 500, code: "PUSH_STATUS_FAILED" });
  return data !== null;
}

// ---------------------------------------------------------------------------
// Who gets a push
// ---------------------------------------------------------------------------

interface Recipient {
  tenantId: string; userId: string; token: string;
  membershipStatus: string; tenantStatus: string; subscriptionStatus: string;
  trialEndsAt: string | null; currentPeriodEndsAt: string | null; isInternal: boolean;
}

/** The phones of members who may enter the CRM right now, by company. Same rule as signing in (evaluateCrmAccess). */
async function loadRecipients(tenantIds: string[]): Promise<Map<string, Recipient[]>> {
  const { data, error } = await getSupabaseAdminClient().rpc("list_mobile_push_recipients", { p_tenant_ids: tenantIds });
  if (error) throw new Error("RECIPIENTS_QUERY_FAILED");
  const byTenant = new Map<string, Recipient[]>();
  for (const recipient of (data ?? []) as Recipient[]) {
    const allowed = evaluateCrmAccess({
      status: "ready", tenantId: recipient.tenantId, tenantName: "", fullName: "", membershipRole: "", timezone: null,
      membershipStatus: recipient.membershipStatus, tenantStatus: recipient.tenantStatus, subscriptionStatus: recipient.subscriptionStatus,
      trialEndsAt: recipient.trialEndsAt, currentPeriodEndsAt: recipient.currentPeriodEndsAt, isInternal: recipient.isInternal,
    });
    if (allowed) byTenant.set(recipient.tenantId, [...(byTenant.get(recipient.tenantId) ?? []), recipient]);
  }
  return byTenant;
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

/** accepted: Expo took it (or named the phone gone: nothing more to do). retry: Expo was not reachable or busy. rejected: sending it again cannot help. */
type Outcome = "accepted" | "retry" | "rejected";
interface PushMessage { to: string; title: string; body: string; ttl: number; channelId: string; data: Record<string, string>; tag?: string }
interface OutgoingMessage { tenantId: string; message: PushMessage }

function clip(text: string, max: number): string {
  const characters = Array.from(text);
  return characters.length <= max ? text : `${characters.slice(0, max - 1).join("")}…`;
}

function toExpoMessage(message: PushMessage): ExpoPushMessage {
  // sound: an iPhone stays silent without it (Expo docs); Android takes the sound from the channel.
  return { ...message, title: clip(message.title, MAX_TITLE_LENGTH), body: clip(message.body, MAX_BODY_LENGTH), priority: "high", sound: "default" };
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error("Expo did not answer in time"), { code: "EXPO_TIMEOUT" })), EXPO_REQUEST_TIMEOUT_MS);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

interface ExpoFailure { code?: unknown; statusCode?: unknown; details?: unknown }

/** No HTTP status = the request never got an answer (network, timeout). 429 and 5xx pass; anything else does not fix itself. */
function isTemporary(error: ExpoFailure): boolean {
  const status = error.statusCode;
  return typeof status !== "number" || status === 429 || status >= 500;
}

/** The keys in this request that belong to another Expo project, or none when Expo did not name ours. */
function foreignTokens(error: ExpoFailure): string[] {
  if (error.code !== "PUSH_TOO_MANY_EXPERIENCE_IDS" || !error.details || typeof error.details !== "object") return [];
  const groups = Object.entries(error.details as Record<string, unknown>);
  if (!groups.some(([name]) => name === EXPO_EXPERIENCE)) return [];
  return groups.filter(([name]) => name !== EXPO_EXPERIENCE)
    .flatMap(([, tokens]) => (Array.isArray(tokens) ? tokens.filter((token): token is string => typeof token === "string") : []));
}

async function deleteTokens(tokens: string[]): Promise<void> {
  if (tokens.length === 0) return;
  const { error } = await getSupabaseAdminClient().from("mobile_push_tokens").delete().in("token", tokens);
  if (error) logPush("TOKEN_DELETE_FAILED", { count: tokens.length });
}

/** Keeps the tickets for the receipt check and removes phones Expo already knows are gone. */
async function recordTickets(messages: OutgoingMessage[], tickets: ExpoPushTicket[]): Promise<void> {
  const receipts: { ticket_id: string; token: string }[] = [];
  const gone: string[] = [];
  const refused: string[] = [];
  tickets.forEach((ticket, index) => {
    const token = messages[index].message.to;
    if (ticket.status === "ok") receipts.push({ ticket_id: ticket.id, token });
    else if ((ticket as ExpoPushErrorTicket).details?.error === "DeviceNotRegistered") gone.push(token);
    else refused.push((ticket as ExpoPushErrorTicket).details?.error ?? "UNKNOWN");
  });
  if (refused.length > 0) logPush("TICKET_ERROR", { errors: [...new Set(refused)], count: refused.length });
  await Promise.all([
    deleteTokens(gone),
    (async () => {
      if (receipts.length === 0) return;
      const { error } = await getSupabaseAdminClient().from("mobile_push_receipts").upsert(receipts, { onConflict: "ticket_id" });
      if (error) logPush("RECEIPT_SAVE_FAILED", { count: receipts.length });
    })(),
  ]);
}

/** Sends one request of up to 100 messages. Never throws. Answers false when Expo never answered: that request still holds its connection. */
async function sendChunk(expo: Expo, chunk: OutgoingMessage[], outcomes: Map<OutgoingMessage, Outcome>, mayDropForeign = true): Promise<boolean> {
  let tickets: ExpoPushTicket[];
  try {
    tickets = await withTimeout(expo.sendPushNotificationsAsync(chunk.map(({ message }) => toExpoMessage(message))));
  } catch (caught) {
    const error = (caught && typeof caught === "object" ? caught : {}) as ExpoFailure;
    const foreign = new Set(mayDropForeign ? foreignTokens(error) : []);
    if (foreign.size > 0) {
      // Expo sent nothing of this request. The other project's keys can never work here: remove them, send the rest.
      logPush("FOREIGN_PROJECT_TOKENS_REMOVED", { count: foreign.size });
      const rest = chunk.filter(({ message }) => !foreign.has(message.to));
      for (const item of chunk) if (foreign.has(item.message.to)) outcomes.set(item, "rejected");
      await deleteTokens(chunk.map(({ message }) => message.to).filter((token) => foreign.has(token)));
      return rest.length > 0 ? sendChunk(expo, rest, outcomes, false) : true;
    }
    const temporary = isTemporary(error);
    logPush("SEND_FAILED", {
      expoCode: typeof error.code === "string" ? error.code : null, status: typeof error.statusCode === "number" ? error.statusCode : null,
      temporary, count: chunk.length,
    });
    for (const item of chunk) outcomes.set(item, temporary ? "retry" : "rejected");
    return error.code !== "EXPO_TIMEOUT";
  }
  for (const item of chunk) outcomes.set(item, "accepted");
  try {
    await recordTickets(chunk, tickets);
  } catch {
    logPush("TICKETS_NOT_RECORDED", { count: chunk.length });
  }
  return true;
}

/**
 * Sends every message, one company per request, so one company's bad key can never block another's alerts. Messages not
 * started before the deadline answer "retry". Never throws.
 */
async function sendMessages(expo: Expo, messages: OutgoingMessage[], deadline: number): Promise<Map<OutgoingMessage, Outcome>> {
  const outcomes = new Map<OutgoingMessage, Outcome>();
  const byTenant = new Map<string, OutgoingMessage[]>();
  for (const item of messages) {
    const list = byTenant.get(item.tenantId);
    if (list) list.push(item); else byTenant.set(item.tenantId, [item]);
  }
  const chunks: OutgoingMessage[][] = [];
  for (const list of byTenant.values()) {
    for (let start = 0; start < list.length; start += Expo.pushNotificationChunkSizeLimit) chunks.push(list.slice(start, start + Expo.pushNotificationChunkSizeLimit));
  }
  let next = 0;
  // A sender whose request timed out stops: its connection is still taken, so its next request would only wait inside
  // the SDK and could go out after we had already counted it as not sent.
  const work = async () => {
    let connectionFree = true;
    while (connectionFree && next < chunks.length && Date.now() < deadline) connectionFree = await sendChunk(expo, chunks[next++], outcomes);
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_REQUESTS, chunks.length) }, work));
  const unsent = messages.filter((item) => !outcomes.has(item));
  for (const item of unsent) outcomes.set(item, "retry");
  if (unsent.length > 0) logPush("NOT_STARTED_IN_TIME", { count: unsent.length });
  return outcomes;
}

// ---------------------------------------------------------------------------
// Task reminders
// ---------------------------------------------------------------------------

interface ReminderDetails { id: string; tenantId: string; userId: string; kind: string; title: string | null; leadName: string | null }

/**
 * Sends the phone push for each reminder the worker just created: the web push's own words (push-service.ts). Sent
 * once, like web push. Never throws: the reminder itself is already saved.
 */
export async function sendMobileReminderPushes(rows: ReminderRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    const expo = getExpo();
    if (!expo) return;
    const deadline = Date.now() + SEND_BUDGET_MS;
    const recipients = await loadRecipients([...new Set(rows.map((row) => row.tenant_id))]);
    const due = rows.filter((row) => recipients.get(row.tenant_id)?.some((recipient) => recipient.userId === row.user_id));
    if (due.length === 0) return;
    const { data, error } = await getSupabaseAdminClient().rpc("list_mobile_push_reminders", { p_notification_ids: due.map((row) => row.id) });
    if (error) throw new Error("REMINDERS_QUERY_FAILED");
    const messages = ((data ?? []) as ReminderDetails[]).flatMap((reminder) => {
      const kind = reminder.kind === "due_now" ? "due_now" : "due_soon";
      return (recipients.get(reminder.tenantId) ?? []).filter((recipient) => recipient.userId === reminder.userId)
        .map((recipient): OutgoingMessage => ({
          tenantId: reminder.tenantId,
          message: {
            to: recipient.token,
            title: `Follow up with ${reminder.leadName ?? "this lead"} ${kind === "due_now" ? "now" : "in 15 min"}`,
            body: reminder.title ?? "Task",
            ttl: REMINDER_TTL_SECONDS[kind],
            channelId: "task-reminders",
            data: { kind, url: "/tasks", notificationId: reminder.id },
          },
        }));
    });
    await sendMessages(expo, messages, deadline);
  } catch (error) {
    logPush("REMINDER_PUSH_FAILED", { reason: error instanceof Error ? error.message : "unknown" });
  }
}

// ---------------------------------------------------------------------------
// New leads
// ---------------------------------------------------------------------------

interface ClaimedLead { lead_name: string | null; lead_source: string; lead_platform: string | null; assigned_user_id: string | null }
interface ClaimedBatch { tenantId: string; batchId: string; leads: ClaimedLead[] }
interface Claim { claimToken: string; batches: ClaimedBatch[] }
type BatchStatus = "sent" | "skipped" | "pending";

/** One notification per member for this batch, counting the leads that member is told about. Leads come newest first. */
function newLeadMessages(batch: ClaimedBatch, recipients: Recipient[]): OutgoingMessage[] {
  return recipients.flatMap((recipient) => {
    // The telecaller who added a call-in lead already knows it.
    const leads = batch.leads.filter((lead) => !(lead.lead_source === "telecaller" && lead.assigned_user_id === recipient.userId));
    if (leads.length === 0) return [];
    return [{
      tenantId: batch.tenantId,
      message: {
        to: recipient.token, ...newLeadAlertText(leads.length, describeNewLead(leads[0])), ttl: NEW_LEAD_TTL_SECONDS,
        channelId: "new-leads", tag: `new-lead:${batch.batchId}`, data: { kind: "new_lead", url: "/leads" },
      },
    }];
  });
}

function batchStatus(outcomes: Outcome[]): BatchStatus {
  if (outcomes.includes("accepted")) return "sent";
  return outcomes.includes("retry") ? "pending" : "skipped";
}

async function finishClaim(claim: Claim, status: (batch: ClaimedBatch) => BatchStatus): Promise<void> {
  const { error } = await getSupabaseAdminClient().rpc("finish_lead_push_events", {
    p_claim_token: claim.claimToken,
    p_results: claim.batches.map((batch) => ({ tenantId: batch.tenantId, batchId: batch.batchId, status: status(batch) })),
  });
  // The claim then expires after 5 minutes and is sent again; on Android the same tag replaces the first notification.
  if (error) throw new Error("FINISH_FAILED");
}

/**
 * Sends the waiting "New lead" pushes. Throws only when the database cannot be used (the worker answers 500); the
 * events then stay for the every-minute timer. Without EXPO_ACCESS_TOKEN they are skipped, so switching push on later
 * never sends old alerts.
 */
export async function sendNewLeadPushes(): Promise<void> {
  const deadline = Date.now() + SEND_BUDGET_MS;
  const expo = getExpo();
  while (Date.now() < deadline) {
    const { data, error } = await getSupabaseAdminClient().rpc("claim_lead_push_events", { p_max_batches: CLAIM_BATCHES });
    if (error || !data) throw new Error("CLAIM_FAILED");
    const claim = data as Claim;
    if (claim.batches.length === 0) return;
    if (!expo) {
      await finishClaim(claim, () => "skipped");
      continue;
    }

    let recipients: Map<string, Recipient[]>;
    try {
      recipients = await loadRecipients([...new Set(claim.batches.map((batch) => batch.tenantId))]);
    } catch (failure) {
      await finishClaim(claim, () => "pending");
      throw failure;
    }
    const messages = new Map(claim.batches.map((batch) => [batch, newLeadMessages(batch, recipients.get(batch.tenantId) ?? [])]));
    const outcomes = await sendMessages(expo, [...messages.values()].flat(), deadline);
    const status = (batch: ClaimedBatch) => batchStatus((messages.get(batch) ?? []).map((item) => outcomes.get(item) ?? "retry"));
    await finishClaim(claim, status);
    // Expo is down or busy: the timer tries again in a minute. Going on would only take the same batches again.
    if (claim.batches.some((batch) => status(batch) === "pending")) return;
  }
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

const RECEIPT_MIN_AGE_MS = 15 * 60 * 1000;
const RECEIPT_PAGE_SIZE = 1000;

/**
 * Asks Expo what happened to the pushes sent at least 15 minutes ago. Phones that are gone are removed, delivery
 * problems are logged. A ticket Expo has no answer for yet stays for the next run (deleted after a day).
 */
export async function checkMobilePushReceipts(): Promise<void> {
  const expo = getExpo();
  if (!expo) return;
  const db = getSupabaseAdminClient();
  const deadline = Date.now() + SEND_BUDGET_MS;
  const before = new Date(Date.now() - RECEIPT_MIN_AGE_MS).toISOString();
  let after = "";
  while (Date.now() < deadline) {
    const { data, error } = await db.from("mobile_push_receipts").select("ticket_id")
      .lte("sent_at", before).gt("ticket_id", after).order("ticket_id").limit(RECEIPT_PAGE_SIZE);
    if (error) throw new Error("RECEIPTS_QUERY_FAILED");
    const ids = (data ?? []).map((row) => String(row.ticket_id));
    if (ids.length === 0) return;
    after = ids[ids.length - 1];
    for (const chunk of expo.chunkPushNotificationReceiptIds(ids)) {
      if (Date.now() >= deadline) return;
      let receipts: Awaited<ReturnType<Expo["getPushNotificationReceiptsAsync"]>>;
      try {
        receipts = await withTimeout(expo.getPushNotificationReceiptsAsync(chunk));
      } catch (caught) {
        const failure = (caught && typeof caught === "object" ? caught : {}) as ExpoFailure;
        logPush("RECEIPTS_FAILED", { expoCode: typeof failure.code === "string" ? failure.code : null, status: typeof failure.statusCode === "number" ? failure.statusCode : null });
        return; // The tickets stay for the next run.
      }
      const handled = Object.keys(receipts);
      const unregistered: string[] = [];
      const problems = new Map<string, number>();
      for (const [id, receipt] of Object.entries(receipts)) {
        if (receipt.status !== "error") continue;
        const code = receipt.details?.error ?? "UNKNOWN";
        if (code === "DeviceNotRegistered") unregistered.push(id);
        else problems.set(code, (problems.get(code) ?? 0) + 1);
      }
      for (const [code, count] of problems) logPush("DELIVERY_FAILED", { error: code, count });
      if (handled.length === 0) continue;
      const { error: finishError } = await db.rpc("finish_mobile_push_receipts", { p_handled: handled, p_unregistered: unregistered });
      if (finishError) throw new Error("RECEIPTS_FINISH_FAILED");
    }
  }
}
