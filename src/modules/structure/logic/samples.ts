import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { DomainError, NotFoundError, ValidationError } from "@/domain/errors";
import { sanitizePublicUrl } from "@/lib/identity";
import {
  isLowFollowerHighLike,
  STRUCTURE_SAMPLE_STATUS_LABEL,
  type StructureKind,
  type StructurePlatformId,
  type StructureSampleStatus,
  type StructureSourceType,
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
  readVideoDraftFromRow,
  readVideoFieldsFromRow,
  requireVideoBreakdown,
  requireVideoFields,
  type StructureVideoDraft,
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
  /** 视频样本的完整五字段；缺任一项为空，改用 `videoDraft` 看已填部分。 */
  video: StructureVideoFields | null;
  /** 视频样本的部分字段（采集 / 录屏导入后由人补全）。 */
  videoDraft: StructureVideoDraft | null;
  /** 视频样本的结构拆解 JSON；图文样本为空。 */
  breakdown: Record<string, unknown> | null;
  signals: Record<string, string | number>;
  source: "search" | "paste" | "manual";
  /** public / manual / local_recording（ADR-104）。 */
  sourceType: StructureSourceType;
  authorFollowers: number | null;
  likeCount: number | null;
  publishedAt: string | null;
  lowFollowerHighLike: boolean;
  /** 人工确认后才会被视频模板归纳使用；为空表示还没确认。 */
  confirmedAt: string | null;
  /** 本地录屏文件的仓库相对路径。 */
  sourceFilePath: string | null;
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
  const videoDraft = kind === "video" ? readVideoDraftFromRow(row) : null;
  return {
    id: row.id,
    platform: row.platform as StructurePlatformId,
    kind,
    title: row.title,
    url: row.url,
    structure: kind === "article" ? parseFeatures(row.structure) : null,
    video: kind === "video" ? readVideoFieldsFromRow(row) : null,
    videoDraft,
    breakdown: kind === "video" ? readVideoBreakdown(row.structure) : null,
    signals: parseSignals(row.signals),
    source: row.source as StructureSampleView["source"],
    sourceType: (row.sourceType as StructureSourceType) ?? "public",
    authorFollowers: row.authorFollowers ?? null,
    likeCount: row.likeCount ?? null,
    publishedAt: row.publishedAt ?? null,
    lowFollowerHighLike: row.lowFollowerHighLike === 1,
    confirmedAt: row.confirmedAt ?? null,
    sourceFilePath: row.sourceFilePath ?? null,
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
        sourceType: source === "manual" ? "manual" : "public",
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
  const conditions = [
    eq(structureSamples.ownerSub, ownerSub),
    eq(structureSamples.status, "pending"),
    eq(structureSamples.platform, platform),
    eq(structureSamples.kind, kind),
  ];
  // 视频样本采集 / 录屏导入后必须人工确认，才允许进入模板归纳（ADR-104）。
  if (kind === "video") conditions.push(isNotNull(structureSamples.confirmedAt));
  return db
    .select()
    .from(structureSamples)
    .where(and(...conditions))
    .orderBy(desc(structureSamples.collectedAt), desc(structureSamples.id))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all()
    .map(toSampleView);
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
    sourceType: "manual",
    confirmedAt: nowIso,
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

/** 桥接采到的视频样本元数据：只含公开可见字段，缺项留空。 */
export interface StructureVideoBridgeSample {
  title?: unknown;
  url?: unknown;
  signals?: unknown;
  video?: unknown;
  structure?: unknown;
}

interface NormalizedVideoSample {
  title: string;
  url: string;
  durationSec: number | null;
  subject: string | null;
  authorFollowers: number | null;
  likeCount: number | null;
  publishedAt: string | null;
  signals: Record<string, string | number>;
  extra: Record<string, unknown>;
}

function readOptionalInt(value: unknown, min: number, max: number): number | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = Math.round(number);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function readOptionalText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, max);
  return text || null;
}

