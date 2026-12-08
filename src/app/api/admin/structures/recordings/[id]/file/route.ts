import { createReadStream, existsSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";

import { getDb } from "@/server/db/client";
import { fail, fromError } from "@/server/http/respond";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";
import { resolveRecordingFile } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 本地录屏预览（ADR-104）。
 * 只读当前账号自己的 local_recording 样本，支持 Range 供 `<video>` 拖动。
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const { id } = await params;
    const found = resolveRecordingFile(getDb(), session!.sub, id);
    if (!found || !existsSync(found.absolutePath)) {
      return fail("NOT_FOUND", "录屏文件不存在或已被移动");
    }
    const stat = statSync(found.absolutePath);
    if (!stat.isFile() || stat.size === 0) {
      return fail("NOT_FOUND", "录屏路径不是可读的视频文件");
    }
    const extension = path.extname(found.absolutePath).toLowerCase();
    const contentType =
      extension === ".mov"
        ? "video/quicktime"
        : extension === ".m4v"
          ? "video/x-m4v"
          : extension === ".webm"
            ? "video/webm"
            : "video/mp4";
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match) {
        return new Response(null, {
          status: 416,
          headers: { "content-range": `bytes */${stat.size}` },
        });
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match[2] ? Number.parseInt(match[2], 10) : stat.size - 1;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end < start ||
        start >= stat.size
      ) {
        return new Response(null, {
          status: 416,
          headers: { "content-range": `bytes */${stat.size}` },
        });
      }
      const safeEnd = Math.min(end, stat.size - 1);
      const stream = createReadStream(found.absolutePath, { start, end: safeEnd });
      return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
        status: 206,
        headers: {
          "content-type": contentType,
          "content-length": String(safeEnd - start + 1),
          "content-range": `bytes ${start}-${safeEnd}/${stat.size}`,
          "accept-ranges": "bytes",
          "cache-control": "private, max-age=0, must-revalidate",
        },
      });
    }
    const stream = createReadStream(found.absolutePath);
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
      headers: {
        "content-type": contentType,
        "content-length": String(stat.size),
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=0, must-revalidate",
      },
    });
  } catch (error) {
    return fromError(error);
  }
}
