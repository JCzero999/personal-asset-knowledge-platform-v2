import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError } from "@/server/http/respond";
import { convertLeadToDemand, importLeads } from "@/modules/media";
import type { AutoReviewResult } from "@/shared/contracts/demand-auto-review";
import { runDemandAutoReview } from "@/shared/contracts/demand-auto-review";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 粘贴 / 批量导入评论（P0-4）。
 *
 * 一行一条，只留题目文字，不存评论者身份。默认导入后直接转成待审核需求主题；
 * `convert: false` 时先只进线索箱。重复行跳过并计数，坏行只记行号与原因。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    const actor = toActor(session!);
    const db = getDb();
    const imported = importLeads(db, actor, body);

    const convert =
      typeof body === "object" &&
      body !== null &&
      !Array.isArray(body) &&
      (body as Record<string, unknown>).convert === true;

    const demandTopicIds: string[] = [];
    if (convert) {
      for (const lead of imported.created) {
        // 已经按规则自动转成 pending 的线索不再走人工转换，
        // 也不送自动审核：自动转需求只负责生成 pending（ADR-080）。
        if (lead.demandTopicId) continue;
        try {
          const result = convertLeadToDemand(db, actor, lead.id);
          demandTopicIds.push(result.demandTopicId);
        } catch {
          // 单条转换失败不影响其他行；线索仍在箱里。
        }
      }
    }

    let autoReview: AutoReviewResult | null = null;
    if (demandTopicIds.length > 0) {
      try {
        autoReview = runDemandAutoReview(db, actor, { onlyIds: demandTopicIds });
      } catch {
        // 导入已经成功；自动审核失败不能让整批变成 500。
        autoReview = null;
      }
    }

    return created({
      created: imported.created.length,
      duplicates: imported.duplicates,
      rejected: imported.rejected,
      converted: demandTopicIds.length,
      demandTopicIds,
      autoDemand: imported.autoDemand,
      autoReview,
    });
  } catch (error) {
    return fromError(error);
  }
}
