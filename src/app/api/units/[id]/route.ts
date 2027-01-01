import { z } from "zod";
import { requireId, seenAt, unitFields, unitStatus } from "@/app/api/projects/_lib/schemas";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { deleteUnit, saveUnit, setUnitStatus } from "@/lib/server/project-service";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status"), seen: unitStatus, status: unitStatus }).strict(),
  z.object({ action: z.literal("save"), projectId: z.uuid(), seenUpdatedAt: seenAt, unit: unitFields }).strict(),
]);
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    const access = await requireCrmAccess();
    const body = await parseJsonBody(request, bodySchema);
    return createSuccessResponse(body.action === "status"
      ? await setUnitStatus(access, id, body.seen, body.status)
      : await saveUnit(access, body.projectId, id, body.seenUpdatedAt, body.unit));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    await deleteUnit(await requireCrmAccess(), id);
    return createSuccessResponse({ id });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
