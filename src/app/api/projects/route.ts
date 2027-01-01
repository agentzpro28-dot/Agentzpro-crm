import { projectFields } from "@/app/api/projects/_lib/schemas";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { getProjects, saveProject } from "@/lib/server/project-service";

// Who may see or change projects is decided by the database from the member's own role, here and in every route below.
export async function GET(request: Request) {
  try {
    return createSuccessResponse(await getProjects(await requireCrmAccess()));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}

export async function POST(request: Request) {
  try {
    const access = await requireCrmAccess();
    return createSuccessResponse({ id: await saveProject(access, null, null, await parseJsonBody(request, projectFields)) }, 201);
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
