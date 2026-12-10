import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { uploadVideoDraft } from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 把已登记的成片传到平台草稿箱；桥接只上传 / 填写 / 存草稿，不点发布。
 *
 * 可选 `{ title, body, tags }` 覆盖脚本默认值；不传时用第一标题候选、
 * 3 秒钩子和脚本话题。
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
    const body = (await readOptionalJsonBody(request)) as {
      title?: unknown;
      body?: unknown;
      tags?: unknown;
    };
    if (body.title !== undefined && typeof body.title !== "string") {
      throw new ValidationError("标题必须是文字", { field: "title" });
    }
    if (body.body !== undefined && typeof body.body !== "string") {
      throw new ValidationError("简介必须是文字", { field: "body" });
    }
    if (body.tags !== undefined && !Array.isArray(body.tags)) {
      throw new ValidationError("话题必须是数组", { field: "tags" });
    }
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((tag): tag is string => typeof tag === "string")
      : undefined;

    const { id } = await params;
    const result = await uploadVideoDraft(db, toActor(session!), id, {
      title: body.title,
      body: body.body,
      tags,
    });
    return ok(result);
  } catch (error) {
    return fromError(error);
  }
}
