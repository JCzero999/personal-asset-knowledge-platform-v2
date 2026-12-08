import { ValidationError } from "@/domain/errors";
import { listAiNews, AI_NEWS_LIST_LIMIT } from "@/modules/ai-news";
import { isDateKey } from "@/lib/commerce";
import { fromError, ok } from "@/server/http/respond";
import { getDb } from "@/server/db/client";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseLimit(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > AI_NEWS_LIST_LIMIT) {
    throw new ValidationError(`limit 必须是 1–${AI_NEWS_LIST_LIMIT} 的整数`, {
      field: "limit",
    });
  }
  return value;
}

/**
 * AIHOT 条目只读列表（ADR-102）。
 *
 * 支持 `category`（站点 slug）、`date`（本机日期 YYYY-MM-DD）与 `limit`。
 * 页面与后续关键词云共用；不返回 raw_json，不写库。
 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const params = new URL(request.url).searchParams;
    const category = params.get("category")?.trim() || null;
    if (category && category.length > 40) {
      throw new ValidationError("分类名太长", { field: "category" });
    }
    const date = params.get("date")?.trim() || null;
    if (date && !isDateKey(date)) {
      throw new ValidationError("日期必须是 YYYY-MM-DD", { field: "date" });
    }
    const limit = parseLimit(params.get("limit"));
    return ok(listAiNews(getDb(), { category, date, limit }));
  } catch (error) {
    return fromError(error);
  }
}
