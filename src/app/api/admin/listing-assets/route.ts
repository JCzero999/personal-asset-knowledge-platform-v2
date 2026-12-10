import { ValidationError } from "@/domain/errors";
import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { isScopePaused, readPlatformPause } from "@/server/services/platform-pause-service";
import {
  fetchListingAssetOverview,
  linkListingToAsset,
  registerListingItem,
  unlinkListing,
} from "@/modules/delivery";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 闲鱼商品 ↔ 资产（ADR-097）。
 *
 * GET 只读：在售（能读则读）∪ 订单里出现过的商品 ∪ 已关联记录。
 * POST 只写 `listing_asset_links`：link 幂等 upsert，unlink 只清空资产列。
 * 不新建商品主数据，不改订单金额与收入口径。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const db = getDb();
    const pause = readPlatformPause(db);
    return ok(
      await fetchListingAssetOverview(db, session!.sub, {
        skipPlatform: isScopePaused(pause, "xianyu"),
        skipPlatformReason: "闲鱼已永久停用，未读取在售列表",
      }),
    );
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await request.json().catch(() => {
      throw new ValidationError("请求体不是合法 JSON");
    })) as unknown;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ValidationError("请求体不是对象");
    }
    const record = body as Record<string, unknown>;

    if (record.action === "link") {
      return ok(
        linkListingToAsset(getDb(), toActor(session!), {
          itemId: record.itemId,
          title: record.title,
          assetId: record.assetId,
          note: record.note,
        }),
      );
    }

    if (record.action === "unlink") {
      return ok(unlinkListing(getDb(), toActor(session!), record.itemId, record.note));
    }

    if (record.action === "register") {
      return ok(
        registerListingItem(getDb(), toActor(session!), {
          itemId: record.itemId,
          title: record.title,
        }),
      );
    }

    throw new ValidationError("action 只能是 link、unlink 或 register", { field: "action" });
  } catch (error) {
    return fromError(error);
  }
}
