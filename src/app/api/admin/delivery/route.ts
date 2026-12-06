import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { deliveryOverview } from "@/modules/delivery";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 交付与经营：渠道登记 + 本月收支。只读，不发请求。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(deliveryOverview(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}
