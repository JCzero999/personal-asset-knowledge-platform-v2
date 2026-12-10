import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { collectRadar } from "@/modules/radar";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 马上抓一轮。不看每日窗口，但仍受总开关、每源开关、30 秒间隔与
 * 每天每源 3 轮上限约束。桥接 / 登录不可用只返回 skipped，不报 500。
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
      await collectRadar(db, toActor(session!), { trigger: "manual" }),
    );
  } catch (error) {
    return fromError(error);
  }
}
