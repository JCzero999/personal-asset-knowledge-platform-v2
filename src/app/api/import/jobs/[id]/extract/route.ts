import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { queueExtractBatch } from "@/server/services/import-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 「提炼这批」（ADR-040）：只把未提炼条目放回队列并重置批次基线，不跑长任务。
 * 判定顺序与 CAS 在服务层，跨账号按不存在处理（requireJobRow 只查本人的作业）。
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return ok(queueExtractBatch(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
