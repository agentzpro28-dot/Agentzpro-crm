import { z } from "zod";
import { createErrorResponse, createSuccessResponse } from "@/app/api/meta/_lib/route-utils";
import { ALL_STAGES, COLUMN_MAX } from "@/features/pipeline/pipeline-stages";
import { AppError } from "@/lib/server/app-error";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { getPipelineBoard } from "@/lib/server/pipeline-service";

const limitsSchema = z.partialRecord(z.enum(ALL_STAGES), z.number().int().min(1).max(COLUMN_MAX));

function readLimits(value: string | null) {
  if (!value) return {};
  try {
    return limitsSchema.parse(JSON.parse(value));
  } catch {
    throw new AppError("The number of cards is not valid.", { status: 400, code: "INVALID_PIPELINE_LIMITS" });
  }
}

// Read-only: the board. A move is saved by the lead details through the existing lead, task and note routes.
export async function GET(request: Request) {
  try {
    const access = await requireCrmAccess();
    const params = new URL(request.url).searchParams;
    return createSuccessResponse(await getPipelineBoard(access, { includeLost: params.get("lost") === "1", limits: readLimits(params.get("limits")) }));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
