import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { costDashboard } from "@/modules/model-cost";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 花费看板只读接口（ADR-105）：各渠道最新余额、今日消耗与近 7 天序列。
 * 不触发采集、不写库、不改收入口径。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(costDashboard(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}
