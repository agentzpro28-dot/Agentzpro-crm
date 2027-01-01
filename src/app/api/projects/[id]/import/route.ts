import { importBody, requireId } from "@/app/api/projects/_lib/schemas";
import { createErrorResponse, createSuccessResponse, parseJsonBody } from "@/app/api/meta/_lib/route-utils";
import { requireCrmAccess } from "@/lib/server/auth/access";
import { importUnits, undoImport } from "@/lib/server/project-service";

type Context = { params: Promise<{ id: string }> };

// The rows of an Excel file, read in the browser and checked again here. checkOnly saves nothing.
export async function POST(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    const access = await requireCrmAccess();
    return createSuccessResponse(await importUnits(access, id, await parseJsonBody(request, importBody)));
  } catch (error) {
    return createErrorResponse(error, request);
  }
}

// Undo: removes the units that import added.
export async function DELETE(request: Request, { params }: Context) {
  try {
    const id = requireId((await params).id);
    const importId = requireId(new URL(request.url).searchParams.get("import"));
    return createSuccessResponse({ removed: await undoImport(await requireCrmAccess(), id, importId) });
  } catch (error) {
    return createErrorResponse(error, request);
  }
}
