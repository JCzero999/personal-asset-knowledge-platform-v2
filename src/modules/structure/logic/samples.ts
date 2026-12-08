import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import { sanitizePublicUrl } from "@/lib/identity";
import {
  STRUCTURE_SAMPLE_STATUS_LABEL,
  type StructureKind,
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
import {
  readVideoBreakdown,
  readVideoFieldsFromRow,
  requireVideoBreakdown,
  requireVideoFields,
  type StructureVideoFields,
} from "./video-fields";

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
  kind: StructureKind;
  title: string;
  url: string | null;
  structure: StructureFeatures | null;
  /** 视频样本的时长 / 钩子 / 分镜数 / 字幕风格 / CTA；图文样本为空。 */
  video: StructureVideoFields | null;
  /** 视频样本的结构拆解 JSON；图文样本为空。 */
  breakdown: Record<string, unknown> | null;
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
  const kind = row.kind as StructureKind;
  return {
    id: row.id,
    platform: row.platform as StructurePlatformId,
    kind,
    title: row.title,
    url: row.url,
    structure: kind === "article" ? parseFeatures(row.structure) : null,
    video: kind === "video" ? readVideoFieldsFromRow(row) : null,
    breakdown: kind === "video" ? readVideoBreakdown(row.structure) : null,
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
        kind: "article",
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
  options: { platform?: StructurePlatformId; kind?: StructureKind; limit?: number } = {},
): StructureSampleView[] {
  const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIST_LIMIT, LIST_LIMIT));
  const conditions = [eq(structureSamples.ownerSub, ownerSub)];
  if (filter !== "all") conditions.push(eq(structureSamples.status, filter));
  if (options.platform) conditions.push(eq(structureSamples.platform, options.platform));
  if (options.kind) conditions.push(eq(structureSamples.kind, options.kind));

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
  kind: StructureKind = "article",
): StructureSampleView[] {
  return listStructureSamples(db, ownerSub, "pending", { platform, kind, limit });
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 手工补一条视频结构样本（ADR-099）。
 *
 * 视频样本允许没有公开链接；结构拆解只存主人填写的 JSON 对象。
 * 平台限视频平台，字段不全或重复指纹直接报 400，不写半条样本。
 */
export function createVideoStructureSample(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): StructureSampleView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const platform = body.platform;
  if (
    platform !== "douyin" &&
    platform !== "wechat_channels" &&
    platform !== "xiaohongshu" &&
    platform !== "bilibili"
  ) {
    throw new ValidationError("视频样本平台只能是抖音、视频号、小红书或 B站", {
      field: "platform",
    });
  }
  const title = cleanStructureTitle(body.title);
  if (!title) {
    throw new ValidationError("样本标题至少 2 个字", { field: "title" });
  }

  let url: string | null = null;
  if (typeof body.url === "string" && body.url.trim()) {
    const parsed = sanitizePublicUrl(body.url);
    if (!parsed.ok) throw new ValidationError(parsed.reason, { field: "url" });
    url = parsed.url;
  }

  const rawVideo = isRecord(body.video) ? body.video : body;
  const video = requireVideoFields({
    durationSec: rawVideo.durationSec,
    hookType: rawVideo.hookType,
    shotCount: rawVideo.shotCount,
    subtitleStyle: rawVideo.subtitleStyle,
    cta: rawVideo.cta,
  });
  const breakdown = requireVideoBreakdown(body.breakdown ?? {});
  const nowIso = now.toISOString();
  const batchId = `manual-${ulid()}`;
  const row: typeof structureSamples.$inferInsert = {
    id: ulid(),
    ownerSub: actor.sub,
    platform,
    kind: "video",
    title,
    url,
    structure: JSON.stringify(breakdown),
    signals: "{}",
    videoDurationSec: video.durationSec,
    videoHookType: video.hookType,
    videoShotCount: video.shotCount,
    videoSubtitleStyle: video.subtitleStyle,
    videoCta: video.cta,
    fingerprint: structureFingerprint(title, url ?? `platform:${platform}`),
    source: "manual",
    batchId,
    status: "pending",
    collectedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const result = db.insert(structureSamples).values(row).onConflictDoNothing().run();
  if (result.changes === 0) {
    throw new ValidationError("这条视频样本已经存在，换一个标题或链接", {
      field: "title",
    });
  }

  writeAudit(db, {
    actor,
    action: "structure.sample.manual_video",
    targetType: "structure_sample",
    targetId: row.id,
    detail: { platform, title, durationSec: video.durationSec, shotCount: video.shotCount },
    createdAt: nowIso,
  });

  return toSampleView(readSample(db, actor.sub, row.id));
}
