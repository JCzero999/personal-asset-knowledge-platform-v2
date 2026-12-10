import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { collectOwnComments } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 立即跑一轮只读评论采集（P0-4）。
 *
 * 桥接没起、登录态失效、没有可读作品都只返回 skipped / failed，
 * 不抛 500，也不把「没读到」写成成功。开关没开时不会悄悄读账号。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const body = (await readOptionalJsonBody(request)) as Record<string, unknown>;
    const force = body.force === true;
    const outcome = await collectOwnComments(db, toActor(session!), { force });
    return ok(outcome);
  } catch (error) {
    return fromError(error);
  }
}
