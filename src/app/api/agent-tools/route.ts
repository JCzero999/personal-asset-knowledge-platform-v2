import { getDb } from "@/server/db/client";
import { fail } from "@/server/http/respond";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";
import { serveAgentToolsGet, serveAgentToolsPost } from "@/server/agent-tools/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 只读工具目录。调用方先看这里，再 POST 同路径执行其中一个工具。
 * 权限：object:read。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "object:read");
  if (denied) return denied;
  return serveAgentToolsGet(session, getDb());
}

/**
 * 执行一个只读工具。
 *
 * 先要求 object:read（未登录 401，没有该权限 403）。
 * get_knowledge_pack 另外要求 object:export，由 serveAgentToolsPost 判断。
 * 不调用评分、实践结算或任何写服务。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "object:read");
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("VALIDATION_FAILED", "请求体不是合法 JSON");
  }

  return serveAgentToolsPost(session, body, { db: getDb() });
}
