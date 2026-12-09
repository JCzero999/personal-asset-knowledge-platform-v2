import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { modelCostSummary } from "@/modules/model-cost";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 花费统一出口（ADR-117）。
 *
 * 余额、累计消费、近 30 天消费 / 请求 / tokens、逐日与按模型拆分全部来自
 * `modelCostSummary`——它只读 DeepSeek 用量页同步下来的表，不在这里做任何
 * 二次计算。保留 `days` / `channels` 兼容字段给运营河系的花费卫星摘要。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(modelCostSummary(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}
