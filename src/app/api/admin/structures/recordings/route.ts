import { ValidationError } from "@/domain/errors";
import type { StructurePlatformId } from "@/lib/structures";
import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { importLocalRecording } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 导入本人录屏（ADR-104）。
 *
 * - `multipart/form-data`：字段 `file` + 可选 `platform` / `title`；
 * - JSON `{ localPath, platform, title? }`：登记本机路径，复制进
 *   `data/uploads/recordings/`，源文件不动。
 *
 * 只在本机用 ffprobe / ffmpeg 分析，不上传第三方，不写回源文件。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const contentType = request.headers.get("content-type") ?? "";
    const actor = toActor(session!);

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
        throw new ValidationError("缺少录屏文件", { field: "file" });
      }
      const platform = form.get("platform");
      const title = form.get("title");
      return created(
        await importLocalRecording(getDb(), actor, {
          platform: (typeof platform === "string" ? platform : "douyin") as StructurePlatformId,
          title: typeof title === "string" ? title : undefined,
          file: {
            name: file.name,
            size: file.size,
            arrayBuffer: () => file.arrayBuffer(),
          },
        }),
      );
    }

    const body = (await readJsonBody(request)) as {
      localPath?: unknown;
      platform?: unknown;
      title?: unknown;
    };
    return created(
      await importLocalRecording(getDb(), actor, {
        platform: body.platform as StructurePlatformId,
        title: body.title,
        localPath: body.localPath,
      }),
    );
  } catch (error) {
    return fromError(error);
  }
}
