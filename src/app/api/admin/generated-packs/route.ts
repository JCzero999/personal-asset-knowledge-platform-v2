import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { listGeneratedPacks } from "@/modules/studio";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 当前账号生成过的知识包。只读；生成走需求主题下的那个接口。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok({ items: listGeneratedPacks(getDb(), session!.sub) });
  } catch (error) {
    return fromError(error);
  }
}
