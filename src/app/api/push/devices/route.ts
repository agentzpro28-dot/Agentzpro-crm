import { z } from "zod";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { isMobilePushToken, removeMobilePushToken, saveMobilePushToken } from "@/lib/server/mobile-push-service";
import { resolveTenantRequestContext } from "@/lib/server/tenant-context";

// The mobile app's phone registration. The key always travels in the body, never in a URL (server logs keep URLs).
const token = z.string().max(200).refine(isMobilePushToken, "Not an Expo push token.");
const registerSchema = z.object({ token, platform: z.enum(["android", "ios"]) }).strict();
const removeSchema = z.object({ token }).strict();

export async function POST(request: Request) {
  try {
    const body = await parseJsonBody(request, registerSchema);
    await saveMobilePushToken(await resolveTenantRequestContext(), body);
    return createSuccessResponse({ ok: true });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await parseJsonBody(request, removeSchema);
    await removeMobilePushToken(await resolveTenantRequestContext(), body.token);
    return createSuccessResponse({ ok: true });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
