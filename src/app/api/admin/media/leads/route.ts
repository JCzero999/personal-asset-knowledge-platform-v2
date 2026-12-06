import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { created, fromError, ok } from "@/server/http/respond";
import { addLead, leadCounts, listLeads } from "@/modules/media";
import type { MediaLeadStatus } from "@/lib/media";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 匿名线索箱。只存题目文字、渠道和时间，不存评论者身份。 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const status = new URL(request.url).searchParams.get("status") ?? "pending";
    const filter: MediaLeadStatus | "all" =
      status === "all" || status === "pending" || status === "converted" || status === "ignored"
        ? status
        : "pending";
    return ok({
      leads: listLeads(getDb(), session!.sub, filter),
      counts: leadCounts(getDb(), session!.sub),
    });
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
    return created(addLead(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
