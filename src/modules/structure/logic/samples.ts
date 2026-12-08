import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { DomainError, NotFoundError } from "@/domain/errors";
import { sanitizePublicUrl } from "@/lib/identity";
import {
  STRUCTURE_SAMPLE_STATUS_LABEL,
  type StructurePlatformId,
  type StructureSampleStatus,
} from "@/lib/structures";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { structureSamples } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import {
  cleanStructureTitle,
  structureFingerprint,
} from "./fingerprint";
import {
  normalizeStructureFeatures,
  type StructureFeatures,
} from "./features";
import { isStructureItemUrl } from "./url-policy";

/**
 * 结构样本（ADR-091）。
 *
 * 桥接返回的每一条都要先过这里：标题归一化、URL 只收条目页、结构统计校验、
 * 指纹去重。不合法条目计入 filtered，不抛错；同一指纹只留第一条。
 */

const LIST_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 30;

export interface StructureBridgeSample {
  title?: unknown;
  url?: unknown;
  signals?: unknown;
  structure?: unknown;
  /** 条目页标题 / 摘要，只用于来源摘要，不落正文。 */
  note?: unknown;
}

export interface NormalizedStructureSample {
  title: string;
  url: string;
  structure: StructureFeatures;
  signals: Record<string, string | number>;
  fingerprint: string;
}

export interface StructureSampleView {
  id: string;
  platform: StructurePlatformId;
  title: string;
  url: string;
  structure: StructureFeatures | null;
  signals: Record<string, string | number>;
  source: "search" | "paste" | "manual";
  status: StructureSampleStatus;
  batchId: string;
  collectedAt: string;
}

function normalizeSignals(raw: unknown): Record<string, string | number> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, string | number> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 8) break;
    if (typeof value !== "string" && typeof value !== "number") continue;
    const label = key.trim().slice(0, 20);
    if (!label) continue;
    out[label] = typeof value === "number" ? value : value.trim().slice(0, 40);
    count += 1;
  }
  return out;
}

function parseSignals(raw: string): Record<string, string | number> {
  try {
    return normalizeSignals(JSON.parse(raw) as unknown);
  } catch {
    return {};
  }
}

