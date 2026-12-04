import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { getImportJob } from "@/server/services/import-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 作业详情：作业本身 + 逐条阶段与错误。跨 owner 一律 404。 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(getImportJob(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
