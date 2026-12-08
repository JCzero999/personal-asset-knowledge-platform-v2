import { convertContentItemToDraft } from "@/modules/capture";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { getDb } from "@/server/db/client";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 单条抓取内容 → 草稿（ADR-107）。
 *
 * 复用「需求主题 → 生成知识包 → 外库草稿」；模型未配置或失败时返回
 * 可读错误，条目保留可重试。不新建平行生成链路。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    await readOptionalJsonBody(request);
    const { id } = await params;
    return ok(await convertContentItemToDraft(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
