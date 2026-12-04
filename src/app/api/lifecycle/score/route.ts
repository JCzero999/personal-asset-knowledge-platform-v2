import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { writeAudit } from "@/server/services/audit-service";
import { runLifecycleScorePass } from "@/server/services/lifecycle-service";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 半自动评分：入队当前用户的未打分外库资产，并立刻评最多 5 条。
 * 走现有六维打分。不实践作品，不复核待复核资产。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  const db = getDb();
  const actor = toActor(session!);

  try {
    await readOptionalJsonBody(request);
    const result = await runLifecycleScorePass(db, actor);
    writeAudit(db, {
      actor,
      action: "lifecycle.score.run",
      targetType: "system",
      detail: result,
    });
    return ok(result);
  } catch (error) {
    return fromError(error);
  }
}