function normalizeVideoBridgeSample(
  raw: StructureVideoBridgeSample,
  platform: StructurePlatformId,
): NormalizedVideoSample | null {
  const title = cleanStructureTitle(raw.title);
  if (!title) return null;
  if (typeof raw.url !== "string" || !raw.url.trim()) return null;
  const parsed = sanitizePublicUrl(raw.url);
  if (!parsed.ok) return null;
  if (!isStructureItemUrl(platform, parsed.url)) return null;

  const video =
    typeof raw.video === "object" && raw.video !== null && !Array.isArray(raw.video)
      ? (raw.video as Record<string, unknown>)
      : {};
  const structure =
    typeof raw.structure === "object" && raw.structure !== null && !Array.isArray(raw.structure)
      ? (raw.structure as Record<string, unknown>)
      : {};
  return {
    title,
    url: parsed.url,
    durationSec: readOptionalInt(video.durationSec, 1, 3600),
    subject: readOptionalText(video.author, 60),
    authorFollowers: readOptionalInt(video.authorFollowers, 1, 1_000_000_000),
    likeCount: readOptionalInt(video.likeCount, 0, 1_000_000_000),
    publishedAt: readOptionalText(video.publishedAt, 40),
    signals: normalizeSignals(raw.signals),
    extra: structure,
  };
}

/**
 * 公开页面采到的视频样本（ADR-104）。
 *
 * 只存标题、公开链接、公开可见的粉丝 / 点赞 / 发布时间、列表信号，
 * 以及自动能得到的结构特征（时长、赞粉比、话题）。钩子类型、分镜数、
 * 字幕风格留空，等人工补全；未确认前不参与模板归纳。
 */
