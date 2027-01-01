import { requireId, unitFields } from "@/app/api/projects/_lib/schemas";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { getUnits, saveUnit } from "@/lib/server/project-service";

type Context = { params: Promise<{ id: string }> };

// The units of one tower. Without "tower": the units of the project that have none.
export async function GET(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    const tower = new URL(request.url).searchParams.get("tower");
    const towerId = tower ? requireId(tower) : null;
    return createSuccessResponse(await getUnits(await requireCrmAccess(), id, towerId));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    const access = await requireCrmAccess();
    return createSuccessResponse(await saveUnit(access, id, null, null, await parseJsonBody(request, unitFields)), 201);
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
