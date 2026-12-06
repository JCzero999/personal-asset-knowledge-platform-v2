import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { deleteOperatingCost } from "@/modules/delivery";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 记错了删掉。只删自己名下的记录。 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    deleteOperatingCost(getDb(), toActor(session!), id);
    return ok({ deleted: true });
  } catch (error) {
    return fromError(error);
  }
}
