import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { collectDemandTopics } from "@/modules/demand";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 马上收一轮。不看时钟。没配密钥时返回跳过，不报 500。
 * 权限沿用 settings:write，不新开权限项。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    await readOptionalJsonBody(request);
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    return ok(await collectDemandTopics(db, toActor(session!), { trigger: "manual" }));
  } catch (error) {
    return fromError(error);
  }
}
