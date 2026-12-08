import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { runVideoQa } from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 对现有脚本重跑质检；已审 / 已导出的视频不再改质检结果。 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(runVideoQa(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
