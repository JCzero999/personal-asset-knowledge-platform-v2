import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { ValidationError } from "@/domain/errors";
import { dismissStructureSample } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 忽略一条还没用于归纳的样本；不删除数据。 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as { status?: unknown };
    if (body.status !== "dismissed") {
      throw new ValidationError("只支持把样本标成 dismissed", { field: "status" });
    }
    const { id } = await params;
    return ok(dismissStructureSample(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
