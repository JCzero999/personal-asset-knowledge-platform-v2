import { collectAiNews } from "@/modules/ai-news";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { getDb } from "@/server/db/client";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 立即刷新 AIHOT（ADR-102）。与每日调度共用采集服务；
 * 受 5 分钟冷却，接口失败只记 failed / partial 并返回 200，不伪造成功。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    await readOptionalJsonBody(request);
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    return ok(
      await collectAiNews(db, toActor(session!), { trigger: "manual" }),
    );
  } catch (error) {
    return fromError(error);
  }
}
