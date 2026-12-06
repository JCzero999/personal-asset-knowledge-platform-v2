import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { generatedPackFileName } from "@/lib/generated-pack";
import { getGeneratedPack } from "@/modules/studio";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 下载一份生成知识包。正文里自带「生成内容」标记，不经过二次加工。 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "object:export");
  if (denied) return denied;

  try {
    const { id } = await params;
    const pack = getGeneratedPack(getDb(), session!.sub, id);
    return ok({
      filename: generatedPackFileName(pack.title, new Date(pack.generatedAt)),
      markdown: pack.bodyMarkdown,
      generated: true,
    });
  } catch (error) {
    return fromError(error);
  }
}
