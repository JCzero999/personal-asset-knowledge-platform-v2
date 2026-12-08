import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { getVideoJob, markVideoJobReviewed, registerVideoPublish, setRenderRecordingIds } from "@/modules/video";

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
 * 两种写入：
 * - `{ status: "reviewed", overrideReason? }`：人看过脚本后标记已审；
 * - `{ publishedAt, publishedTitle?, externalUrl? }`：人工在平台发布后登记，
 *   只记发布时间 / 实际标题 / 公开链接，不发布、不改状态。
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
      publishedAt?: unknown;
      publishedTitle?: unknown;
      externalUrl?: unknown;
      renderRecordingIds?: unknown;
    };
    const { id } = await params;

    if (body.renderRecordingIds !== undefined) {
      return ok(
        setRenderRecordingIds(getDb(), toActor(session!), id, body.renderRecordingIds),
      );
    }

    if (body.status === "reviewed") {
      if (body.overrideReason !== undefined && typeof body.overrideReason !== "string") {
        throw new ValidationError("覆盖理由必须是文字", { field: "overrideReason" });
      }
      return ok(
        markVideoJobReviewed(getDb(), toActor(session!), id, {
          overrideReason: body.overrideReason,
        }),
      );
    }

    if (body.publishedAt !== undefined) {
      return ok(
        registerVideoPublish(getDb(), toActor(session!), id, {
          publishedAt: body.publishedAt,
          publishedTitle: body.publishedTitle,
          externalUrl: body.externalUrl,
        }),
      );
    }

    throw new ValidationError("目前只能把视频标记为已审或登记发布", { field: "status" });
  } catch (error) {
    return fromError(error);
  }
}
