import { ValidationError } from "@/domain/errors";
import {
  CAPTURE_PLATFORM_POLICY,
  CAPTURE_STATUSES,
  isCapturePlatform,
  type CaptureStatus,
} from "@/lib/content-capture";
import {
  CAPTURE_LIST_LIMIT,
  contentFetchSummary,
  listContentFetchRuns,
  listContentItems,
} from "@/modules/capture";
import { fromError, ok } from "@/server/http/respond";
import { getDb } from "@/server/db/client";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseLimit(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > CAPTURE_LIST_LIMIT) {
    throw new ValidationError(`limit 必须是 1–${CAPTURE_LIST_LIMIT} 的整数`, {
      field: "limit",
    });
  }
  return value;
}

/**
 * 抓取内容只读列表（ADR-107）。
 *
 * `platform` / `status` 可选，`limit` 上限 100。同时返回概览、最近运行与
 * 各平台能力边界，页面不用自己写死「哪些平台可用」。
 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const params = new URL(request.url).searchParams;
    const platformRaw = params.get("platform")?.trim() || null;
    if (platformRaw && !isCapturePlatform(platformRaw)) {
      throw new ValidationError("平台不在支持范围", { field: "platform" });
    }
    const statusRaw = params.get("status")?.trim() || null;
    if (
      statusRaw &&
      !(CAPTURE_STATUSES as readonly string[]).includes(statusRaw)
    ) {
      throw new ValidationError("状态不在支持范围", { field: "status" });
    }

    const db = getDb();
    return ok({
      items: listContentItems(db, session!.sub, {
        platform: platformRaw && isCapturePlatform(platformRaw) ? platformRaw : null,
        status: statusRaw ? (statusRaw as CaptureStatus) : null,
        limit: parseLimit(params.get("limit")),
      }),
      summary: contentFetchSummary(db, session!.sub),
      runs: listContentFetchRuns(db, session!.sub, 20),
      platforms: CAPTURE_PLATFORM_POLICY,
    });
  } catch (error) {
    return fromError(error);
  }
}
