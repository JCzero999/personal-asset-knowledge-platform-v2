import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { ValidationError } from "@/domain/errors";
import { isStructurePlatformId } from "@/lib/structures";
import { generateStructureTemplates } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 把某个平台的待归纳样本交给已配置模型，生成 ≤3 条 draft 模板。
 * 样本会被标成 used；模型不可用 / 输出不合格时不写假模板。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as { platform?: unknown };
    if (!isStructurePlatformId(body.platform)) {
      throw new ValidationError("平台只能是小红书、抖音、公众号或 B站", {
        field: "platform",
      });
    }
    return ok(
      await generateStructureTemplates(
        getDb(),
        toActor(session!),
        body.platform,
      ),
    );
  } catch (error) {
    return fromError(error);
  }
}
