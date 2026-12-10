import { ValidationError } from "@/domain/errors";
import { isCapturePlatform } from "@/lib/content-capture";
import { fetchContent } from "@/modules/capture";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { getDb } from "@/server/db/client";
import { assertPlatformAutomationAllowed } from "@/server/services/platform-pause-service";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 手动抓一条（ADR-107）。
 *
 * 关键词只对 B站开放；链接接受公众号文章与 B站视频 / 专栏。
 * 不支持的平台返回 skipped + 原因，不用 500 糊过去。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const db = getDb();
    assertPlatformAutomationAllowed(db);
    const body = await readJsonBody(request);
    if (!isRecord(body)) throw new ValidationError("请求体不是对象");

    if (!isCapturePlatform(body.platform)) {
      throw new ValidationError("平台不在支持范围", { field: "platform" });
    }
    if (body.mode !== "keyword" && body.mode !== "url") {
      throw new ValidationError("抓取方式只能是关键词或链接", { field: "mode" });
    }
    if (body.mode === "keyword" && typeof body.keyword !== "string") {
      throw new ValidationError("关键词必须是文字", { field: "keyword" });
    }
    if (body.mode === "url" && typeof body.url !== "string") {
      throw new ValidationError("链接必须是文字", { field: "url" });
    }

    return ok(
      await fetchContent(
        db,
        toActor(session!),
        {
          platform: body.platform,
          mode: body.mode,
          keyword: typeof body.keyword === "string" ? body.keyword : undefined,
          url: typeof body.url === "string" ? body.url : undefined,
          sourceType: body.mode === "url" ? "url" : "search",
        },
        { trigger: "manual" },
      ),
    );
  } catch (error) {
    return fromError(error);
  }
}
