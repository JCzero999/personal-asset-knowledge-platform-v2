import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { collectStructureArticle } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 主人粘贴一篇公开公众号文章链接 → 一个结构样本。
 * 只接受 `mp.weixin.qq.com/s...`；不登录、不读后台。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const body = (await readJsonBody(request)) as { url?: unknown };
    return ok(
      await collectStructureArticle(db, toActor(session!), body.url),
    );
  } catch (error) {
    return fromError(error);
  }
}
