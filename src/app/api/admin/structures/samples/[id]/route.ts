import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { ValidationError } from "@/domain/errors";
import { completeVideoStructureSample, dismissStructureSample } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * - `{ status: "dismissed" }`：忽略一条还没用于归纳的样本；
 * - `{ action: "complete", video, breakdown? }`：补全并确认视频样本（ADR-104）。
 * 都不删除数据。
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
      action?: unknown;
      video?: unknown;
      breakdown?: unknown;
    };
    const { id } = await params;
    if (body.action === "complete") {
      return ok(
        completeVideoStructureSample(getDb(), toActor(session!), id, {
          video: body.video,
          breakdown: body.breakdown,
        }),
      );
    }
    if (body.status !== "dismissed") {
      throw new ValidationError("只支持忽略样本或补全视频样本", { field: "status" });
    }
    return ok(dismissStructureSample(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
