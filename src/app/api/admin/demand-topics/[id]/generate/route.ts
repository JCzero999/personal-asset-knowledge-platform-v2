import { getDb } from "@/server/db/client";
import { fromError, created } from "@/server/http/respond";
import { generateKnowledgePack } from "@/modules/studio";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 已通过的需求主题 → 一份新的生成知识包。
 * 只追加 generated_packs，不写 objects、不打分、不进内库。
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return created(await generateKnowledgePack(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
