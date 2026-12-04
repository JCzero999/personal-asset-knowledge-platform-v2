import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { reviewDemandTopic } from "@/modules/demand";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 待审核 → 通过或拒绝。已经审过的不能再改。 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    const { id } = await params;
    return ok(reviewDemandTopic(getDb(), toActor(session!), id, body));
  } catch (error) {
    return fromError(error);
  }
}
