import { and, desc, eq, gte, isNull, lt, or, sql, type SQL } from "drizzle-orm";

import {
  AI_NEWS_CATEGORY_ORDER,
  aiNewsCategoryLabel,
  type AiNewsCategoryCount,
  type AiNewsItemView,
  type AiNewsListResult,
  type AiNewsRunStatus,
  type AiNewsRunView,
  type AiNewsSummary,
} from "@/lib/ai-news";
import type { KeywordCloudSourceDoc } from "@/lib/keyword-cloud";
import { isDateKey, localDateKey, localDayRange } from "@/lib/commerce";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { aiNewsItems, aiNewsRuns, settings } from "@/server/db/schema";

import type { NormalizedAiNewsItem } from "./normalize";

/**
 * AIHOT 条目的落库与读取（ADR-102）。
 *
 * 只写 `ai_news_items` / `ai_news_runs`。`settings` 里只存调度用的本地日期、
 * 最近尝试时间与两条接口的 ETag；不存接口整段响应。
 */

export const AI_NEWS_LAST_RUN_KEY = "ai-news:last_run";
export const AI_NEWS_LAST_ATTEMPT_KEY = "ai-news:last_attempt";
export const AI_NEWS_ETAG_ITEMS_KEY = "ai-news:etag:items";
export const AI_NEWS_ETAG_HOT_KEY = "ai-news:etag:hot";

export const AI_NEWS_LIST_LIMIT = 100;
export const AI_NEWS_DEFAULT_LIST_LIMIT = 50;

const EFFECTIVE_TIME = sql<string>`coalesce(${aiNewsItems.publishedAt}, ${aiNewsItems.discoveredAt}, ${aiNewsItems.lastSeenAt})`;

function parseCategoryCounts(raw: string): Record<string, number> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        out[key] = Math.round(value);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function toAiNewsItemView(row: typeof aiNewsItems.$inferSelect): AiNewsItemView {
  return {
    id: row.id,
    externalId: row.externalId,
    title: row.title,
    url: row.url,
    aihotUrl: row.aihotUrl,
    storyUrl: row.storyUrl,
    summary: row.summary,
    sourceName: row.sourceName,
    category: row.category,
    categoryLabel: aiNewsCategoryLabel(row.category),
    categoryInferred: row.categoryInferred,
    score: row.score,
    hotRank: row.hotRank,
    hotSignalCount: row.hotSignalCount,
    hotSourceCount: row.hotSourceCount,
    isSelected: row.isSelected,
    isHot: row.isHot,
    publishedAt: row.publishedAt,
    discoveredAt: row.discoveredAt,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
    occurredAt: row.publishedAt ?? row.discoveredAt ?? row.firstSeenAt,
    promotedTopicId: row.promotedTopicId,
  };
}

export function toAiNewsRunView(row: typeof aiNewsRuns.$inferSelect): AiNewsRunView {
  return {
    id: row.id,
    trigger: row.trigger as AiNewsRunView["trigger"],
    status: row.status as AiNewsRunStatus,
    itemsFetched: row.itemsFetched,
    hotFetched: row.hotFetched,
    inserted: row.inserted,
    updated: row.updated,
    categoryCounts: parseCategoryCounts(row.categoryCounts),
    reason: row.reason,
    httpStatusItems: row.httpStatusItems,
    httpStatusHot: row.httpStatusHot,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    durationMs: row.durationMs,
  };
}

export function readAiNewsSetting(db: AppDatabase, key: string): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, key))
    .get();
  return row?.value ?? null;
}

export function writeAiNewsSetting(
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
      set: {
        valueEncrypted: value,
        updatedAt: nowIso,
        updatedBy: actor.sub,
      },
    })
    .run();
}

export function readAiNewsLastRun(db: AppDatabase): string | null {
  return readAiNewsSetting(db, AI_NEWS_LAST_RUN_KEY);
}