export function insertVideoStructureSamples(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
  batchId: string,
  items: StructureVideoBridgeSample[],
  nowIso: string,
  options: { keyword?: string | null } = {},
): InsertStructureSamplesResult {
  const keyword = typeof options.keyword === "string" ? options.keyword.trim() : "";
  let inserted = 0;
  let duplicates = 0;
  let filtered = 0;

  for (const item of items) {
    const normalized = normalizeVideoBridgeSample(item, platform);
    if (!normalized) {
      filtered += 1;
      continue;
    }
    const lowFollowerHighLike = isLowFollowerHighLike(
      normalized.authorFollowers,
      normalized.likeCount,
    );
    const ratio =
      normalized.authorFollowers !== null && normalized.likeCount !== null
        ? Math.round((normalized.likeCount / Math.max(normalized.authorFollowers, 1)) * 100) / 100
        : null;
    const structure = {
      source: "public_metadata",
      durationSec: normalized.durationSec,
      likeFollowerRatio: ratio,
      hookType: null,
      shotCount: null,
      subtitleStyle: null,
      note: "钩子类型 / 分镜数 / 字幕风格需要人工补全后再确认",
      ...normalized.extra,
    };
    const signals: Record<string, string | number> = { ...normalized.signals };
    if (normalized.authorFollowers !== null) signals.粉丝 ??= normalized.authorFollowers;
    if (normalized.likeCount !== null) signals.点赞 ??= normalized.likeCount;
    if (normalized.durationSec !== null) signals.时长 ??= `${normalized.durationSec}秒`;
    if (ratio !== null) signals.赞粉比 ??= ratio;
    if (keyword) signals.信号源 = `搜索:${keyword}`;

    const result = db
      .insert(structureSamples)
      .values({
        id: ulid(),
        ownerSub,
        platform,
        kind: "video",
        title: normalized.title,
        url: normalized.url,
        structure: JSON.stringify(structure).slice(0, 8000),
        signals: JSON.stringify(signals).slice(0, 1000),
        videoDurationSec: normalized.durationSec,
        videoHookType: null,
        videoShotCount: null,
        videoSubtitleStyle: null,
        videoCta: null,
        sourceType: "public",
        authorFollowers: normalized.authorFollowers,
        likeCount: normalized.likeCount,
        publishedAt: normalized.publishedAt,
        lowFollowerHighLike: lowFollowerHighLike ? 1 : 0,
        confirmedAt: null,
        fingerprint: structureFingerprint(normalized.title, normalized.url),
        source: "search",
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

/**
 * 人工补全并确认一条视频样本（ADR-104）。
 *
 * 视频五字段必须齐全；确认后才会进入视频模板归纳。只改本行，不删数据。
 */
export function completeVideoStructureSample(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  body: unknown,
  now: Date = new Date(),
): StructureSampleView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const current = readSample(db, actor.sub, id);
  if (current.kind !== "video") {
    throw new ValidationError("只有视频样本需要补全视频字段", { field: "kind" });
  }
  if (current.status === "used") {
    throw new DomainError("INVALID_TRANSITION", "这条样本已经用于归纳模板，不能再改", {
      from: current.status,
    });
  }
  const rawVideo = isRecord(body.video) ? body.video : body;
  const video = requireVideoFields({
    durationSec: rawVideo.durationSec ?? current.videoDurationSec,
    hookType: rawVideo.hookType,
    shotCount: rawVideo.shotCount ?? current.videoShotCount,
    subtitleStyle: rawVideo.subtitleStyle,
    cta: rawVideo.cta,
  });
  let breakdown: Record<string, unknown>;
  if (body.breakdown === undefined) {
    breakdown = readVideoBreakdown(current.structure) ?? {};
  } else {
    breakdown = requireVideoBreakdown(body.breakdown);
  }
  breakdown = {
    ...breakdown,
    confirmed: true,
    confirmedAt: now.toISOString(),
    note: "人工补全后确认",
  };
  if (JSON.stringify(breakdown).length > 8000) {
    throw new ValidationError("结构拆解太长，最多 8000 字", { field: "breakdown" });
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(structureSamples)
      .set({
        videoDurationSec: video.durationSec,
        videoHookType: video.hookType,
        videoShotCount: video.shotCount,
        videoSubtitleStyle: video.subtitleStyle,
        videoCta: video.cta,
        structure: JSON.stringify(breakdown).slice(0, 8000),
        confirmedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(structureSamples.id, id))
      .run();
    writeAudit(database, {
      actor,
      action: "structure.sample.complete_video",
      targetType: "structure_sample",
      targetId: id,
      detail: {
        platform: current.platform,
        durationSec: video.durationSec,
        shotCount: video.shotCount,
      },
      createdAt: nowIso,
    });
  });

  return toSampleView(readSample(db, actor.sub, id));
}

/** 本地录屏素材条目：只返回还没有被忽略、且文件路径已登记的视频样本。 */
export function listLocalRecordingMaterials(
  db: AppDatabase,
  ownerSub: string,
  limit = 50,
): StructureSampleView[] {
  return db
    .select()
    .from(structureSamples)
    .where(
      and(
        eq(structureSamples.ownerSub, ownerSub),
        eq(structureSamples.kind, "video"),
        eq(structureSamples.sourceType, "local_recording"),
        isNotNull(structureSamples.sourceFilePath),
      ),
    )
    .orderBy(desc(structureSamples.collectedAt), desc(structureSamples.id))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all()
    .map(toSampleView);
}

/** 每个样本批次的条数；模板页用它显示这一版模板用了多少样本。 */
export function structureSampleBatchCounts(
  db: AppDatabase,
  ownerSub: string,
): Record<string, number> {
  const rows = db
    .select({ batchId: structureSamples.batchId, n: sql<number>`count(*)` })
    .from(structureSamples)
    .where(eq(structureSamples.ownerSub, ownerSub))
    .groupBy(structureSamples.batchId)
    .all();
  return Object.fromEntries(rows.map((row) => [row.batchId, Number(row.n)]));
}
