import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { getDb } from "@/server/db/client";
import { fail, fromError } from "@/server/http/respond";
import {
  defaultVisualsRoot,
  episodeVisualDir,
  getEpisode,
  readEpisodeVisualPreview,
  resolveVisualPath,
} from "@/modules/media";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 单张配图的预览：只允许读这一期 manifest 里登记过的文件名。
 * 不做目录遍历、不接受绝对路径，避免把 data/ 下其它文件读给页面。
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; file: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const { id, file } = await params;
    const episode = getEpisode(getDb(), session!.sub, id);
    const preview = readEpisodeVisualPreview(episode.id);
    const asset = preview.assets.find((item) => item.name === file);
    if (!asset) return fail("NOT_FOUND", "这张预览图不存在");

    const absolute = path.resolve(resolveVisualPath(asset.path));
    const episodeDir = path.resolve(episodeVisualDir(episode.id, defaultVisualsRoot()));
    if (!absolute.startsWith(`${episodeDir}${path.sep}`)) {
      return fail("NOT_FOUND", "这张预览图不在本期目录里");
    }
    if (!existsSync(absolute)) return fail("NOT_FOUND", "配图文件不存在");
    const stat = statSync(absolute);
    if (!stat.isFile() || stat.size === 0) return fail("NOT_FOUND", "配图路径不是可读图片");

    return new Response(readFileSync(absolute), {
      headers: {
        "content-type": "image/png",
        "content-length": String(stat.size),
        "cache-control": "private, max-age=0, must-revalidate",
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
