import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { createTemplateVersion } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 修改结构模板字段并生成新版本（ADR-104）。
 *
 * 新版本进草稿，旧版本不删、旧任务仍指向旧版；只有启用后的最高版本
 * 会注入生成。
 */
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
    return created(createTemplateVersion(getDb(), toActor(session!), id, body));
  } catch (error) {
    return fromError(error);
  }
}
