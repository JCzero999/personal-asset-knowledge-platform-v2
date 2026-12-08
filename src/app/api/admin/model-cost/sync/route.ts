import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { syncModelCost } from "@/modules/model-cost";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 手动跑一次模型费用采集。只读 DeepSeek 余额接口与用量页；
 * 不写收入表、不写经营开支、不点任何修改 / 充值按钮。
 */
export async function POST() {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const outcome = await syncModelCost(getDb(), toActor(session!));
    return ok(outcome);
  } catch (error) {
    return fromError(error);
  }
}
