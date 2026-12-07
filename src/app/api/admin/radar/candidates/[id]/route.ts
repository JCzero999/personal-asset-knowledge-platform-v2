import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { approveRadarCandidate, dismissRadarCandidate } from "@/modules/radar";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { ValidationError } from "@/domain/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 候选审核：`approve` 生成一条 pending 需求主题并把候选标成 promoted；
 * `dismiss` 只忽略候选。已 promoted 的候选重复通过是幂等的。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as { action?: unknown };
    if (body.action !== "approve" && body.action !== "dismiss") {
      throw new ValidationError("只能选通过或忽略", { field: "action" });
    }
    const { id } = await params;
    const db = getDb();
    const actor = toActor(session!);
    if (body.action === "approve") {
      return ok(approveRadarCandidate(db, actor, id));
    }
    return ok(dismissRadarCandidate(db, actor, id));
  } catch (error) {
    return fromError(error);
  }
}
