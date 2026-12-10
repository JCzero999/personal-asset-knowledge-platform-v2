import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { parsePublishMode, publishEpisode } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 发布一期。
 * 不带 mode 时按设置走：manual 只准备，auto 交给本机桥接。
 * 没有配置桥接时退回 manual，不伪造成功。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const body = (await readOptionalJsonBody(request)) as Record<string, unknown>;
    const mode =
      body.publishMode === undefined ? undefined : parsePublishMode(body.publishMode);
    const { id } = await params;
    return ok(
      await publishEpisode(db, toActor(session!), id, {
        mode,
      }),
    );
  } catch (error) {
    return fromError(error);
  }
}
