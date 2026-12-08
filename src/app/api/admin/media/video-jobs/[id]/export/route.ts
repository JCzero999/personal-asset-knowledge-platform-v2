import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { exportVideoMaterials } from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 导出素材包到 data/exports/video-<id>/；只有已审的视频可以导出。 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(exportVideoMaterials(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
