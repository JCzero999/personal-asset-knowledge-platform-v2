import { getDb } from "@/server/db/client";
import { created, fromError } from "@/server/http/respond";
import { promotePackToAsset } from "@/modules/studio";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 把一份生成知识包存进知识库（外库资产，ADR-067）。
 * 人工点一次才执行；只入库、不打分、不送六维评估。
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "object:write");
  if (denied) return denied;

  try {
    const { id } = await params;
    return created(await promotePackToAsset(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
