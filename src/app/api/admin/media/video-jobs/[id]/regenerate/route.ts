import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { regenerateVideoJob } from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 重跑一次生成。失败原因落在 qa.reason；旧脚本保留。 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(await regenerateVideoJob(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
