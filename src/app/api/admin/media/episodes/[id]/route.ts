import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { getEpisode, listCopies, updateEpisode } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const { id } = await params;
    const episode = getEpisode(getDb(), session!.sub, id);
    return ok({ episode, copies: listCopies(getDb(), id) });
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    const { id } = await params;
    return ok(updateEpisode(getDb(), toActor(session!), id, body));
  } catch (error) {
    return fromError(error);
  }
}
