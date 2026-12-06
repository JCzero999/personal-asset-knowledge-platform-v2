import { getDb } from "@/server/db/client";
import { readOptionalJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { prepareCopies, readPreparePlatforms } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 按平台规则生成文案。已改过或已发布的平台不覆盖。
 * 可带 `{ platforms: ["xiaohongshu", "wechat_mp"] }` 指定目标平台；
 * 不带时沿用这一期已有的平台，一条文案都没有时用全部已接入图文平台。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const raw = await readOptionalJsonBody(request);
    const record =
      raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    const platforms = readPreparePlatforms(record?.platforms);
    const { id } = await params;
    return ok(await prepareCopies(getDb(), toActor(session!), id, { platforms }));
  } catch (error) {
    return fromError(error);
  }
}
