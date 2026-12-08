import { ValidationError } from "@/domain/errors";
import { approveAiNewsItem } from "@/modules/ai-news";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { getDb } from "@/server/db/client";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 通过一条 AI 热点，生成一条 pending 需求主题（ADR-102）。
 * 复用 demand 契约；重复通过幂等。不自动 approved、不自动装配。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await readJsonBody(request)) as { action?: unknown };
    if (body.action !== "approve") {
      throw new ValidationError("只能通过这一条", { field: "action" });
    }
    const { id } = await params;
    return ok(approveAiNewsItem(getDb(), toActor(session!), id));
  } catch (error) {
    return fromError(error);
  }
}
