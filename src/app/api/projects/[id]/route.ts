import { z } from "zod";
import { projectFields, requireId, seenAt } from "@/app/api/projects/_lib/schemas";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { deleteProject, saveProject, setProjectActive } from "@/lib/server/project-service";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), seenUpdatedAt: seenAt, project: projectFields }).strict(),
  z.object({ action: z.literal("active"), isActive: z.boolean() }).strict(),
]);
type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    const access = await requireCrmAccess();
    const body = await parseJsonBody(request, bodySchema);
    if (body.action === "save") await saveProject(access, id, body.seenUpdatedAt, body.project);
    else await setProjectActive(access, id, body.isActive);
    return createSuccessResponse({ id });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    await deleteProject(await requireCrmAccess(), id);
    return createSuccessResponse({ id });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
