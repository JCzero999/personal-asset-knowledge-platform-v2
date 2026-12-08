import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { runFeedbackAnalysis } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 数据反馈：手动「立即分析」。
 *
 * 只读近 90 天的作品数据与文案，结果写 feedback_analysis_runs / feedback_insights。
 * 同一天已有结果时直接返回已有结果，不重复跑；不改模板、不改评分、不改发布流程。
 */
export async function POST() {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    return ok(
      await runFeedbackAnalysis(getDb(), toActor(session!), { trigger: "manual" }),
    );
  } catch (error) {
    return fromError(error);
  }
}
