import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError } from "@/server/http/respond";
import { assertPlatformScopeAllowed } from "@/server/services/platform-pause-service";
import { startXianyuListing } from "@/modules/studio";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 把一份生成知识包上架到闲鱼。只走闲管家官方接口；配置不全时记录 skipped。 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformScopeAllowed(db, "xianyu");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { priceFen?: unknown };
    return created(
      await startXianyuListing(db, toActor(session!), id, body.priceFen),
    );
  } catch (error) {
    return fromError(error);
  }
}
