import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import { addOperatingCost, listOperatingCosts } from "@/modules/delivery";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 经营开支：只读写 operating_costs，不碰收入表。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(listOperatingCosts(getDb(), session!.sub));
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
    return created(addOperatingCost(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
