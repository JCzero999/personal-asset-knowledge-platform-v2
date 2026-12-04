import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import { createImportJob, listImportJobs } from "@/server/services/import-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 批量导入作业（ADR-032）。
 * GET 列表只返回当前账号的作业；POST 建作业，正文可选 `{ name?, autoExtract? }`。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    return ok({ jobs: listImportJobs(getDb(), toActor(session!)) });
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const body = await readOptionalJsonBody(request);
    return created(createImportJob(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
