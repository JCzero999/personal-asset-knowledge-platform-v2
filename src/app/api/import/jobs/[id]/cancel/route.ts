import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { cancelImportJob } from "@/server/services/import-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 取消作业：只停止后续推进，已建好的草稿与资产保留（ADR-032 第 10 条）。 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(cancelImportJob(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
