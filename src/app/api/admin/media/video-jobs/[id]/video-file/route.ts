import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import {
  saveUploadedVideo,
  setVideoFinalFile,
  writeUploadedVideo,
} from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
