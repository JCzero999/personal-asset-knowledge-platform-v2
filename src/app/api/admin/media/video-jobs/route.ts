import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { createVideoJob, listVideoJobs, listVideoSources } from "@/modules/video";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 视频工位列表与可生成来源（ADR-099）。只读当前账号自己的记录。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const db = getDb();
    return ok({
      items: listVideoJobs(db, session!.sub, 50),
      sources: listVideoSources(db, session!.sub),
    });
  } catch (error) {
    return fromError(error);
  }
}

/** 从生成知识包或已通过需求新建一条视频工位，并同步跑一次生成。 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return created(await createVideoJob(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
