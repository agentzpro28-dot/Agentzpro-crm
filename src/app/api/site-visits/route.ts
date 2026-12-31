import { z } from "zod";
import { createErrorResponse, createSuccessResponse } from "@/app/api/meta/_lib/route-utils";
import { LIST_MAX, VISIT_LISTS } from "@/features/site-visits/visit-options";
import { AppError } from "@/lib/server/app-error";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { getSiteVisits } from "@/lib/server/site-visit-service";

const limitsSchema = z.partialRecord(z.enum(VISIT_LISTS), z.number().int().min(1).max(LIST_MAX));

function readLimits(value: string | null) {
  if (!value) return {};
  try {
    return limitsSchema.parse(JSON.parse(value));
  } catch {
    throw new AppError("The number of visits is not valid.", { status: 400, code: "INVALID_SITE_VISIT_LIMITS" });
  }
}

// Read-only: everything the Site visits page shows.
export async function GET(request: Request) {
  try {
    const access = await requireCrmAccess();
    return createSuccessResponse(await getSiteVisits(access, readLimits(new URL(request.url).searchParams.get("limits"))));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
