import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, like, or, sql } from "drizzle-orm";

import {
  INGEST_CONTENT_KIND_LABEL,
  INGEST_DESTINATION_LABEL,
  INGEST_SOURCE_LABEL,
  INGEST_TITLE_DEDUPE_DAYS,
  type IngestAiStatus,
  type IngestContentKind,
  type IngestDestination,
  type IngestItemStatus,
  type IngestItemView,
  type IngestRunStatus,
  type IngestRunView,
  type IngestSource,
  type IngestSourceRunView,
  type IngestSummary,
} from "@/lib/ingest";
import { localDateKey } from "@/lib/commerce";
import { normalizeSearchText } from "@/lib/search-query";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { auditEvents, ingestItems, ingestRuns, objects, settings } from "@/server/db/schema";

import type { IngestAssessment } from "./ai";
import type { IngestItemInput } from "./types";

/**
 * 内容获取的落库与读取（ADR-136）。
 *
 * 只写 `ingest_items` / `ingest_runs`；`settings` 里只存调度用的本地日期
 * 与每日开关。不存接口整段响应、HTML、Cookie 或登录态。
 */

export const INGEST_LAST_RUN_KEY = "ingest:last_run";
export const INGEST_ENABLED_KEY = "ingest:daily_enabled";
export const INGEST_LIST_LIMIT = 100;

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeJson(value: unknown, max: number): string {
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    return "{}";
  }
  return text.length <= max ? text : "{}";
}

function parseSignals(raw: string): Record<string, string | number | null> {
  const parsed = parseJson<unknown>(raw, {});
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const out: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === "number" || typeof value === "string" || value === null) {
      out[key] = value;
    }
  }
  return out;
}

function parseStringArray(raw: string): string[] {
  const parsed = parseJson<unknown>(raw, []);
  return Array.isArray(parsed)
    ? parsed.filter((item): item is string => typeof item === "string")
    : [];
}

export function readIngestSetting(db: AppDatabase, key: string): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, key))
    .get();
  return row?.value ?? null;
}

export function writeIngestSetting(
  db: AppDatabase,
  key: string,
  value: string,
  actor: ActorContext,
  nowIso: string,
): void {
  db.insert(settings)
    .values({
      key,
      valueEncrypted: value,
      updatedAt: nowIso,
      updatedBy: actor.sub,
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: { valueEncrypted: value, updatedAt: nowIso, updatedBy: actor.sub },
    })
    .run();
}

/** 每日开关默认开；只有明确写成 0 / false / off 才关。 */
export function readIngestEnabled(db: AppDatabase): boolean {
  const raw = (readIngestSetting(db, INGEST_ENABLED_KEY) ?? "").trim().toLowerCase();
  if (!raw) return true;
  return raw !== "0" && raw !== "false" && raw !== "off";
}

export function writeIngestEnabled(
  db: AppDatabase,
  actor: ActorContext,
  enabled: boolean,
  nowIso: string,
): void {
  writeIngestSetting(db, INGEST_ENABLED_KEY, enabled ? "1" : "0", actor, nowIso);
}

export function readIngestLastRun(db: AppDatabase): string | null {
  return readIngestSetting(db, INGEST_LAST_RUN_KEY);
}

export function writeIngestLastRun(
  db: AppDatabase,
  actor: ActorContext,
  date: string,
  nowIso: string,
): void {
  writeIngestSetting(db, INGEST_LAST_RUN_KEY, date, actor, nowIso);
}

export interface InsertIngestResult {
  inserted: number;
  duplicates: number;
  ids: string[];
}

function titleDupeSince(now: Date): string {
  return new Date(now.getTime() - INGEST_TITLE_DEDUPE_DAYS * 86_400_000).toISOString();
}

/**
 * 入库前三层去重：
 * 1. 规范 URL 已存在；
 * 2. 同来源同标题 7 天内已存在；
 * 3. 工作台已有对象（未删除）标题相同。
 *
 * 命中任一层都只计数，不覆盖旧条目。与已有资产重复的不导入，避免把
 * 同一篇内容反复喂给评分。
 */
