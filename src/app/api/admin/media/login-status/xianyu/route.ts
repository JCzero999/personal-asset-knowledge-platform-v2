import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import {
  latestLoginStatuses,
  recordLoginSnapshots,
  reloginXianyu,
} from "@/modules/media";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 闲鱼「重新登录」（ADR-114）。
 *
 * 走与运行时请求相同的恢复链：refresh 优先，refresh 过期 / 失败时用
 * `.env.local` 的账号密码登录；成功后验证 /api/v1/items，并让 ego lite 里的
 * 工具页面带上这份 token。结果写一条 `manual` 快照，页面直接显示原因。
 */
export async function POST() {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const outcome = await reloginXianyu();
    const checkedAt = new Date().toISOString();
    recordLoginSnapshots(
      db,
      session!.sub,
      [
        {
          platform: "xianyu",
          status: outcome.status,
          detail: outcome.detail,
          checkedAt,
        },
      ],
      "manual",
    );
    const item = latestLoginStatuses(db, session!.sub).find(
      (entry) => entry.platform === "xianyu",
    );
    return ok({ outcome, item });
  } catch (error) {
    return fromError(error);
  }
}
