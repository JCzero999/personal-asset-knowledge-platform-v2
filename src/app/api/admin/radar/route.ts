import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import {
  listRadarCandidates,
  listRadarRuns,
  parseRadarCollectHour,
  radarCandidateCounts,
  radarCollectTriggerLabel,
  readRadarLastRun,
  readRadarSettings,
  saveRadarSettings,
} from "@/modules/radar";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 选题雷达总览：设置、候选、计数、最近采集记录。
 * 看列表要 system:read；改开关要 settings:write。
 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const db = getDb();
    const status = new URL(request.url).searchParams.get("status");
    const filter = status === "all" ? "all" : "pending";
    const hour = parseRadarCollectHour(process.env.RADAR_COLLECT_HOUR);
    return ok({
      settings: readRadarSettings(db, session!.sub),
      counts: radarCandidateCounts(db, session!.sub),
      candidates: listRadarCandidates(db, session!.sub, filter),
      runs: listRadarRuns(db, session!.sub),
      lastRun: readRadarLastRun(db),
      collectTrigger: radarCollectTriggerLabel(hour),
    });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return ok(saveRadarSettings(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
