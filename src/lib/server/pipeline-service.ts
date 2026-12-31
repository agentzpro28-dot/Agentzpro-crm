import "server-only";

import type { LeadDetails } from "@/features/leads/lead-details";
import type { ShownLeadLabel, LeadStatus } from "@/features/leads/lead-options";
import type { LeadStage } from "@/features/today/lead-stages";
import { AppError } from "@/lib/server/app-error";
import type { CrmAccessGranted } from "@/lib/server/auth/access";
import { resolveTenantTimezone } from "@/lib/server/lead-query-service";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";

export interface PipelineCard extends LeadDetails {
  leadId: string; leadName: string | null; phone: string | null; email: string | null;
  status: LeadStatus; label: ShownLeadLabel; adName: string | null; facebookPage: string | null;
  assignedUserId: string | null; ownerName: string | null;
}
/** Count and budget (whole rupees) cover the whole column; the cards are its first ones. */
export interface PipelineColumn { count: number; budget: number; cards: PipelineCard[] }
export interface PipelineBoard { columns: Partial<Record<LeadStage, PipelineColumn>>; timezone: string; isOwner: boolean }
export interface PipelineRequest { includeLost: boolean; limits: Partial<Record<LeadStage, number>> }

/**
 * The Pipeline page in one read (see get_pipeline_board in supabase/migrations/20261230180000_pipeline_board.sql).
 * Same scope as Today and Tasks: an employee gets only their own leads, the company owner everyone's, decided here
 * from the verified session and never from the request.
 */
export async function getPipelineBoard(access: CrmAccessGranted, request: PipelineRequest): Promise<PipelineBoard> {
  const isOwner = access.membershipRole === "owner";
  const [timezone, { data, error }] = await Promise.all([
    resolveTenantTimezone(access),
    getSupabaseAdminClient().rpc("get_pipeline_board", {
      p_tenant_id: access.tenantId, p_owner_user_id: isOwner ? null : access.userId,
      p_include_lost: request.includeLost, p_limits: request.limits,
    }),
  ]);
  if (error || !data) throw new AppError("The pipeline could not be loaded.", { status: 500, code: "PIPELINE_QUERY_FAILED" });
  return { columns: data as PipelineBoard["columns"], timezone, isOwner };
}
