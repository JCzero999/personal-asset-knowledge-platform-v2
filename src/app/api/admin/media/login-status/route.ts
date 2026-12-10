import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { latestLoginStatuses, refreshLoginStatuses } from "@/modules/media";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** 各平台最新登录状态快照（ADR-109）。只读，不开浏览器。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok({ items: latestLoginStatuses(getDb(), session!.sub) });
  } catch (error) {
    return fromError(error);
  }
}

/**
 * 立即刷新：一次只读检测八个平台并写快照。
 * 60 秒冷却内直接返回最新结果；并发请求合并成一次检测，不重复开浏览器。
 */
export async function POST() {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const refreshed = await refreshLoginStatuses(db, session!.sub);
    return ok({
      items: latestLoginStatuses(db, session!.sub),
      cooldown: refreshed.cooldown,
      retryAfterMs: refreshed.retryAfterMs,
      checkedAt: refreshed.checkedAt,
    });
  } catch (error) {
    return fromError(error);
  }
}
