import { createReadStream, existsSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";

import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fail, fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import {
  getVideoJob,
  resolveVideoFilePath,
  saveUploadedVideo,
  setVideoFinalFile,
  writeUploadedVideo,
} from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 成片预览：把已登记的成片按 Range 流给页面 `<video>`。
 * 只读当前账号自己的记录，不列目录、不接受路径参数。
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
    const job = getVideoJob(getDb(), session!.sub, id);
    if (!job.finalVideoPath) {
      return fail("NOT_FOUND", "这条视频还没有成片");
    }
    const absolute = resolveVideoFilePath(job.finalVideoPath);
    if (!existsSync(absolute)) {
      return fail("NOT_FOUND", "成片文件不存在，可能被移动或删除");
    }
    const stat = statSync(absolute);
    if (!stat.isFile() || stat.size === 0) {
      return fail("NOT_FOUND", "成片路径不是可读的视频文件");
    }

    const extension = path.extname(absolute).toLowerCase();
    const contentType =
      extension === ".mov" ? "video/quicktime" : extension === ".m4v" ? "video/x-m4v" : "video/mp4";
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
      const stream = createReadStream(absolute, { start, end: safeEnd });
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

    const stream = createReadStream(absolute);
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

/**
 * 登记人工从剪映导出的成片。
 *
 * - `multipart/form-data` 带 `file`：保存到 `data/uploads/videos/`；
 * - JSON `{ "path": "D:/..." }`：登记已经在磁盘上的文件。
 * 两者都只写 video_jobs.final_video_path，并把上一次草稿箱结果清空。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    const actor = toActor(session!);
    const contentType = request.headers.get("content-type") ?? "";

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
        throw new ValidationError("缺少成片文件", { field: "file" });
      }
      const saved = saveUploadedVideo(id, file);
      await writeUploadedVideo(file, saved);
      return ok(
        setVideoFinalFile(getDb(), actor, id, saved.relativePath),
      );
    }

    const body = (await readJsonBody(request)) as { path?: unknown };
    if (typeof body.path !== "string" || !body.path.trim()) {
      throw new ValidationError("缺少成片路径", { field: "path" });
    }
    return ok(setVideoFinalFile(getDb(), actor, id, body.path));
  } catch (error) {
    return fromError(error);
  }
}
