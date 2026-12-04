import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { retryImportItem } from "@/server/services/import-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 单条重试：从失败前的阶段继续，不清空已完成的步骤。 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(retryImportItem(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