export function insertIngestItems(
  db: AppDatabase,
  ownerSub: string,
  items: readonly IngestItemInput[],
  now: Date,
): InsertIngestResult {
  const nowIso = now.toISOString();
  const since = titleDupeSince(now);
  let inserted = 0;
  let duplicates = 0;
  const ids: string[] = [];

  for (const item of items) {
    const urlHit = db
      .select({ id: ingestItems.id })
      .from(ingestItems)
      .where(and(eq(ingestItems.ownerSub, ownerSub), eq(ingestItems.urlKey, item.urlKey)))
      .get();
    if (urlHit) {
      duplicates += 1;
      continue;
    }

    const titleHit = db
      .select({ id: ingestItems.id })
      .from(ingestItems)
      .where(
        and(
          eq(ingestItems.ownerSub, ownerSub),
          eq(ingestItems.source, item.source),
          eq(ingestItems.titleHash, item.titleHash),
          gte(ingestItems.fetchedAt, since),
        ),
      )
      .get();
    if (titleHit) {
      duplicates += 1;
      continue;
    }

    const assetHit = db
      .select({ id: objects.id })
      .from(objects)
      .where(
        and(
          eq(objects.ownerSub, ownerSub),
          isNull(objects.deletedAt),
          eq(objects.titleNorm, normalizeSearchText(item.title)),
        ),
      )
      .get();
    if (assetHit) {
      duplicates += 1;
      continue;
    }

    const id = ulid();
    try {
      db.insert(ingestItems)
        .values({
          id,
          ownerSub,
          source: item.source,
          url: item.url,
          urlKey: item.urlKey,
          title: item.title,
          titleHash: item.titleHash,
          summary: item.summary,
          bodyText: item.bodyText,
          author: item.author,
          publishedAt: item.publishedAt,
          signalsJson: safeJson(item.signals, 4000),
          rawJson: safeJson(item.raw, 20000),
          fetchedAt: item.fetchedAt,
          status: "candidate",
          destination: null,
          aiStatus: "pending",
          aiKind: null,
          aiKindReason: null,
          aiScore: null,
          aiReason: null,
          aiKeyPoints: "[]",
          aiModel: null,
          assessedAt: null,
          categoryCode: null,
          tags: "[]",
          draftObjectId: null,
          convertedAt: null,
          failReason: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
      inserted += 1;
      ids.push(id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed/i.test(message)) {
        duplicates += 1;
        continue;
      }
      throw error;
    }
  }

  return { inserted, duplicates, ids };
}

export interface PendingAssessmentItem {
  id: string;
  ownerSub: string;
  source: IngestSource;
  title: string;
  url: string;
  summary: string;
  bodyText: string;
}

/** 还没评或上次初判失败、仍可再试的条目。每天最多取一批，不无限重试。 */
export function listPendingAssessmentItems(
  db: AppDatabase,
  ownerSub: string,
  limit: number,
): PendingAssessmentItem[] {
  return db
    .select({
      id: ingestItems.id,
      ownerSub: ingestItems.ownerSub,
      source: ingestItems.source,
      title: ingestItems.title,
      url: ingestItems.url,
      summary: ingestItems.summary,
      bodyText: ingestItems.bodyText,
    })
    .from(ingestItems)
    .where(
      and(
        eq(ingestItems.ownerSub, ownerSub),
        eq(ingestItems.status, "candidate"),
        inArray(ingestItems.aiStatus, ["pending", "failed"]),
      ),
    )
    .orderBy(asc(ingestItems.fetchedAt), asc(ingestItems.id))
    .limit(limit)
    .all() as PendingAssessmentItem[];
}

export interface PassedIngestItem extends PendingAssessmentItem {
  aiScore: number | null;
  aiReason: string | null;
  aiKeyPoints: string[];
}

/** 已通过阈值、还没转草稿的条目；按分数从高到低处理。 */
export function listPassedUndraftedItems(
  db: AppDatabase,
  ownerSub: string,
  limit: number,
): PassedIngestItem[] {
  const rows = db
    .select()
    .from(ingestItems)
    .where(
      and(
        eq(ingestItems.ownerSub, ownerSub),
        eq(ingestItems.status, "candidate"),
        eq(ingestItems.aiStatus, "passed"),
        isNull(ingestItems.draftObjectId),
      ),
    )
    .orderBy(desc(ingestItems.aiScore), asc(ingestItems.fetchedAt))
    .limit(limit)
    .all();

  return rows.map((row) => ({
    id: row.id,
    ownerSub: row.ownerSub,
    source: row.source as IngestSource,
    title: row.title,
    url: row.url,
    summary: row.summary,
    bodyText: row.bodyText,
    aiScore: row.aiScore,
    aiReason: row.aiReason,
    aiKeyPoints: parseStringArray(row.aiKeyPoints),
  }));
}

export type IngestAssessmentOutcome = "passed" | "rejected" | "news";

/**
 * 写回 AI 初判，并决定去向：
 * - news → 新闻池，只存档，不转资产（分数再高也不转）；
 * - evergreen 且达到阈值 → 等转资产草稿；
 * - evergreen 低于阈值 → 仅存档。
 */
export function applyIngestAssessment(
  db: AppDatabase,
  itemId: string,
  assessment: IngestAssessment,
  minScore: number,
  nowIso: string,
): IngestAssessmentOutcome {
  if (assessment.contentKind === "news") {
    db.update(ingestItems)
      .set({
        status: "news",
        destination: "news",
        aiStatus: "news",
        aiKind: "news",
        aiKindReason: assessment.kindReason,
        aiScore: assessment.score,
        aiReason: assessment.reason,
        aiKeyPoints: safeJson(assessment.keyPoints, 2000),
        aiModel: assessment.model,
        assessedAt: assessment.assessedAt,
        failReason: null,
        updatedAt: nowIso,
      })
      .where(eq(ingestItems.id, itemId))
      .run();
    return "news";
  }

  const passed = assessment.score >= minScore;
  db.update(ingestItems)
    .set({
      status: passed ? "candidate" : "archived",
      destination: passed ? null : "archive",
      aiStatus: passed ? "passed" : "rejected",
      aiKind: "evergreen",
      aiKindReason: assessment.kindReason,
      aiScore: assessment.score,
      aiReason: assessment.reason,
      aiKeyPoints: safeJson(assessment.keyPoints, 2000),
      aiModel: assessment.model,
      assessedAt: assessment.assessedAt,
      failReason: passed ? null : `AI 初判 ${assessment.score} 分，低于阈值 ${minScore}`,
      updatedAt: nowIso,
    })
    .where(eq(ingestItems.id, itemId))
    .run();
  return passed ? "passed" : "rejected";
}

export function markIngestAssessmentFailed(
  db: AppDatabase,
  itemId: string,
  reason: string,
  nowIso: string,
): void {
  db.update(ingestItems)
    .set({
      aiStatus: "failed",
      failReason: reason.slice(0, 300),
      updatedAt: nowIso,
    })
    .where(eq(ingestItems.id, itemId))
    .run();
}

export function markIngestItemDraft(
  db: AppDatabase,
  itemId: string,
  input: { draftObjectId: string; categoryCode: string | null; tags: string[] },
  nowIso: string,
): void {
  db.update(ingestItems)
    .set({
      status: "draft",
      destination: "asset",
      draftObjectId: input.draftObjectId,
      categoryCode: input.categoryCode,
      tags: safeJson(input.tags, 1000),
      convertedAt: nowIso,
      failReason: null,
      updatedAt: nowIso,
    })
    .where(eq(ingestItems.id, itemId))
    .run();
}

export function markIngestItemFailed(
  db: AppDatabase,
  itemId: string,
  reason: string,
  nowIso: string,
): void {
  db.update(ingestItems)
    .set({
      status: "failed",
      failReason: reason.slice(0, 300),
      updatedAt: nowIso,
    })
    .where(eq(ingestItems.id, itemId))
    .run();
}

export function toIngestItemView(row: typeof ingestItems.$inferSelect): IngestItemView {
  return {
    id: row.id,
    source: row.source as IngestSource,
    sourceLabel: INGEST_SOURCE_LABEL[row.source as IngestSource] ?? row.source,
    url: row.url,
    title: row.title,
    summary: row.summary,
    author: row.author,
    publishedAt: row.publishedAt,
    signals: parseSignals(row.signalsJson),
    fetchedAt: row.fetchedAt,
    status: row.status as IngestItemStatus,
    statusLabel:
      ({
        candidate: "待处理",
        news: "已进新闻池",
        archived: "已存档",
        draft: "已转草稿",
        failed: "处理失败",
      } as const)[row.status as IngestItemStatus] ?? row.status,
    destination: (row.destination as IngestDestination | null) ?? null,
    destinationLabel: row.destination
      ? INGEST_DESTINATION_LABEL[row.destination as IngestDestination] ?? row.destination
      : null,
    aiStatus: row.aiStatus as IngestAiStatus,
    aiStatusLabel:
      ({
        pending: "待初判",
        passed: "值得资产化",
        rejected: "只存档",
        news: "新闻/动态",
        failed: "初判失败",
      } as const)[row.aiStatus as IngestAiStatus] ?? row.aiStatus,
    aiKind: (row.aiKind as IngestContentKind | null) ?? null,
    aiKindLabel: row.aiKind
      ? INGEST_CONTENT_KIND_LABEL[row.aiKind as IngestContentKind] ?? row.aiKind
      : null,
    aiKindReason: row.aiKindReason,
    aiScore: row.aiScore,
    aiReason: row.aiReason,
    aiKeyPoints: parseStringArray(row.aiKeyPoints),
    categoryCode: row.categoryCode,
    tags: parseStringArray(row.tags),
    draftObjectId: row.draftObjectId,
    convertedAt: row.convertedAt,
    failReason: row.failReason,
  };
}

export interface ListIngestItemsOptions {
  source?: IngestSource | null;
  status?: IngestItemStatus | null;
  destination?: IngestDestination | null;
  limit?: number;
}

export function listIngestItems(
  db: AppDatabase,
  ownerSub: string,
  options: ListIngestItemsOptions = {},
): IngestItemView[] {
  const conditions = [eq(ingestItems.ownerSub, ownerSub)];
  if (options.source) conditions.push(eq(ingestItems.source, options.source));
  if (options.status) conditions.push(eq(ingestItems.status, options.status));
  if (options.destination) conditions.push(eq(ingestItems.destination, options.destination));

  return db
    .select()
    .from(ingestItems)
    .where(and(...conditions))
    .orderBy(desc(ingestItems.fetchedAt), desc(ingestItems.id))
    .limit(options.limit ?? 60)
    .all()
    .map(toIngestItemView);
}

export function ingestSummary(db: AppDatabase, ownerSub: string, now: Date): IngestSummary {
  const today = localDateKey(now);
  const rows = db
    .select({ status: ingestItems.status, count: sql<number>`count(*)` })
    .from(ingestItems)
    .where(eq(ingestItems.ownerSub, ownerSub))
    .groupBy(ingestItems.status)
    .all();

  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.status] = Number(row.count);

  const todayRow = db
    .select({ count: sql<number>`count(*)` })
    .from(ingestItems)
    .where(
      and(
        eq(ingestItems.ownerSub, ownerSub),
        sql`substr(${ingestItems.fetchedAt}, 1, 10) = ${today}`,
      ),
    )
    .get();

  const last = db
    .select({ finishedAt: ingestRuns.finishedAt })
    .from(ingestRuns)
    .where(eq(ingestRuns.ownerSub, ownerSub))
    .orderBy(desc(ingestRuns.finishedAt))
    .limit(1)
    .get();

  return {
    total: Object.values(counts).reduce((sum, value) => sum + value, 0),
    todayFetched: Number(todayRow?.count ?? 0),
    candidate: counts.candidate ?? 0,
    news: counts.news ?? 0,
    archived: counts.archived ?? 0,
    draft: counts.draft ?? 0,
    failed: counts.failed ?? 0,
    lastRunAt: last?.finishedAt ?? null,
  };
}

export function recordIngestRun(
  db: AppDatabase,
  input: {
    ownerSub: string;
    trigger: "schedule" | "manual";
    status: IngestRunStatus;
    sources: IngestSourceRunView[];
    fetched: number;
    inserted: number;
    duplicates: number;
    passed: number;
    rejected: number;
    news: number;
    drafted: number;
    failed: number;
    reason: string | null;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
  },
): IngestRunView {
  const id = ulid();
  db.insert(ingestRuns)
    .values({
      id,
      ownerSub: input.ownerSub,
      trigger: input.trigger,
      status: input.status,
      sourcesJson: safeJson(input.sources, 20000),
      fetched: input.fetched,
      inserted: input.inserted,
      duplicates: input.duplicates,
      passed: input.passed,
      rejected: input.rejected,
      news: input.news,
      drafted: input.drafted,
      failed: input.failed,
      reason: input.reason,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
      durationMs: input.durationMs,
    })
    .run();

  return toIngestRunView({
    id,
    ownerSub: input.ownerSub,
    trigger: input.trigger,
    status: input.status,
    sourcesJson: safeJson(input.sources, 20000),
    fetched: input.fetched,
    inserted: input.inserted,
    duplicates: input.duplicates,
    passed: input.passed,
    rejected: input.rejected,
    news: input.news,
    drafted: input.drafted,
    failed: input.failed,
    reason: input.reason,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    durationMs: input.durationMs,
  });
}

function parseSources(raw: string): IngestSourceRunView[] {
  const parsed = parseJson<unknown>(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item): item is Record<string, unknown> => {
      if (typeof item !== "object" || item === null) return false;
      const record = item as Record<string, unknown>;
      return typeof record.source === "string" && typeof record.status === "string";
    })
    .map((record) => ({
      source: record.source as IngestSource,
      status: record.status as IngestRunStatus,
      fetched: Number(record.fetched ?? 0),
      inserted: Number(record.inserted ?? 0),
      duplicates: Number(record.duplicates ?? 0),
      skipped: Number(record.skipped ?? 0),
      failed: Number(record.failed ?? 0),
      news: Number(record.news ?? 0),
      reason: typeof record.reason === "string" ? record.reason : null,
    }));
}

