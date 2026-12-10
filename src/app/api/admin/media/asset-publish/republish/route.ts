import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { republishAssetCopies } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 按渠道重发（ADR-119）。
 *
 * body 二选一：
 * - `{ copyId, channel: "xiaohongshu"|"wechat_mp"|"douyin" }` 重发单条失败记录；
 * - `{ allFailed: true }` 重发当前使用者全部失败的资产发布记录（最多一批）。
 *
 * 不新建期、不重新生成文案；只把同一条 `media_copies` 交给现有
 * `publishEpisode` 再走一遍发布规则，并留 `media.copy.republish` 审计。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const raw = await readJsonBody(request);
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const result = await republishAssetCopies(db, toActor(session!), raw);
    return ok(result);
  } catch (error) {
    return fromError(error);
  }
}
