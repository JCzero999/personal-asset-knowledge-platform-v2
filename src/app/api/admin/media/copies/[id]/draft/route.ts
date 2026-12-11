import { getCopyOwned, publishEpisode } from "@/modules/media";
import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformScopeAllowed } from "@/server/services/platform-pause-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 推送到草稿（ADR-131）。
 *
 * 只处理这一条文案：复用 `publishEpisode` 的完整发布前规则（配图、登录预检、
 * 出站过滤、每日上限之外的草稿语义），把工单以 `mode=draft` 交给本机桥接。
 * 桥接填好标题 / 正文 / 标签 / 封面并滚到最终发布按钮前，不点击；回来仍由
 * 主人在页面里点发布，再点「登记已发布」。
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformScopeAllowed(db, "media");
    const actor = toActor(session!);
    const { id } = await params;
    const copy = getCopyOwned(db, actor.sub, id);
    return ok(
      await publishEpisode(db, actor, copy.episodeId, {
        mode: "draft",
        copyIds: [copy.id],
      }),
    );
  } catch (error) {
    return fromError(error);
  }
}
