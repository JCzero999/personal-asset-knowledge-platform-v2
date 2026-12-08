import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { getVideoJob, startVideoRender } from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 合成进度：页面轮询这个接口，只读当前账号自己的记录。 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(getVideoJob(getDb(), session!.sub, id));
  } catch (error) {
    return fromError(error);
  }
}

/**
 * 发起本地成片合成（ADR-103）。
 *
 * 只接受已审 / 已导出且有脚本 + 分镜的记录；接口写 rendering 后立即返回，
 * 实际 ffmpeg / TTS 在进程内异步跑。工具缺失时直接 400，不假装开始。
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(await startVideoRender(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
