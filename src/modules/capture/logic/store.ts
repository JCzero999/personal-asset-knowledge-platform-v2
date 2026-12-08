import { and, desc, eq, sql } from "drizzle-orm";

import {
  CAPTURE_PLATFORM_LABEL,
  CAPTURE_RUN_STATUS_LABEL,
  CAPTURE_SOURCE_LABEL,
  CAPTURE_STATUS_LABEL,
  type CapturePlatform,
  type CaptureRunStatus,
  type CaptureSourceType,
  type CaptureStatus,
  type ContentFetchRunView,
  type ContentFetchSummary,
  type ContentItemView,
} from "@/lib/content-capture";
import { localDateKey } from "@/lib/commerce";
import { aiNewsUrlExists } from "@/modules/ai-news";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  contentFetchRuns,
  contentItems,
  settings,
} from "@/server/db/schema";

import { contentTitleHash } from "./normalize";
import type { NormalizedContentDraft } from "./types";

/**
 * 抓取条目的落库与读取（ADR-107）。
 *
 * 只写 `content_items` / `content_fetch_runs`；调度标记写 `settings`。
 * 去重按规范化链接（owner + url_key 唯一）；标题哈希只记录，不拦截。
 */

export const CAPTURE_LAST_RUN_KEY = "capture:last_run";
export const CAPTURE_LAST_ATTEMPT_KEY = "capture:last_attempt";
export const CAPTURE_LIST_LIMIT = 100;
export const CAPTURE_DEFAULT_LIST_LIMIT = 60;

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string").slice(0, 20);
  } catch {
    return [];
  }
}

