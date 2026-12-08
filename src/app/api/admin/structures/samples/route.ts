import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import { createVideoStructureSample } from "@/modules/structure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 手工补一条视频结构样本（ADR-099）。
 *
 * 只记录标题、可选公开链接、视频字段与结构拆解 JSON；不下载素材、
 * 不存正文、不保存作者。重复标题 + 链接组合返回 400。
 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return created(createVideoStructureSample(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
