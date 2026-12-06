import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { readMediaSettings, saveMediaSettings } from "@/modules/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(readMediaSettings(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}

/** 发布模式与每日上限。manual 是默认；auto 才交给本机桥接。 */
export async function PATCH(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return ok(saveMediaSettings(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
