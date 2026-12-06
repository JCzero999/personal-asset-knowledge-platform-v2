import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import { addRevenueEntry, listRevenueEntries, revenueSummary } from "@/modules/studio";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 闲鱼收入：只读汇总与最近记录。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const db = getDb();
    return ok({
      summary: revenueSummary(db, session!.sub),
      entries: listRevenueEntries(db, session!.sub),
    });
  } catch (error) {
    return fromError(error);
  }
}

/** 记一笔闲鱼收入。只记收入，不记 AI 成本或其他开支。 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return created(addRevenueEntry(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
