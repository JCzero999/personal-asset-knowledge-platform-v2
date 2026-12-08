import { generateKeywordCloud, readKeywordCloudView } from "@/modules/radar";
import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 领域关键词词云（ADR-106）。
 *
 * GET：最新一份快照 + 当前雷达关键词 + 手动刷新冷却；只读，不写库。
 * POST：手动重算一次（受 5 分钟冷却）。数据只来自本地已采集的 AIHOT /
 * 雷达 / 需求主题，不触发任何外部请求。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(readKeywordCloudView(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    await readOptionalJsonBody(request);
    return ok(
      await generateKeywordCloud(getDb(), toActor(session!), { trigger: "manual" }),
    );
  } catch (error) {
    return fromError(error);
  }
}
