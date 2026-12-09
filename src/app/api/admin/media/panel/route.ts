import { fromError, ok } from "@/server/http/respond";
import { buildMediaPanelData } from "@/server/services/media-panel-service";
import { requirePermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 河系抽屉面板数据（ADR-115）。
 *
 * 只读。数据形状与 `/admin/media` 页面一致，复用同一批服务函数；
 * 抽屉打开时才请求，河系首屏不加载。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(await buildMediaPanelData(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}
