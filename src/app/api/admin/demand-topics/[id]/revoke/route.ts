import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { revokeAutoApproval } from "@/modules/demand";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 撤回自动通过：退回待审核，留审计。 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(revokeAutoApproval(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
