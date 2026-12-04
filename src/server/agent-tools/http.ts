import type { Session } from "../ports/session";
import { requirePermissionWith } from "../authz";
import type { AppDatabase } from "../db/client";
import { fromError, ok } from "../http/respond";
import { agentToolCatalogBody, permissionForAgentTool } from "./contract";
import { invokeAgentTool, parseAgentToolCall, type AgentToolDeps } from "./invoke";

/**
 * HTTP 适配。路由先确认已登录且具备 object:read，再进入这里。
 * 知识包在这里再要 object:export，与原导出接口相同。
 */

export function serveAgentToolsGet(session: Session | null, db: AppDatabase): Response {
  const denied = requirePermissionWith(db, session, "object:read");
  if (denied) return denied;
  return ok(agentToolCatalogBody());
}

export async function serveAgentToolsPost(
  session: Session | null,
  body: unknown,
  deps: AgentToolDeps & { db: AppDatabase },
): Promise<Response> {
  let call;
  try {
    call = parseAgentToolCall(body);
  } catch (error) {
    const denied = requirePermissionWith(deps.db, session, "object:read");
    if (denied) return denied;
    return fromError(error);
  }

  const denied = requirePermissionWith(
    deps.db,
    session,
    permissionForAgentTool(call.tool),
  );
  if (denied) return denied;

  try {
    const data = await invokeAgentTool(deps.db, session!, call, deps);
    return ok({ tool: call.tool, data });
  } catch (error) {
    return fromError(error);
  }
}
