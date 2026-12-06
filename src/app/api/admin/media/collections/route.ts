import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import { createCollection, listCollections } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 当前账号的合集 / 系列。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok({ collections: listCollections(getDb(), session!.sub) });
  } catch (error) {
    return fromError(error);
  }
}

/** 登记一个合集；平台上的创建仍由人或桥接完成。 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return created(createCollection(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
