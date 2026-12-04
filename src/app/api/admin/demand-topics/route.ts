import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import {
  createManualDemandTopic,
  listDemandTopics,
  parseDemandListFilter,
} from "@/modules/demand";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 需求主题队列。看列表要 system:read；自己补一条要 settings:write。 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const status = new URL(request.url).searchParams.get("status");
    return ok(listDemandTopics(getDb(), parseDemandListFilter(status)));
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return created(await Promise.resolve(createManualDemandTopic(getDb(), toActor(session!), body)));
  } catch (error) {
    return fromError(error);
  }
}
