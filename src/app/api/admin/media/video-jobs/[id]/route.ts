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
 * 目前只接受 `{ status: "reviewed" }`：人看过脚本后标记。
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
    const body = (await readJsonBody(request)) as { status?: unknown };
    if (body.status !== "reviewed") {
      throw new ValidationError("目前只能把视频标记为已审", { field: "status" });
    }
    const { id } = await params;
    return ok(markVideoJobReviewed(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
