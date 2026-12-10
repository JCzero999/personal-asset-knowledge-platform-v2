import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import {
  listPublishableAssets,
  publishAssetsFromSelection,
} from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 选资产发布：查可发布资产（内外库）与直接发布。
 *
 * GET 只读，权限与资产列表一致（`system:read`）；POST 复用 `settings:write`。
 * 发布仍走现有 episode / copy / bridge / publishAt 链路，不新造发布器。
 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const url = new URL(request.url);
    const assets = await listPublishableAssets(getDb(), session!.sub, {
      search: url.searchParams.get("q"),
      library: url.searchParams.get("library"),
      limit: 50,
    });
    return ok({ assets });
  } catch (error) {
    return fromError(error);
  }
}

/**
 * 选资产 → 多平台发布。
 *
 * body：`{ assetIds: string[], platforms: ["xiaohongshu"|"wechat_mp"|"douyin"],
 * timing: "now"|"schedule", publishAt?: ISO }`。
 * 多选资产逐条各成一期；立即发按当前运营规则走（auto 才交桥接，
 * manual / 没桥接停在发布前），排期只写现有 `publishAt`。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const raw = await readJsonBody(request);
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const result = await publishAssetsFromSelection(db, toActor(session!), raw);
    return ok(result);
  } catch (error) {
    return fromError(error);
  }
}
