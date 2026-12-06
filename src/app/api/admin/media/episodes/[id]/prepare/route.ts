import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { prepareCopies } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 按平台规则生成文案。已改过或已发布的平台不覆盖。 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(prepareCopies(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
