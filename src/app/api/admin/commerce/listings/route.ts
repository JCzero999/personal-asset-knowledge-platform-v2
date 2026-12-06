import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { listCommerceListings } from "@/modules/studio";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 当前账号的闲鱼上架记录。只读。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok({ items: listCommerceListings(getDb(), session!.sub) });
  } catch (error) {
    return fromError(error);
  }
}
