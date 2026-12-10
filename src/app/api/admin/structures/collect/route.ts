import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { collectStructureSamples } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 马上采一轮公开样本。受每源 60 秒间隔与每天每源 3 轮约束；
 * 桥接 / 登录不可用只返回 200 + skipped，不报 500。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    await readOptionalJsonBody(request);
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    return ok(await collectStructureSamples(db, toActor(session!)));
  } catch (error) {
    return fromError(error);
  }
}
