import { ValidationError } from "@/domain/errors";
import { mutateRadarKeyword } from "@/modules/radar";
import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 词云点选：加入 / 移除一个雷达关键词（ADR-106）。
 *
 * 复用 `radar_settings.keywords`；下一轮选题雷达抓取会真的用到。重复加入、
 * 移除非现有词与超过上限都返回 changed=false 与可展示原因，不静默丢弃。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as {
      action?: unknown;
      keyword?: unknown;
    };
    if (body.action !== "add" && body.action !== "remove") {
      throw new ValidationError("只能选加入或移除", { field: "action" });
    }
    if (typeof body.keyword !== "string") {
      throw new ValidationError("关键词要是文字", { field: "keyword" });
    }
    return ok(
      mutateRadarKeyword(getDb(), toActor(session!), {
        action: body.action,
        keyword: body.keyword,
      }),
    );
  } catch (error) {
    return fromError(error);
  }
}
