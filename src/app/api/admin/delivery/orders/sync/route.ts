import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformScopeAllowed } from "@/server/services/platform-pause-service";
import { syncOrders } from "@/modules/delivery";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 从本机闲鱼工具回写成交订单（ADR-067）。
 * 桥接没配或没起时返回 200 + `skipped`，不报错、不写半条记录。
 */
export async function POST() {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformScopeAllowed(db, "xianyu");
    return ok(await syncOrders(db, toActor(session!), {}));
  } catch (error) {
    return fromError(error);
  }
}
