import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { modelCostSummary } from "@/modules/model-cost";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 花费统一出口（ADR-117）。与 `/api/admin/costs` 同一 service、同一份数据；
 * 路径显式写 summary，供花费页与一致性自检引用。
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
