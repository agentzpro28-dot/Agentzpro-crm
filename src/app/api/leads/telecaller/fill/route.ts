import { z } from "zod";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { AI_MESSAGE_MAX_LENGTH } from "@/features/leads/ai-assist";
import { readLeadMessage } from "@/lib/server/lead-ai-service";
import { resolveTenantRequestContext } from "@/lib/server/tenant-context";

const bodySchema = z.object({ message: z.string().trim().min(1).max(AI_MESSAGE_MAX_LENGTH) }).strict();

// Reads a pasted message for the "+" form. Saves nothing: the member checks the form and saves it.
export async function POST(request: Request) {
  try {
    const { message } = await parseJsonBody(request, bodySchema);
    const context = await resolveTenantRequestContext();
    return createSuccessResponse(await readLeadMessage(context, message));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
