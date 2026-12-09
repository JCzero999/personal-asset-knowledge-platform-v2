import { ValidationError } from "@/domain/errors";
import { fromError, ok } from "@/server/http/respond";
import { getDb } from "@/server/db/client";
import {
  buildAiNewsPanelData,
  buildCapturePanelData,
  buildDeliveryPanelData,
  buildDemandPanelData,
  buildPacksPanelData,
} from "@/server/services/operation-panel-service";
import { isOperationPanelNode } from "@/lib/operation-panels";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 运营河系抽屉面板数据（ADR-120）。
 *
 * 只读。按节点一次返回列表视图同一批服务数据；写操作仍走原有接口。
 * 自媒体运营继续用 `/api/admin/media/panel`（ADR-115）。
 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const node = new URL(request.url).searchParams.get("node");
    if (!isOperationPanelNode(node)) {
      throw new ValidationError("节点只能是 demand、ai-news、capture、packs 或 delivery", {
        field: "node",
      });
    }

    const db = getDb();
    const data =
      node === "demand"
        ? await buildDemandPanelData(db, session!.sub)
        : node === "ai-news"
          ? buildAiNewsPanelData(db)
          : node === "capture"
            ? buildCapturePanelData(db, session!.sub)
            : node === "packs"
              ? buildPacksPanelData(db, session!.sub)
              : await buildDeliveryPanelData(db, session!.sub);

    return ok({ node, data });
  } catch (error) {
    return fromError(error);
  }
}
