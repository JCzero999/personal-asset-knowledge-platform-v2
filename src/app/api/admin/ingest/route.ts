import { ValidationError } from "@/domain/errors";
import {
  INGEST_DEFAULT_MIN_SCORE,
  INGEST_DESTINATIONS,
  INGEST_SOURCES,
  type IngestDestination,
  type IngestSource,
} from "@/lib/ingest";
import {
  ingestCollectTriggerLabel,
  ingestSummary,
  latestIngestRun,
  listIngestItems,
  listIngestRuns,
  listIngestVocabularyChanges,
  parseIngestCollectTime,
  readIngestEnabled,
  writeIngestEnabled,
} from "@/modules/ingest";
import type { IngestItemStatus } from "@/lib/ingest";
import { fromError, ok } from "@/server/http/respond";
import { requirePermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { getSession } from "@/server/session";
import { writeAudit } from "@/server/services/audit-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseLimit(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new ValidationError("limit 必须是 1–100 的整数", { field: "limit" });
  }
  return value;
}

/** 内容入库的只读概览（ADR-136）。 */
export async function GET(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "system:read");
  if (denied) return denied;

  try {
    const params = new URL(request.url).searchParams;
    const sourceRaw = params.get("source")?.trim() || null;
    const source =
      sourceRaw && (INGEST_SOURCES as readonly string[]).includes(sourceRaw)
        ? (sourceRaw as IngestSource)
        : null;
    if (sourceRaw && !source) {
      throw new ValidationError("来源不在支持范围", { field: "source" });
    }
    const statusRaw = params.get("status")?.trim() || null;
    const status =
      statusRaw && ["candidate", "news", "archived", "draft", "failed"].includes(statusRaw)
        ? (statusRaw as IngestItemStatus)
        : null;
    if (statusRaw && !status) {
      throw new ValidationError("状态不在支持范围", { field: "status" });
    }
    const destinationRaw = params.get("destination")?.trim() || null;
    const destination =
      destinationRaw && (INGEST_DESTINATIONS as readonly string[]).includes(destinationRaw)
        ? (destinationRaw as IngestDestination)
        : null;
    if (destinationRaw && !destination) {
      throw new ValidationError("去向不在支持范围", { field: "destination" });
    }

    const db = getDb();
    const now = new Date();
    return ok({
      items: listIngestItems(db, session!.sub, {
        source,
        status,
        destination,
        limit: parseLimit(params.get("limit")),
      }),
      summary: ingestSummary(db, session!.sub, now),
      lastRun: latestIngestRun(db, session!.sub),
      runs: listIngestRuns(db, session!.sub, 10),
      vocabularyChanges: listIngestVocabularyChanges(db, session!.sub, 10),
      enabled: readIngestEnabled(db),
      collectTime: ingestCollectTriggerLabel(
        parseIngestCollectTime(process.env.INGEST_COLLECT_TIME),
      ),
      minScore: INGEST_DEFAULT_MIN_SCORE,
    });
  } catch (error) {
    return fromError(error);
  }
}

/** 每日开关。默认开；关掉只停自动调度，手工 CLI 仍可跑。 */
export async function POST(request: Request) {
  const session = await getSession();
  const denied = requirePermission(session, "settings:write");
  if (denied) return denied;

  try {
    const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
    if (typeof body?.enabled !== "boolean") {
      throw new ValidationError("enabled 必须是布尔值", { field: "enabled" });
    }
    const db = getDb();
    const nowIso = new Date().toISOString();
    writeIngestEnabled(db, session!, body.enabled, nowIso);
    writeAudit(db, {
      actor: session!,
      action: "ingest.settings",
      targetType: "setting",
      targetId: "ingest:daily_enabled",
      detail: { enabled: body.enabled },
      createdAt: nowIso,
    });
    return ok({
      enabled: body.enabled,
      collectTime: ingestCollectTriggerLabel(
        parseIngestCollectTime(process.env.INGEST_COLLECT_TIME),
      ),
    });
  } catch (error) {
    return fromError(error);
  }
}
