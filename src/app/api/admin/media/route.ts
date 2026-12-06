import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { mediaOverview } from "@/modules/media";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 自媒体运营总览：平台、期、线索、今日数据。只读。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(mediaOverview(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}
