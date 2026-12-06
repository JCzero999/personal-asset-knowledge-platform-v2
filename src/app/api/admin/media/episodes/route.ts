import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import { createEpisode, listCopies, listEpisodes } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 期列表：带各平台文案状态。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const episodes = listEpisodes(getDb(), session!.sub, 100).map((episode) => ({
      ...episode,
      copies: listCopies(getDb(), episode.id),
    }));
    return ok({ episodes });
  } catch (error) {
    return fromError(error);
  }
}

/** 从生成知识包、外库资产或手写正文起一期。 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return created(await createEpisode(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
