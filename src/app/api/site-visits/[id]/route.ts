import { z } from "zod";
import { requireLeadId } from "@/app/api/leads/_lib/route-params";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { TASK_TITLE_MAX_LENGTH } from "@/features/leads/lead-options";
import { TIME_PATTERN } from "@/features/leads/task-schedule";
import { DRIVER_NAME_MAX, DRIVER_PHONE_MAX, PICKUP_PLACE_MAX, PICKUP_TYPES, VISIT_RESULTS, needsNextStep } from "@/features/site-visits/visit-options";
import { isValidCalendarDate } from "@/lib/date-utils";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { changeSiteVisit } from "@/lib/server/site-visit-service";

const taskId = z.uuid();
const text = (max: number) => z.string().trim().max(max).nullable().transform((value) => value || null);
const dueFields = { dueDate: z.string().refine(isValidCalendarDate), dueTime: z.string().regex(TIME_PATTERN) };
const due = z.object(dueFields).strict();

const pickup = z.object({
  pickupType: z.enum(PICKUP_TYPES), driverName: text(DRIVER_NAME_MAX), driverPhone: text(DRIVER_PHONE_MAX),
  pickupTime: z.string().regex(TIME_PATTERN).nullable(), pickupPlace: text(PICKUP_PLACE_MAX),
}).strict().refine((value) => value.pickupType === "pickup_booked" || !(value.driverName || value.driverPhone || value.pickupTime || value.pickupPlace));

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pickup"), taskId, pickup }).strict(),
  z.object({ action: z.literal("reschedule"), taskId, due }).strict(),
  z.object({ action: z.literal("set_date"), due }).strict(),
  z.object({
    action: z.literal("result"), taskId, result: z.enum(VISIT_RESULTS),
    next: z.object({ title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH), ...dueFields }).strict().optional(),
  }).strict().refine((value) => needsNextStep(value.result) === (value.next !== undefined)),
]);

// One change to a lead's site visit: its pickup, its date, or how it went. Whether this member may make it is decided by
// the database from their own membership; the lead id in the address proves nothing.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const leadId = requireLeadId((await params).id);
    const access = await requireCrmAccess();
    await changeSiteVisit(access, leadId, await parseJsonBody(request, bodySchema));
    return createSuccessResponse({ saved: true });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