export function readAiNewsLastAttempt(db: AppDatabase): string | null {
  return readAiNewsSetting(db, AI_NEWS_LAST_ATTEMPT_KEY);
}

function mergeRawJson(existing: string, item: NormalizedAiNewsItem): string {
  try {
    const parsed = JSON.parse(existing) as unknown;
    const base =
      typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    const incoming = JSON.parse(item.rawJson) as unknown;
    const merged = {
      ...base,
      ...(item.isSelected ? { selected: incoming } : {}),
      ...(item.isHot ? { hot: incoming } : {}),
    };
    const text = JSON.stringify(merged);
    return text.length <= 190_000 ? text : item.rawJson;
  } catch {
    return item.rawJson;
  }
}

/**
 * 按 external_id / url / 标题哈希去重后 upsert。
 *
 * 同一标题的不同来源只保留第一行；后来的是热榜条目时，补齐热榜名次与
 * 信号数，不新建第二行。返回新增 / 更新条数，供运行记录使用。
 */
export function upsertAiNewsItems(
  db: AppDatabase,
  items: readonly NormalizedAiNewsItem[],
  nowIso: string,
): { inserted: number; updated: number } {
  let inserted = 0;
  let updated = 0;

  for (const item of items) {
    const conditions = [eq(aiNewsItems.url, item.url), eq(aiNewsItems.titleHash, item.titleHash)];
    if (item.externalId) {
      conditions.push(eq(aiNewsItems.externalId, item.externalId));
    }

    const existing = db
      .select()
      .from(aiNewsItems)
      .where(or(...conditions))
      .get();

    if (!existing) {
      db.insert(aiNewsItems)
        .values({
          id: ulid(),
          externalId: item.externalId,
          url: item.url,
          aihotUrl: item.aihotUrl,
          storyUrl: item.storyUrl,
          title: item.title,
          titleHash: item.titleHash,
          summary: item.summary,
          sourceName: item.sourceName,
          category: item.category,
          categoryInferred: item.categoryInferred,
          score: item.score,
          hotRank: item.hotRank,
          hotSignalCount: item.hotSignalCount,
          hotSourceCount: item.hotSourceCount,
          isSelected: item.isSelected,
          isHot: item.isHot,
          publishedAt: item.publishedAt,
          discoveredAt: item.discoveredAt,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          fetchedAt: nowIso,
          rawJson: item.rawJson,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
      inserted += 1;
      continue;
    }

    const preferIncomingCategory = existing.categoryInferred && !item.categoryInferred;
    db.update(aiNewsItems)
      .set({
        externalId: existing.externalId ?? item.externalId,
        storyUrl: existing.storyUrl ?? item.storyUrl,
        summary: existing.summary || item.summary,
        sourceName: existing.sourceName ?? item.sourceName,
        category: preferIncomingCategory ? item.category : existing.category,
        categoryInferred: preferIncomingCategory
          ? item.categoryInferred
          : existing.categoryInferred,
        score: item.score ?? existing.score,
        hotRank: item.isHot ? item.hotRank : existing.hotRank,
        hotSignalCount: item.isHot ? item.hotSignalCount : existing.hotSignalCount,
        hotSourceCount: item.isHot ? item.hotSourceCount : existing.hotSourceCount,
        isSelected: existing.isSelected || item.isSelected,
        isHot: existing.isHot || item.isHot,
        publishedAt: existing.publishedAt ?? item.publishedAt,
        discoveredAt: existing.discoveredAt ?? item.discoveredAt,
        lastSeenAt: nowIso,
        fetchedAt: nowIso,
        rawJson: mergeRawJson(existing.rawJson, item),
        updatedAt: nowIso,
      })
      .where(eq(aiNewsItems.id, existing.id))
      .run();
    updated += 1;
  }

  return { inserted, updated };
}

export function recordAiNewsRun(
  db: AppDatabase,
  input: {
    trigger: "schedule" | "manual";
    status: AiNewsRunStatus;
    itemsFetched: number;
    hotFetched: number;
    inserted: number;
    updated: number;
    categoryCounts: Record<string, number>;
    reason: string | null;
    httpStatusItems: number | null;
    httpStatusHot: number | null;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
  },
): AiNewsRunView {
  const id = ulid();
  db.insert(aiNewsRuns)
    .values({
      id,
      trigger: input.trigger,
      status: input.status,
      itemsFetched: input.itemsFetched,
      hotFetched: input.hotFetched,
      inserted: input.inserted,
      updated: input.updated,
      categoryCounts: JSON.stringify(input.categoryCounts),
      reason: input.reason,
      httpStatusItems: input.httpStatusItems,
      httpStatusHot: input.httpStatusHot,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
      durationMs: input.durationMs,
    })
    .run();

  const row = db.select().from(aiNewsRuns).where(eq(aiNewsRuns.id, id)).get();
  if (!row) throw new Error("AI 热点运行记录没有写进去");
  return toAiNewsRunView(row);
}

export function latestAiNewsRun(db: AppDatabase): AiNewsRunView | null {
  const row = db
    .select()
    .from(aiNewsRuns)
    .orderBy(desc(aiNewsRuns.finishedAt), desc(aiNewsRuns.id))
    .limit(1)
    .get();
  return row ? toAiNewsRunView(row) : null;
}

export function listAiNewsRuns(db: AppDatabase, limit = 10): AiNewsRunView[] {
  const bounded = Math.max(1, Math.min(limit, 50));
  return db
    .select()
    .from(aiNewsRuns)
    .orderBy(desc(aiNewsRuns.finishedAt), desc(aiNewsRuns.id))
    .limit(bounded)
    .all()
    .map(toAiNewsRunView);
}

function sortCategories(counts: Map<string, number>): AiNewsCategoryCount[] {
  const ordered: AiNewsCategoryCount[] = [];
  for (const category of AI_NEWS_CATEGORY_ORDER) {
    const count = counts.get(category) ?? 0;
    if (count > 0) {
      ordered.push({ category, label: aiNewsCategoryLabel(category), count });
    }
    counts.delete(category);
  }
  for (const [category, count] of counts) {
    if (count > 0) {
      ordered.push({ category, label: aiNewsCategoryLabel(category), count });
    }
  }
  return ordered;
}

function categoryCountsFor(db: AppDatabase, where: SQL | undefined): AiNewsCategoryCount[] {
  const rows = db
    .select({ category: aiNewsItems.category, n: sql<number>`count(*)` })
    .from(aiNewsItems)
    .where(where)
    .groupBy(aiNewsItems.category)
    .all();
  return sortCategories(new Map(rows.map((row) => [row.category, Number(row.n)])));
}

export interface ListAiNewsOptions {
  category?: string | null;
  /** 本地日期键 YYYY-MM-DD；按原文发布时间优先、其次发现 / 入库时间筛选。 */
  date?: string | null;
  limit?: number;
}

/** 列表 + 今日概览。页面与只读接口共用。 */
export function listAiNews(
  db: AppDatabase,
  options: ListAiNewsOptions = {},
  now: Date = new Date(),
): AiNewsListResult {
  const limit = Math.max(
    1,
    Math.min(options.limit ?? AI_NEWS_DEFAULT_LIST_LIMIT, AI_NEWS_LIST_LIMIT),
  );

  const filters: SQL[] = [];
  if (options.category) filters.push(eq(aiNewsItems.category, options.category));
  if (options.date) {
    if (!isDateKey(options.date)) {
      throw new Error("日期必须是 YYYY-MM-DD");
    }
    const range = localDayRange(options.date);
    filters.push(gte(EFFECTIVE_TIME, range.start), lt(EFFECTIVE_TIME, range.end));
  }
  const where = filters.length > 0 ? and(...filters) : undefined;

  const rows = db
    .select()
    .from(aiNewsItems)
    .where(where)
    .orderBy(desc(EFFECTIVE_TIME), desc(aiNewsItems.id))
    .limit(limit)
    .all();

  const today = localDateKey(now);
  const todayRange = localDayRange(today);
  const todayFilters = and(
    gte(aiNewsItems.lastSeenAt, todayRange.start),
    lt(aiNewsItems.lastSeenAt, todayRange.end),
  );

  const totalRow = db
    .select({ n: sql<number>`count(*)` })
    .from(aiNewsItems)
    .where(where)
    .get();
  const todayRow = db
    .select({ n: sql<number>`count(*)` })
    .from(aiNewsItems)
    .where(todayFilters)
    .get();

  const summary: AiNewsSummary = {
    total: Number(totalRow?.n ?? 0),
    todayCount: Number(todayRow?.n ?? 0),
    todayCategories: categoryCountsFor(db, todayFilters),
    lastFetchedAt: latestAiNewsRun(db)?.finishedAt ?? null,
  };

  return {
    items: rows.map(toAiNewsItemView),
    summary,
    lastRun: latestAiNewsRun(db),
  };
}

/** 需求页用的少量未进需求候选，按时间倒序。 */
export function listAiNewsCandidates(db: AppDatabase, limit = 5): AiNewsItemView[] {
  const bounded = Math.max(1, Math.min(limit, 20));
  return db
    .select()
    .from(aiNewsItems)
    .where(isNull(aiNewsItems.promotedTopicId))
    .orderBy(desc(EFFECTIVE_TIME), desc(aiNewsItems.id))
    .limit(bounded)
    .all()
    .map(toAiNewsItemView);
}

export function readAiNewsItem(db: AppDatabase, id: string): typeof aiNewsItems.$inferSelect | null {
  return db.select().from(aiNewsItems).where(eq(aiNewsItems.id, id)).get() ?? null;
}

export const AI_NEWS_CLOUD_LIMIT = 800;

/**
 * 词云只读数据源（ADR-106）：窗口内的标题、摘要、分类与生效时间。
 * 不返回 raw_json；超过 7 天窗口的条目由调用方再过滤一次。
 */
export function listAiNewsCloudSource(
  db: AppDatabase,
  sinceIso: string,
  limit = AI_NEWS_CLOUD_LIMIT,
): KeywordCloudSourceDoc[] {
  const bounded = Math.max(1, Math.min(limit, AI_NEWS_CLOUD_LIMIT));
  const rows = db
    .select({
      title: aiNewsItems.title,
      summary: aiNewsItems.summary,
      category: aiNewsItems.category,
      isSelected: aiNewsItems.isSelected,
      publishedAt: aiNewsItems.publishedAt,
      discoveredAt: aiNewsItems.discoveredAt,
      lastSeenAt: aiNewsItems.lastSeenAt,
    })
    .from(aiNewsItems)
    .where(or(gte(EFFECTIVE_TIME, sinceIso), gte(aiNewsItems.lastSeenAt, sinceIso)))
    .orderBy(desc(EFFECTIVE_TIME), desc(aiNewsItems.id))
    .limit(bounded)
    .all();

  const out: KeywordCloudSourceDoc[] = [];
  for (const row of rows) {
    const effectiveAt = row.publishedAt ?? row.discoveredAt ?? row.lastSeenAt;
    if (effectiveAt < sinceIso) continue;
    out.push({
      title: row.title,
      summary: row.summary,
      effectiveAt,
      source: row.isSelected ? "selected" : "hot",
      sourceCategory: row.category,
    });
  }
  return out;
}

/**
 * 某个公开链接是否已经作为 AIHOT 条目存在（ADR-107）。
 *
 * 内容抓取在落库前用它避免把 AI 热点已有的同一条内容再导一次；
 * 只读、不写，不返回条目内容。
 */
export function aiNewsUrlExists(db: AppDatabase, url: string): boolean {
  const row = db
    .select({ id: aiNewsItems.id })
    .from(aiNewsItems)
    .where(eq(aiNewsItems.url, url))
    .limit(1)
    .get();
  return Boolean(row);
}
