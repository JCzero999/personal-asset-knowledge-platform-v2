import { getDb } from "@/server/db/client";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { exportKnowledgePack, parseMinLevel } from "@/server/services/knowledge-pack-service";
import { getSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 只读导出高价值内库资产 + 子图，Markdown 内嵌元数据。
 * 不写源数据，不计费，不上架。
 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "object:export");
  if (denied) return denied;

  try {
    const url = new URL(request.url);
    const minLevel = parseMinLevel(url.searchParams.get("minLevel"));
    const graph = url.searchParams.get("graph");
    const graphLabel = url.searchParams.get("graphLabel");
    const configured = Boolean(process.env.LIGHTRAG_BASE_URL?.trim());
    const lightrag =
      graph === "local" || (!graphLabel && !configured)
        ? ({ mode: "skip" } as const)
        : ({ mode: "try", label: graphLabel ?? undefined } as const);

    const pack = await exportKnowledgePack(getDb(), toActor(session!), {
      minLevel,
      lightrag,
    });

    return ok(pack);
  } catch (error) {
    return fromError(error);
  }
}
