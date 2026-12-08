import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { getVideoJob, markVideoJobReviewed } from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 单条视频工位。 */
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
 * 目前只接受 `{ status: "reviewed", overrideReason? }`：人看过脚本后标记。
 * 质检失败时必须带覆盖理由，理由写进 qa_json.review.override。
 * 发布、退回、删除都不在这里，避免绕过状态流转。
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as {
      status?: unknown;
      overrideReason?: unknown;
    };
    if (body.status !== "reviewed") {
      throw new ValidationError("目前只能把视频标记为已审", { field: "status" });
    }
    if (body.overrideReason !== undefined && typeof body.overrideReason !== "string") {
      throw new ValidationError("覆盖理由必须是文字", { field: "overrideReason" });
    }
    const { id } = await params;
    return ok(
      markVideoJobReviewed(getDb(), toActor(session!), id, {
        overrideReason: body.overrideReason,
      }),
    );
  } catch (error) {
    return fromError(error);
  }
}
