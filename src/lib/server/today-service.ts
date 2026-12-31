import "server-only";

import type { ShownLeadLabel, LeadStatus, TaskRepeatRule } from "@/features/leads/lead-options";
import { AppError } from "@/lib/server/app-error";
import type { CrmAccessGranted } from "@/lib/server/auth/access";
import { resolveTenantTimezone } from "@/lib/server/lead-query-service";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";

export interface TodayTask { id: string; title: string; dueAt: string; repeatRule: TaskRepeatRule; }
export interface TodayLead {
  leadId: string; leadName: string | null; phone: string | null; email: string | null;
  status: LeadStatus; label: ShownLeadLabel; adName: string | null; facebookPage: string | null;
  arrivedAt: string; assignedUserId: string | null; ownerName: string | null;
  /** Calendar days on the company clock since the follow-up was due (a New Lead: since it arrived). */
  daysLate: number;
  /** "Going cold" rows only: the last note, status change or task change, else the arrival. */
  lastActivityAt: string | null;
  /** The open follow-up task; null for a New Lead nobody has called yet. */
  task: TodayTask | null;
}
export interface TodayOverview {
  /** In the order to call. Long lists are capped; the totals are not. */
  calls: TodayLead[]; visits: TodayLead[]; cold: TodayLead[];
  callsTotal: number; visitsTotal: number; coldTotal: number;
  hotOpen: number; sales: number;
  timezone: string; isOwner: boolean;
}

const LIST_LIMIT = 50;

/**
 * The Today page in one read (see get_today_overview in supabase/migrations/20261230120000_today_overview.sql).
 * Same scope as the Tasks page: an employee gets only their own leads, the company owner everyone's, decided here
 * from the verified session and never from the request.
 */
export async function getTodayOverview(access: CrmAccessGranted): Promise<TodayOverview> {
  const isOwner = access.membershipRole === "owner";
  const [timezone, { data, error }] = await Promise.all([
    resolveTenantTimezone(access),
    getSupabaseAdminClient().rpc("get_today_overview", {
      p_tenant_id: access.tenantId, p_owner_user_id: isOwner ? null : access.userId, p_limit: LIST_LIMIT,
    }),
  ]);
  if (error || !data) throw new AppError("Today's list could not be loaded.", { status: 500, code: "TODAY_QUERY_FAILED" });
  return { ...(data as Omit<TodayOverview, "timezone" | "isOwner">), timezone, isOwner };
}
