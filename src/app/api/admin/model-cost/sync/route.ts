import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { syncModelCostUsage } from "@/modules/model-cost";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 手动跑一次 DeepSeek 用量采集（ADR-117）。只读用量页背后的三个官方接口；
 * 不写收入表、不写经营开支、不点任何修改 / 充值按钮。
 */
export async function POST() {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const outcome = await syncModelCostUsage(db, toActor(session!));
    return ok(outcome);
  } catch (error) {
    return fromError(error);
  }
}

