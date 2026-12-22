import { z } from "zod";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { isMobilePushToken, isMobilePushTokenRegistered } from "@/lib/server/mobile-push-service";
import { resolveTenantRequestContext } from "@/lib/server/tenant-context";

const statusSchema = z.object({ token: z.string().max(200).refine(isMobilePushToken, "Not an Expo push token.") }).strict();

/** Whether this phone's key is saved, for anyone. A POST, so the key stays out of the URL. */
export async function POST(request: Request) {
  try {
    const { token } = await parseJsonBody(request, statusSchema);
    await resolveTenantRequestContext();
    return createSuccessResponse({ registered: await isMobilePushTokenRegistered(token) });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
