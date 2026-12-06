import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { getCollectionOwned, updateCollection } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(getCollectionOwned(getDb(), session!.sub, id));
  } catch (error) {
    return fromError(error);
  }
}

/** 改名字、简介或平台合集 ID；不改平台上的实际合集。 */
export async function PATCH(request: Request, { params }: Params) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    const body = await readJsonBody(request);
    return ok(updateCollection(getDb(), toActor(session!), id, body));
  } catch (error) {
    return fromError(error);
  }
}
