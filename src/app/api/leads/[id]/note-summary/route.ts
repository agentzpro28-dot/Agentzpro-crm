import { z } from "zod";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { requireLeadId } from "@/app/api/leads/_lib/route-params";
import { NOTE_MAX_LENGTH } from "@/features/leads/lead-options";
import { summariseNote } from "@/lib/server/lead-ai-service";
import { resolveTenantRequestContext } from "@/lib/server/tenant-context";

const bodySchema = z.object({ note: z.string().trim().min(1).max(NOTE_MAX_LENGTH) }).strict();

// Reads a note that is not saved yet and suggests the next task. Saves nothing.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const leadId = requireLeadId((await params).id);
    const { note } = await parseJsonBody(request, bodySchema);
    const context = await resolveTenantRequestContext();
    return createSuccessResponse(await summariseNote(context, leadId, note));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
