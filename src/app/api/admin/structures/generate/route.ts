import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { ValidationError } from "@/domain/errors";
import { isStructurePlatformId } from "@/lib/structures";
import { isVideoPlatformId } from "@/lib/video";
import { generateStructureTemplates } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ARTICLE_PLATFORMS = ["xiaohongshu", "douyin", "wechat_mp", "bilibili"];

/**
 * 把某个平台的待归纳样本交给已配置模型，生成 ≤3 条 draft 模板。
 * 样本会被标成 used；模型不可用 / 输出不合格时不写假模板。
 * video 只接受视频平台，也只取 kind=video 的样本（ADR-099）。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as { platform?: unknown; kind?: unknown };
    if (body.kind !== undefined && body.kind !== "article" && body.kind !== "video") {
      throw new ValidationError("类型只能是 article 或 video", { field: "kind" });
    }
    const kind = body.kind === "video" ? "video" : "article";
    if (!isStructurePlatformId(body.platform)) {
      throw new ValidationError("平台只能是小红书、抖音、公众号、B站或视频号", {
        field: "platform",
      });
    }
    if (kind === "video" && !isVideoPlatformId(body.platform)) {
      throw new ValidationError("视频模板只支持抖音、视频号、小红书或 B站", {
        field: "platform",
      });
    }
    if (kind === "article" && !ARTICLE_PLATFORMS.includes(body.platform)) {
      throw new ValidationError("图文模板不支持这个平台", { field: "platform" });
    }
    return ok(
      await generateStructureTemplates(
        getDb(),
        toActor(session!),
        body.platform,
        { kind },
      ),
    );
  } catch (error) {
    return fromError(error);
  }
}
