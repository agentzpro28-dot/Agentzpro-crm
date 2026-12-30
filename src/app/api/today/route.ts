import { createErrorResponse, createSuccessResponse } from "@/app/api/meta/_lib/route-utils";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { getTodayOverview } from "@/lib/server/today-service";

// Read-only: everything the Today page shows. Its buttons save through the existing lead and task routes.
export async function GET(request: Request) {
  try {
    return createSuccessResponse(await getTodayOverview(await requireCrmAccess()));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
