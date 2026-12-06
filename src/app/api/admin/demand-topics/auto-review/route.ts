import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { readAutoReviewSettings, saveAutoReviewSettings } from "@/modules/demand";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 需求规则自动通过：开关、渠道白名单、关键词、每日上限。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(readAutoReviewSettings(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}

export async function PATCH(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return ok(saveAutoReviewSettings(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
