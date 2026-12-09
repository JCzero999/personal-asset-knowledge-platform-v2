import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { listRecentAssetPublishes } from "@/modules/media";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 最近发布记录（ADR-119）：发布页轮询用的小接口。
 *
 * 只读、只返回发布记录本身，不重新组装整个运营面板；数据口径与
 * `/admin/media` 页面和 `/api/admin/media/panel` 完全一致。
 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const url = new URL(request.url);
    const rawLimit = Number(url.searchParams.get("limit") ?? "12");
    const limit = Number.isFinite(rawLimit) ? rawLimit : 12;
    return ok({
      items: listRecentAssetPublishes(getDb(), session!.sub, limit),
    });
  } catch (error) {
    return fromError(error);
  }
}
