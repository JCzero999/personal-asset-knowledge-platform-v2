import { getDb } from "@/server/db/client";
import { readJsonBody } from "@/server/http/body";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission, toActor } from "@/server/authz";
import { getSession } from "@/server/session";
import {
  listStructureRuns,
  listStructureSamples,
  listStructureTemplates,
  readStructureSettings,
  saveStructureSettings,
  structureSampleCounts,
} from "@/modules/structure";
import {
  STRUCTURE_PLATFORM_IDS,
  STRUCTURE_TEMPLATE_STATUSES,
  type StructureTemplateStatus,
} from "@/lib/structures";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 结构模板总览：开关 / 阈值、样本、模板、采集记录。
 * 看列表要 `system:read`；改开关与阈值要 `settings:write`。
 */
export async function GET() {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const db = getDb();
    const ownerSub = session!.sub;
    const templates = listStructureTemplates(db, ownerSub);
    const templateCounts = Object.fromEntries(
      STRUCTURE_TEMPLATE_STATUSES.map((status) => [
        status,
        templates.filter((item) => item.status === status).length,
      ]),
    ) as Record<StructureTemplateStatus, number>;

    return ok({
      settings: readStructureSettings(db),
      counts: {
        samples: structureSampleCounts(db, ownerSub),
        templates: templateCounts,
      },
      samples: listStructureSamples(db, ownerSub, "all", { limit: 50 }),
      templates,
      runs: listStructureRuns(db, ownerSub),
      platforms: STRUCTURE_PLATFORM_IDS,
    });
  } catch (error) {
    return fromError(error);
  }
}

/** 只改总开关与信号阈值；不触发采集、不改已有模板。 */
export async function PATCH(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = await readJsonBody(request);
    return ok(saveStructureSettings(getDb(), toActor(session!), body));
  } catch (error) {
    return fromError(error);
  }
}
