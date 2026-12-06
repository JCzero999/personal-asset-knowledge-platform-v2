import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import {
  createEpisode,
  getEpisode,
  listCopies,
  listEpisodes,
  prepareCopies,
  readPreparePlatforms,
} from "@/modules/media";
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

/**
 * 从生成知识包、外库资产或手写正文起一期。
 *
 * P0-2 统一分发：可以同时带 `platforms`（目标平台数组），起好期后立刻按这些
 * 平台生成文案并排队；带 `prepare: false` 时只起期、不生成。
 * 没带 `platforms` 时用全部已接入图文平台。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const raw = await readJsonBody(request);
    const record =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    const prepareNow = record?.prepare !== false;
    const platforms = prepareNow ? readPreparePlatforms(record?.platforms) : undefined;

    const episode = await createEpisode(getDb(), toActor(session!), raw);
    if (!prepareNow) {
      return created({ ...episode, prepare: null });
    }

    const prepared = await prepareCopies(getDb(), toActor(session!), episode.id, {
      platforms,
    });
    return created({
      ...getEpisode(getDb(), session!.sub, episode.id),
      prepare: prepared,
    });
  } catch (error) {
    return fromError(error);
  }
}
