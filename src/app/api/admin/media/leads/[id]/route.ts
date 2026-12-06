import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { convertLeadToDemand, getLead, ignoreLead } from "@/modules/media";
import { runDemandAutoReview } from "@/shared/contracts/demand-auto-review";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 处理一条线索：转成需求主题，或忽略。 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const action = body.action;
    const { id } = await params;
    const actor = toActor(session!);

    if (action === "ignore") {
      return ok({ lead: ignoreLead(getDb(), actor, id) });
    }
    if (action === "convert") {
      const result = convertLeadToDemand(getDb(), actor, id);
      // 转完立刻跑一次规则自动通过；没开或没命中就仍是待审核。
      const autoReview = runDemandAutoReview(getDb(), actor, {
        onlyIds: [result.demandTopicId],
      });
      return ok({ ...result, autoReview });
    }
    if (action === "get") {
      return ok({ lead: getLead(getDb(), actor.sub, id) });
    }
    return fromError(new Error("action 只能是 convert 或 ignore"));
  } catch (error) {
    return fromError(error);
  }
}
