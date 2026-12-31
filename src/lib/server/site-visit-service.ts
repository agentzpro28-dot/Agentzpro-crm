import "server-only";

import type { LeadDetails } from "@/features/leads/lead-details";
import type { ShownLeadLabel, LeadStatus } from "@/features/leads/lead-options";
import { zonedDateTime } from "@/features/leads/task-schedule";
import type { FeedbackResult, Pickup, VisitList, VisitResult } from "@/features/site-visits/visit-options";
import { AppError } from "@/lib/server/app-error";
import type { CrmAccessGranted } from "@/lib/server/auth/access";
import { resolveTenantTimezone } from "@/lib/server/lead-query-service";
import type { TaskDue } from "@/lib/server/lead-timeline-service";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";

export interface PlannedVisit extends Pickup {
  taskId: string; dueAt: string;
  /** False when the visit was marked done elsewhere (Tasks, the lead details) and only its feedback is missing. */
  open: boolean;
  repeats: boolean;
}
export interface SiteVisitRow extends LeadDetails {
  leadId: string; leadName: string | null; phone: string | null; email: string | null;
  status: LeadStatus; label: ShownLeadLabel; adName: string | null; facebookPage: string | null;
  assignedUserId: string | null; ownerName: string | null;
  /** Null only in "undated". */
  visit: PlannedVisit | null;
  result: FeedbackResult | null; resultAt: string | null;
  /** The lead's open task, when that is not this visit. */
  nextTask: { title: string; dueAt: string; repeats: boolean } | null;
}
export type SiteVisitLists = Record<VisitList, SiteVisitRow[]>;
export interface SiteVisitPage extends SiteVisitLists {
  /** Count every row, also those not sent. open / today: visits not done yet, and those of them dated today. */
  totals: Record<VisitList | "open" | "today", number>;
  timezone: string; isOwner: boolean;
}
export type VisitLimits = Partial<Record<VisitList, number>>;

export type SiteVisitChange =
  | { action: "pickup"; taskId: string; pickup: Pickup }
  | { action: "reschedule"; taskId: string; due: TaskDue }
  | { action: "set_date"; due: TaskDue }
  | { action: "result"; taskId: string; result: VisitResult; next?: TaskDue & { title: string } };

/**
 * The database functions work out what this member may see and change from their own membership; the ids passed here come
 * from the verified session. See supabase/migrations/20261231120000_site_visits.sql.
 */
export async function getSiteVisits(access: CrmAccessGranted, limits: VisitLimits): Promise<SiteVisitPage> {
  const [timezone, { data, error }] = await Promise.all([
    resolveTenantTimezone(access),
    getSupabaseAdminClient().rpc("get_site_visits", { p_tenant_id: access.tenantId, p_actor_user_id: access.userId, p_limits: limits }),
  ]);
  if (error?.code === "42501") throw forbidden();
  if (error || !data) throw new AppError("Site visits could not be loaded.", { status: 500, code: "SITE_VISITS_QUERY_FAILED", retryable: true });
  return { ...(data as Omit<SiteVisitPage, "timezone" | "isOwner">), timezone, isOwner: access.membershipRole === "owner" };
}

export async function changeSiteVisit(access: CrmAccessGranted, leadId: string, change: SiteVisitChange): Promise<void> {
  const ids = { p_tenant_id: access.tenantId, p_lead_id: leadId, p_actor_user_id: access.userId };
  const db = getSupabaseAdminClient();
  const save = async () => {
    switch (change.action) {
      case "pickup":
        return db.rpc("save_site_visit_pickup", {
          ...ids, p_task_id: change.taskId, p_pickup_type: change.pickup.pickupType, p_driver_name: change.pickup.driverName,
          p_driver_phone: change.pickup.driverPhone, p_pickup_time: change.pickup.pickupTime, p_pickup_place: change.pickup.pickupPlace,
        });
      case "reschedule":
        return db.rpc("reschedule_site_visit", { ...ids, p_task_id: change.taskId, p_due_at: await futureInstant(access, change.due) });
      case "set_date":
        return db.rpc("set_site_visit_date", { ...ids, p_due_at: await futureInstant(access, change.due) });
      case "result":
        return db.rpc("record_site_visit_result", {
          ...ids, p_task_id: change.taskId, p_result: change.result,
          p_next_title: change.next?.title ?? null, p_next_due_at: change.next ? await futureInstant(access, change.next) : null,
        });
    }
  };
  const { error } = await save();
  if (error) throw saveError(error);
}

/** The chosen date and time on the company clock. The database refuses a past time too. */
async function futureInstant(access: CrmAccessGranted, due: TaskDue): Promise<string> {
  const instant = zonedDateTime(due.dueDate, due.dueTime, await resolveTenantTimezone(access));
  if (instant.getTime() <= Date.now()) throw inPast();
  return instant.toISOString();
}

const inPast = () => new AppError("Choose a time later than now.", { status: 422, code: "DUE_IN_PAST" });
const forbidden = () => new AppError("You are not allowed to change visits for this company.", { status: 403, code: "SITE_VISIT_FORBIDDEN" });
const changed = (message: string, code: string) => new AppError(message, { status: 409, code });

function saveError(error: { code?: string; message?: string }): AppError {
  switch (error.code) {
    case "SV404": return new AppError("This visit was not found.", { status: 404, code: "SITE_VISIT_NOT_FOUND" });
    case "SV001": return changed("The result of this visit is already recorded.", "SITE_VISIT_RECORDED");
    case "SV002": return changed("This lead is already won or lost.", "LEAD_CLOSED");
    case "SV003": return changed("Feedback opens on the day of the visit.", "SITE_VISIT_TOO_EARLY");
    case "SV004": case "23505": return changed("This lead has another open task. Complete or cancel it first.", "OPEN_TASK_EXISTS");
    case "SV005": return changed("This lead already has a visit date.", "SITE_VISIT_EXISTS");
    case "SV006": return changed("This lead has a repeating task. Close it in the lead first.", "REPEATING_TASK_OPEN");
    case "SV007": case "55000": return changed("This visit is already closed.", "SITE_VISIT_CLOSED");
    case "42501": return forbidden();
    case "22023": return error.message?.includes("must be in the future") ? inPast() : new AppError("Request data is invalid.", { status: 400, code: "INVALID_REQUEST" });
    case "23514": return new AppError("Request data is invalid.", { status: 400, code: "INVALID_REQUEST" });
    default: return new AppError("This could not be saved. Try again.", { status: 500, code: "SITE_VISIT_SAVE_FAILED", retryable: true });
  }
}