function parseRaw(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function toContentItemView(row: typeof contentItems.$inferSelect): ContentItemView {
  const raw = parseRaw(row.rawJson);
  return {
    id: row.id,
    platform: row.platform as CapturePlatform,
    platformLabel: CAPTURE_PLATFORM_LABEL[row.platform as CapturePlatform] ?? row.platform,
    url: row.url,
    title: row.title,
    author: row.author,
    publishedAt: row.publishedAt,
    summary: row.summary,
    category: row.category,
    tags: parseTags(row.tags),
    sourceType: row.sourceType as CaptureSourceType,
    sourceLabel: CAPTURE_SOURCE_LABEL[row.sourceType as CaptureSourceType] ?? row.sourceType,
    status: row.status as CaptureStatus,
    statusLabel: CAPTURE_STATUS_LABEL[row.status as CaptureStatus] ?? row.status,
    via: typeof raw.via === "string" ? raw.via : null,
    failReason: row.failReason,
    fetchedAt: row.fetchedAt,
    occurredAt: row.publishedAt ?? row.fetchedAt,
    draftObjectId: row.draftObjectId,
    generatedPackId: row.generatedPackId,
    demandTopicId: row.demandTopicId,
    convertedAt: row.convertedAt,
  };
}

export function toContentFetchRunView(
  row: typeof contentFetchRuns.$inferSelect,
): ContentFetchRunView {
  return {
    id: row.id,
    platform: row.platform as CapturePlatform,
    platformLabel: CAPTURE_PLATFORM_LABEL[row.platform as CapturePlatform] ?? row.platform,
    mode: row.mode as "keyword" | "url",
    sourceType: row.sourceType as CaptureSourceType,
    keyword: row.keyword,
    url: row.url,
    status: row.status as CaptureRunStatus,
    statusLabel: CAPTURE_RUN_STATUS_LABEL[row.status as CaptureRunStatus] ?? row.status,
    fetched: row.fetched,
    inserted: row.inserted,
    duplicates: row.duplicates,
    failed: row.failed,
    reason: row.reason,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

export interface ListContentItemsOptions {
  platform?: CapturePlatform | null;
  status?: CaptureStatus | null;
  limit?: number;
}

export function listContentItems(
  db: AppDatabase,
  ownerSub: string,
  options: ListContentItemsOptions = {},
): ContentItemView[] {
  const limit = Math.max(1, Math.min(options.limit ?? CAPTURE_DEFAULT_LIST_LIMIT, CAPTURE_LIST_LIMIT));
  const filters = [eq(contentItems.ownerSub, ownerSub)];
  if (options.platform) filters.push(eq(contentItems.platform, options.platform));
  if (options.status) filters.push(eq(contentItems.status, options.status));

  return db
    .select()
    .from(contentItems)
    .where(and(...filters))
    .orderBy(desc(contentItems.fetchedAt), desc(contentItems.id))
    .limit(limit)
    .all()
    .map(toContentItemView);
}

export function contentFetchSummary(db: AppDatabase, ownerSub: string): ContentFetchSummary {
  const statusRows = db
    .select({ status: contentItems.status, n: sql<number>`count(*)` })
    .from(contentItems)
    .where(eq(contentItems.ownerSub, ownerSub))
    .groupBy(contentItems.status)
    .all();

  const summary: ContentFetchSummary = {
    total: 0,
    candidate: 0,
    draft: 0,
    used: 0,
    archived: 0,
    todayFetched: 0,
    lastFetchedAt: null,
  };
  for (const row of statusRows) {
    const count = Number(row.n);
    summary.total += count;
    if (row.status === "candidate") summary.candidate = count;
    if (row.status === "draft") summary.draft = count;
    if (row.status === "used") summary.used = count;
    if (row.status === "archived") summary.archived = count;
  }

  const latest = db
    .select({ fetchedAt: contentItems.fetchedAt })
    .from(contentItems)
    .where(eq(contentItems.ownerSub, ownerSub))
    .orderBy(desc(contentItems.fetchedAt))
    .limit(1)
    .get();
  summary.lastFetchedAt = latest?.fetchedAt ?? null;

  const today = localDateKey(new Date());
  const todayRow = db
    .select({ n: sql<number>`count(*)` })
    .from(contentItems)
    .where(
      and(
        eq(contentItems.ownerSub, ownerSub),
        sql`substr(${contentItems.fetchedAt}, 1, 10) = ${today}`,
      ),
    )
    .get();
  summary.todayFetched = Number(todayRow?.n ?? 0);

  return summary;
}

export interface InsertContentItemsResult {
  inserted: number;
  duplicates: number;
  aiNewsDuplicates: number;
}

export function insertContentItems(
  db: AppDatabase,
  ownerSub: string,
  items: readonly NormalizedContentDraft[],
  sourceType: CaptureSourceType,
  fetchedAt: string,
): InsertContentItemsResult {
  const result: InsertContentItemsResult = {
    inserted: 0,
    duplicates: 0,
    aiNewsDuplicates: 0,
  };

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    for (const item of items) {
      if (aiNewsUrlExists(database, item.url)) {
        result.aiNewsDuplicates += 1;
        continue;
      }

      const insert = database
        .insert(contentItems)
        .values({
          id: ulid(),
          ownerSub,
          platform: item.platform,
          url: item.url,
          urlKey: item.urlKey,
          title: item.title,
          titleHash: contentTitleHash(item.title),
          author: item.author,
          publishedAt: item.publishedAt,
          summary: item.summary,
          bodyText: item.bodyText,
          category: item.category,
          tags: JSON.stringify(item.tags.slice(0, 20)),
          sourceType,
          status: "candidate",
          rawJson: JSON.stringify(item.raw).slice(0, 20_000),
          fetchedAt,
          failReason: null,
          createdAt: fetchedAt,
          updatedAt: fetchedAt,
        })
        .onConflictDoNothing()
        .run();

      if (insert.changes > 0) result.inserted += 1;
      else result.duplicates += 1;
    }
  });

  return result;
}

export interface RecordContentRunInput {
  ownerSub: string;
  platform: CapturePlatform;
  mode: "keyword" | "url";
  sourceType: CaptureSourceType;
  keyword: string | null;
  url: string | null;
  status: CaptureRunStatus;
  fetched: number;
  inserted: number;
  duplicates: number;
  failed: number;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

export function recordContentFetchRun(
  db: AppDatabase,
  input: RecordContentRunInput,
): string {
  const id = ulid();
  db.insert(contentFetchRuns)
    .values({ id, ...input })
    .run();
  return id;
}

export function listContentFetchRuns(
  db: AppDatabase,
  ownerSub: string,
  limit = 20,
): ContentFetchRunView[] {
  return db
    .select()
    .from(contentFetchRuns)
    .where(eq(contentFetchRuns.ownerSub, ownerSub))
    .orderBy(desc(contentFetchRuns.startedAt), desc(contentFetchRuns.id))
    .limit(Math.max(1, Math.min(limit, 50)))
    .all()
    .map(toContentFetchRunView);
}

export function readContentItem(
  db: AppDatabase,
  ownerSub: string,
  id: string,
): (typeof contentItems.$inferSelect) | null {
  return (
    db
      .select()
      .from(contentItems)
      .where(and(eq(contentItems.id, id), eq(contentItems.ownerSub, ownerSub)))
      .get() ?? null
  );
}

export function markContentItemDemandTopic(
  db: AppDatabase,
  ownerSub: string,
  id: string,
  demandTopicId: string,
  nowIso: string,
): void {
  db.update(contentItems)
    .set({ demandTopicId, updatedAt: nowIso })
    .where(and(eq(contentItems.id, id), eq(contentItems.ownerSub, ownerSub)))
    .run();
}

export function markContentItemDraft(
  db: AppDatabase,
  ownerSub: string,
  id: string,
  input: {
    demandTopicId: string;
    generatedPackId: string;
    draftObjectId: string | null;
    nowIso: string;
  },
): void {
  db.update(contentItems)
    .set({
      status: "draft",
      demandTopicId: input.demandTopicId,
      generatedPackId: input.generatedPackId,
      draftObjectId: input.draftObjectId,
      convertedAt: input.nowIso,
      updatedAt: input.nowIso,
    })
    .where(and(eq(contentItems.id, id), eq(contentItems.ownerSub, ownerSub)))
    .run();
}

function readSetting(db: AppDatabase, key: string): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, key))
    .get();
  return row?.value ?? null;
}

export function readCaptureLastRun(db: AppDatabase): string | null {
  return readSetting(db, CAPTURE_LAST_RUN_KEY);
}

export function readCaptureLastAttempt(db: AppDatabase): string | null {
  return readSetting(db, CAPTURE_LAST_ATTEMPT_KEY);
}

export function writeCaptureSetting(
  db: AppDatabase,
  actor: ActorContext,
  key: string,
  value: string,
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
