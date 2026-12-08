import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import {
  readModelCostSettings,
  saveModelCostSettings,
} from "@/modules/model-cost";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 模型费用采集设置：只读写 model_cost_settings，不碰收入表。 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    return ok(readModelCostSettings(getDb(), session!.sub));
  } catch (error) {
    return fromError(error);
  }
}

export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return ok(saveModelCostSettings(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