export function toIngestRunView(row: typeof ingestRuns.$inferSelect): IngestRunView {
  const status = row.status as IngestRunStatus;
  return {
    id: row.id,
    trigger: row.trigger as "schedule" | "manual",
    status,
    statusLabel:
      ({ ok: "成功", partial: "部分成功", skipped: "跳过", failed: "失败" } as const)[status] ??
      status,
    fetched: row.fetched,
    inserted: row.inserted,
    duplicates: row.duplicates,
    passed: row.passed,
    rejected: row.rejected,
    news: row.news,
    drafted: row.drafted,
    failed: row.failed,
    reason: row.reason,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    durationMs: row.durationMs,
    sources: parseSources(row.sourcesJson),
  };
}

export function listIngestRuns(
  db: AppDatabase,
  ownerSub: string,
  limit = 10,
): IngestRunView[] {
  return db
    .select()
    .from(ingestRuns)
    .where(eq(ingestRuns.ownerSub, ownerSub))
    .orderBy(desc(ingestRuns.finishedAt))
    .limit(limit)
    .all()
    .map(toIngestRunView);
}

export function latestIngestRun(db: AppDatabase, ownerSub: string): IngestRunView | null {
  return listIngestRuns(db, ownerSub, 1)[0] ?? null;
}

/** 统计用：今天是否已有成功 / 部分成功的运行。 */
export interface IngestVocabularyChange {
  id: string;
  action: string;
  actionLabel: string;
  targetType: string | null;
  targetId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
}

