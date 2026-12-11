import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { getEpisode, readEpisodeVisualPreview } from "@/modules/media";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 一期配图的预览清单：缩略图地址、每张卡的标题 / 要点 / 尺寸，
 * 以及第三者盲评的分数与「读完能得到什么、缺什么」。
 * 只读当前账号自己的期；不列目录、不接受路径参数。
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const { id } = await params;
    const episode = getEpisode(getDb(), session!.sub, id);
    return ok(readEpisodeVisualPreview(episode.id));
  } catch (error) {
    return fromError(error);
  }
}