function parseFeatures(raw: string): StructureFeatures | null {
  try {
    return normalizeStructureFeatures(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function toSampleView(row: typeof structureSamples.$inferSelect): StructureSampleView {
  return {
    id: row.id,
    platform: row.platform as StructurePlatformId,
    title: row.title,
    url: row.url,
    structure: parseFeatures(row.structure),
    signals: parseSignals(row.signals),
    source: row.source as StructureSampleView["source"],
    status: row.status as StructureSampleStatus,
    batchId: row.batchId,
    collectedAt: row.collectedAt,
  };
}

/** 收敛一条桥接样本；标题、URL、结构任一不合法返回 null。 */
export function normalizeStructureSample(
  raw: StructureBridgeSample,
  platform: StructurePlatformId,
): NormalizedStructureSample | null {
  const title = cleanStructureTitle(raw.title);
  if (!title) return null;

  if (typeof raw.url !== "string") return null;
  const parsed = sanitizePublicUrl(raw.url);
  if (!parsed.ok) return null;
  if (!isStructureItemUrl(platform, parsed.url)) return null;

  let structure: StructureFeatures;
  try {
    structure = normalizeStructureFeatures(raw.structure);
  } catch {
    return null;
  }

  return {
    title,
    url: parsed.url,
    structure,
    signals: normalizeSignals(raw.signals),
    fingerprint: structureFingerprint(title, parsed.url),
  };
}

export interface InsertStructureSamplesResult {
  inserted: number;
  duplicates: number;
  filtered: number;
}

export function insertStructureSamples(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
  batchId: string,
  items: StructureBridgeSample[],
  nowIso: string,
  options: { source?: StructureSampleView["source"]; keyword?: string | null } = {},
): InsertStructureSamplesResult {
  const source = options.source ?? "search";
  const keyword = typeof options.keyword === "string" ? options.keyword.trim() : "";
  let inserted = 0;
  let duplicates = 0;
  let filtered = 0;

  for (const item of items) {
    const normalized = normalizeStructureSample(item, platform);
    if (!normalized) {
      filtered += 1;
      continue;
    }
    const signals =
      keyword.length > 0
        ? { ...normalized.signals, 信号源: `搜索:${keyword}` }
        : normalized.signals;
    const result = db
      .insert(structureSamples)
      .values({
        id: ulid(),
        ownerSub,
        platform,
        title: normalized.title,
        url: normalized.url,
        structure: JSON.stringify(normalized.structure),
        signals: JSON.stringify(signals),
        fingerprint: normalized.fingerprint,
        source,
        batchId,
        status: "pending",
        collectedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
    if (result.changes > 0) inserted += 1;
    else duplicates += 1;
  }

  return { inserted, duplicates, filtered };
}

export function listStructureSamples(
  db: AppDatabase,
  ownerSub: string,
  filter: StructureSampleStatus | "all" = "pending",
  options: { platform?: StructurePlatformId; limit?: number } = {},
): StructureSampleView[] {
  const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIST_LIMIT, LIST_LIMIT));
  const conditions = [eq(structureSamples.ownerSub, ownerSub)];
  if (filter !== "all") conditions.push(eq(structureSamples.status, filter));
  if (options.platform) conditions.push(eq(structureSamples.platform, options.platform));

  return db
    .select()
    .from(structureSamples)
    .where(and(...conditions))
    .orderBy(desc(structureSamples.collectedAt), desc(structureSamples.id))
    .limit(limit)
    .all()
    .map(toSampleView);
}

export function structureSampleCounts(
  db: AppDatabase,
  ownerSub: string,
  platform?: StructurePlatformId,
): Record<StructureSampleStatus, number> {
  const conditions = [eq(structureSamples.ownerSub, ownerSub)];
  if (platform) conditions.push(eq(structureSamples.platform, platform));
  const rows = db
    .select({ status: structureSamples.status, n: sql<number>`count(*)` })
    .from(structureSamples)
    .where(and(...conditions))
    .groupBy(structureSamples.status)
    .all();

  const counts: Record<StructureSampleStatus, number> = {
    pending: 0,
    used: 0,
    dismissed: 0,
  };
  for (const row of rows) {
    if (row.status in counts) {
      counts[row.status as StructureSampleStatus] = Number(row.n);
    }
  }
  return counts;
}

export function listPendingSamplesForPlatform(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
  limit = 10,
): StructureSampleView[] {
  return listStructureSamples(db, ownerSub, "pending", { platform, limit });
}

function readSample(
  db: AppDatabase,
  ownerSub: string,
  id: string,
): typeof structureSamples.$inferSelect {
  const row = db
    .select()
    .from(structureSamples)
    .where(and(eq(structureSamples.id, id), eq(structureSamples.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这条结构样本");
  return row;
}

export function dismissStructureSample(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): StructureSampleView {
  const current = readSample(db, actor.sub, id);
  if (current.status === "used") {
    throw new DomainError("INVALID_TRANSITION", "这条样本已经用于归纳模板，不能忽略", {
      from: current.status,
      to: "dismissed",
    });
  }
  if (current.status === "dismissed") return toSampleView(current);

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(structureSamples)
      .set({ status: "dismissed", updatedAt: nowIso })
      .where(eq(structureSamples.id, id))
      .run();
    writeAudit(database, {
      actor,
      action: "structure.sample.dismiss",
      targetType: "structure_sample",
      targetId: id,
      detail: { platform: current.platform },
      createdAt: nowIso,
    });
  });

  return toSampleView(readSample(db, actor.sub, id));
}

/** 归纳完成后把所用样本标成 used；只改仍为 pending 的行。 */
export function markStructureSamplesUsed(
  db: AppDatabase,
  ownerSub: string,
  ids: string[],
  nowIso: string,
): number {
  if (ids.length === 0) return 0;
  const result = db
    .update(structureSamples)
    .set({ status: "used", updatedAt: nowIso })
    .where(
      and(
        eq(structureSamples.ownerSub, ownerSub),
        eq(structureSamples.status, "pending"),
        inArray(structureSamples.id, ids),
      ),
    )
    .run();
  return result.changes;
}

export const STRUCTURE_SAMPLE_STATUS_TEXT = STRUCTURE_SAMPLE_STATUS_LABEL;
