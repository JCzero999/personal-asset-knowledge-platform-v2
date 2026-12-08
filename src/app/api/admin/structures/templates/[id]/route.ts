import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { updateStructureTemplate } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 审核区：改模板名称、启用或停用。不改骨架。 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    const { id } = await params;
    return ok(updateStructureTemplate(getDb(), toActor(session!), id, body));
  } catch (error) {
    return fromError(error);
  }
}
