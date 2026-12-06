import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { markCopyPublished, updateCopy } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 改某一平台文案（标题 / 正文 / 标签 / 封面 / 成片路径）。 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    const { id } = await params;
    return ok(updateCopy(getDb(), toActor(session!), id, body));
  } catch (error) {
    return fromError(error);
  }
}

/** 人工发布后回来登记链接。 */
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
    return ok(markCopyPublished(getDb(), toActor(session!), id, body));
  } catch (error) {
    return fromError(error);
  }
}
