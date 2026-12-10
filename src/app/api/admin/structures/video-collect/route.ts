import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import type { StructurePlatformId } from "@/lib/structures";
import { collectVideoStructureSamples } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 按关键词采一轮爆款视频样本（ADR-104）。
 *
 * 只读公开搜索页可见元数据；平台拦截就返回 200 + skipped 并写原因，
 * 不硬闯风控。采到的样本未确认前不参与模板归纳。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const body = (await readJsonBody(request)) as {
      platform?: unknown;
      keyword?: unknown;
    };
    return ok(
      await collectVideoStructureSamples(db, toActor(session!), {
        platform: body.platform as StructurePlatformId,
        keyword: typeof body.keyword === "string" ? body.keyword : undefined,
      }),
    );
  } catch (error) {
    return fromError(error);
  }
}
