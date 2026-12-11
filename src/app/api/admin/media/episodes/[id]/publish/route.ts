import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformScopeAllowed } from "@/server/services/platform-pause-service";
import { parsePublishExecutionMode, publishEpisode } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 发布一期。
 * 不带 mode 时按设置走：manual 默认映射为 draft（填好停在发布按钮前），
 * auto 才交给本机桥接自动提交。也可以显式传 publishMode=draft / auto。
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
    assertPlatformScopeAllowed(db, "media");
    const body = (await readOptionalJsonBody(request)) as Record<string, unknown>;
    const mode =
      body.publishMode === undefined
        ? undefined
        : parsePublishExecutionMode(body.publishMode);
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