const VOCABULARY_ACTION_LABEL: Record<string, string> = {
  "ingest.vocabulary": "入库新建 / 复用词条",
  "ingest.category.sync": "历史草稿同步分类",
  "vocabulary.category.create": "新建分类",
  "vocabulary.category.update": "改名 / 停用分类",
  "vocabulary.category.delete": "删除分类",
  "vocabulary.tag.create": "新建标签",
  "vocabulary.tag.update": "改名标签",
  "vocabulary.tag.delete": "删除标签",
  "vocabulary.tag.merge": "合并标签",
};

/**
 * 入库相关词表动作的历史：新建 / 复用 / 合并 / 回溯改类。
 * 审计 detail 里保留了旧值与撤销目标，至少可查；撤销走现有词表管理页。
 */
export function listIngestVocabularyChanges(
  db: AppDatabase,
  ownerSub: string,
  limit = 10,
): IngestVocabularyChange[] {
  const rows = db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.actorSub, ownerSub),
        or(
          eq(auditEvents.action, "ingest.vocabulary"),
          eq(auditEvents.action, "ingest.category.sync"),
          like(auditEvents.action, "vocabulary.%"),
        ),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(Math.min(Math.max(limit, 1), 50))
    .all();

  return rows.map((row) => {
    let detail: Record<string, unknown> | null = null;
    if (row.detail) {
      const parsed = parseJson<unknown>(row.detail, null);
      detail =
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
    }
    return {
      id: row.id,
      action: row.action,
      actionLabel: VOCABULARY_ACTION_LABEL[row.action] ?? row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      detail,
      createdAt: row.createdAt,
    };
  });
}

export function hasIngestRunToday(db: AppDatabase, ownerSub: string, now: Date): boolean {
  const today = localDateKey(now);
  const row = db
    .select({ id: ingestRuns.id })
    .from(ingestRuns)
    .where(
      and(
        eq(ingestRuns.ownerSub, ownerSub),
        inArray(ingestRuns.status, ["ok", "partial"]),
        isNotNull(ingestRuns.finishedAt),
        sql`substr(${ingestRuns.finishedAt}, 1, 10) = ${today}`,
      ),
    )
    .get();
  return Boolean(row);
}
