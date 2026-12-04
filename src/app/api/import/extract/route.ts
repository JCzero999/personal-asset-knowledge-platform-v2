import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { parseBulkExtractJobIds, queueExtractAll } from "@/server/services/import-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 一键提炼（ADR-041）：把本人多个作业的未提炼草稿一次入队，只入队不跑长任务。
 *
 * 请求体可空，`{ jobIds?: string[] }`（≤100 个，去空去重）；省略即「本人全部有未提炼的作业」。
 * 响应 `{ queued, jobs: [{ id, queued }], blocked: [{ id, reason }], skipped }`：
 * 单个作业被拒（正在推进 / 已取消 / 没有待提炼 / 不存在）只进 `blocked`，
 * 其余作业照常入队，整次请求仍是 200。权限与单作业接口一致（`object:write`）。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const body = await readOptionalJsonBody(request);

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ValidationError("请求体必须是 JSON 对象");
    }

    const jobIds = parseBulkExtractJobIds((body as Record<string, unknown>).jobIds);

    return ok(queueExtractAll(getDb(), toActor(session!), jobIds));
  } catch (error) {
    return fromError(error);
  }
}
