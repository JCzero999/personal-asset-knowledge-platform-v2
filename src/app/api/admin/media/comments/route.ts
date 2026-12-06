import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import {
  latestCommentSync,
  listCommentSyncs,
  readMediaSettings,
} from "@/modules/media";
import { requirePermission } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 只读评论采集的历史。只返回条数、状态与原因，不返回评论原文或身份。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const db = getDb();
    const settings = readMediaSettings(db, session!.sub);
    return ok({
      enabled: settings.commentsEnabled,
      runs: listCommentSyncs(db, session!.sub, 10),
      latest: latestCommentSync(db, session!.sub),
    });
  } catch (error) {
    return fromError(error);
  }
}
