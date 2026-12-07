import { and, desc, eq, gte, lt, lte, sql } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import { localDayRange } from "@/lib/commerce";
import type { MediaPlatformId } from "@/lib/media";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  mediaCopies,
  mediaEpisodes,
  mediaLeads,
  mediaMetrics,
} from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { getCopyOwned } from "./copy-service";
import {
  isRecord,
  readDateKey,
  readNonNegativeInt,
  readOptionalText,
} from "./fields";

/**
 * 每期每平台的数据快照。
 *
 * 数据来源只有两个：本机桥接导入，或人工登记。平台自己不抓页面。
 * 同一天同一平台再写一次就覆盖当天值，不累加。
 */

export interface MetricView {
  id: string;
  copyId: string;
  episodeId: string;
  platform: MediaPlatformId;
  collectedAt: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  followersDelta: number;
  note: string | null;
}

function toView(row: typeof mediaMetrics.$inferSelect, platform: string): MetricView {
  return {
    id: row.id,
    copyId: row.copyId,
    episodeId: "",
    platform: platform as MediaPlatformId,
    collectedAt: row.collectedAt,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    followersDelta: row.followersDelta,
    note: row.note,
  };
}

export function recordMetric(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): MetricView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  if (typeof body.copyId !== "string" || !body.copyId.trim()) {
    throw new ValidationError("请选择一条平台文案", { field: "copyId" });
  }
  const copy = getCopyOwned(db, actor.sub, body.copyId.trim());
  const collectedAt = readDateKey(body.collectedAt, "collectedAt");
  const views = readNonNegativeInt(body.views, "views");
  const likes = readNonNegativeInt(body.likes, "likes");
  const comments = readNonNegativeInt(body.comments, "comments");
  const shares = readNonNegativeInt(body.shares, "shares");
  const followersDelta = readNonNegativeInt(body.followersDelta, "followersDelta");
  const note = readOptionalText(body.note, "note", 200);
  const nowIso = now.toISOString();

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(mediaMetrics)
      .values({
        id: ulid(),
        copyId: copy.id,
        collectedAt,
        views,
        likes,
        comments,
        shares,
        followersDelta,
        note,
        createdAt: nowIso,
      })
      .onConflictDoUpdate({
        target: [mediaMetrics.copyId, mediaMetrics.collectedAt],
        set: { views, likes, comments, shares, followersDelta, note },
      })
      .run();

    writeAudit(database, {
      actor,
      action: "media.metric.record",
      targetType: "media_copy",
      targetId: copy.id,
      detail: { collectedAt, views, likes, comments, shares, followersDelta },
      createdAt: nowIso,
    });
  });

  const row = db
    .select()
    .from(mediaMetrics)
    .where(and(eq(mediaMetrics.copyId, copy.id), eq(mediaMetrics.collectedAt, collectedAt)))
    .get();
  if (!row) throw new ValidationError("数据没有写进去");
  return toView(row, copy.platform);
}

export function listMetricsForEpisode(
  db: AppDatabase,
  ownerSub: string,
  episodeId: string,
): MetricView[] {
  const rows = db
    .select({ metric: mediaMetrics, platform: mediaCopies.platform })
    .from(mediaMetrics)
    .innerJoin(mediaCopies, eq(mediaCopies.id, mediaMetrics.copyId))
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(eq(mediaEpisodes.ownerSub, ownerSub), eq(mediaEpisodes.id, episodeId)),
    )
    .orderBy(desc(mediaMetrics.collectedAt))
    .all();
  return rows.map((row) => ({ ...toView(row.metric, row.platform), episodeId }));
}

export function listRecentMetrics(
  db: AppDatabase,
  ownerSub: string,
  limit = 100,
): MetricView[] {
  const rows = db
    .select({ metric: mediaMetrics, platform: mediaCopies.platform })
    .from(mediaMetrics)
    .innerJoin(mediaCopies, eq(mediaCopies.id, mediaMetrics.copyId))
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(eq(mediaEpisodes.ownerSub, ownerSub))
    .orderBy(desc(mediaMetrics.collectedAt), desc(mediaMetrics.id))
    .limit(Math.max(1, Math.min(limit, 200)))
    .all();
  return rows.map((row) => toView(row.metric, row.platform));
}

export interface MetricWindowRow {
  id: string;
  copyId: string;
  episodeId: string;
  platform: MediaPlatformId;
  collectedAt: string;
  copyTitle: string;
  episodeTitle: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  followersDelta: number;
  note: string | null;
}

/** 日期键加减天数；只用 UTC 解析，避免本地时区把日期挪一天。 */
export function shiftDateKey(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * 近 N 天（含今天）的数据快照，按日期倒序。
 *
 * 只读，供 `/admin/media` 的「近 7 天」表用；不做页面抓取。
 */
export function listMetricsWindow(
  db: AppDatabase,
  ownerSub: string,
  options: { today: string; days?: number },
): MetricWindowRow[] {
  const days = Math.max(1, Math.min(options.days ?? 7, 31));
  const since = shiftDateKey(options.today, -(days - 1));
  const rows = db
    .select({
      metric: mediaMetrics,
      platform: mediaCopies.platform,
      copyTitle: mediaCopies.title,
      episodeId: mediaEpisodes.id,
      episodeTitle: mediaEpisodes.title,
    })
    .from(mediaMetrics)
    .innerJoin(mediaCopies, eq(mediaCopies.id, mediaMetrics.copyId))
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        gte(mediaMetrics.collectedAt, since),
        lte(mediaMetrics.collectedAt, options.today),
      ),
    )
    .orderBy(desc(mediaMetrics.collectedAt), desc(mediaMetrics.id))
    .all();

  return rows.map((row) => ({
    id: row.metric.id,
    copyId: row.metric.copyId,
    episodeId: row.episodeId,
    platform: row.platform as MediaPlatformId,
    collectedAt: row.metric.collectedAt,
    copyTitle: row.copyTitle,
    episodeTitle: row.episodeTitle,
    views: row.metric.views,
    likes: row.metric.likes,
    comments: row.metric.comments,
    shares: row.metric.shares,
    followersDelta: row.metric.followersDelta,
    note: row.metric.note,
  }));
}

export interface PublishedWorkStatus {
  copyId: string;
  title: string;
  platform: MediaPlatformId;
  episodeTitle: string;
  externalUrl: string | null;
  publishedAt: string | null;
  recordedToday: boolean;
}

/** 每日提醒：已发布作品里，今天还没登记数据的有几条。 */
export interface MetricReminder {
  date: string;
  publishedCount: number;
  recordedTodayCount: number;
  pendingCount: number;
  works: PublishedWorkStatus[];
}

/**
 * 每日手动登记的待办清单。
 *
 * 只算 `published` 的平台文案；同一天已登记的作品不再提醒。
 * 平台不抓页面，这份清单只来自库里已有的事实。
 */
export function metricReminder(
  db: AppDatabase,
  ownerSub: string,
  today: string,
): MetricReminder {
  const rows = db
    .select({
      copyId: mediaCopies.id,
      title: mediaCopies.title,
      platform: mediaCopies.platform,
      externalUrl: mediaCopies.externalUrl,
      publishedAt: mediaCopies.publishedAt,
      episodeTitle: mediaEpisodes.title,
      metricId: mediaMetrics.id,
    })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .leftJoin(
      mediaMetrics,
      and(
        eq(mediaMetrics.copyId, mediaCopies.id),
        eq(mediaMetrics.collectedAt, today),
      ),
    )
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaCopies.status, "published"),
      ),
    )
    .orderBy(desc(mediaCopies.publishedAt), desc(mediaCopies.id))
    .all();

  const works: PublishedWorkStatus[] = rows.map((row) => ({
    copyId: row.copyId,
    title: row.title,
    platform: row.platform as MediaPlatformId,
    episodeTitle: row.episodeTitle,
    externalUrl: row.externalUrl,
    publishedAt: row.publishedAt,
    recordedToday: Boolean(row.metricId),
  }));
  const recordedTodayCount = works.filter((work) => work.recordedToday).length;

  return {
    date: today,
    publishedCount: works.length,
    recordedTodayCount,
    pendingCount: works.length - recordedTodayCount,
    works,
  };
}

export interface TodayOperations {
  date: string;
  publishedToday: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  followersDelta: number;
  pendingLeads: number;
}

/** 工作台与运营页共用的「今天」汇总。 */
export function todayOperations(
  db: AppDatabase,
  ownerSub: string,
  today: string,
): TodayOperations {
  const metric = db
    .select({
      views: sql<number>`coalesce(sum(${mediaMetrics.views}), 0)`,
      likes: sql<number>`coalesce(sum(${mediaMetrics.likes}), 0)`,
      comments: sql<number>`coalesce(sum(${mediaMetrics.comments}), 0)`,
      shares: sql<number>`coalesce(sum(${mediaMetrics.shares}), 0)`,
      followersDelta: sql<number>`coalesce(sum(${mediaMetrics.followersDelta}), 0)`,
    })
    .from(mediaMetrics)
    .innerJoin(mediaCopies, eq(mediaCopies.id, mediaMetrics.copyId))
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        gte(mediaMetrics.collectedAt, today),
        lte(mediaMetrics.collectedAt, today),
      ),
    )
    .get();

  const { start: dayStart, end: dayEnd } = localDayRange(today);
  const published = db
    .select({ n: sql<number>`count(*)` })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaCopies.status, "published"),
        gte(mediaCopies.publishedAt, dayStart),
        lt(mediaCopies.publishedAt, dayEnd),
      ),
    )
    .get();

  const leads = db
    .select({ n: sql<number>`count(*)` })
    .from(mediaLeads)
    .where(and(eq(mediaLeads.ownerSub, ownerSub), eq(mediaLeads.status, "pending")))
    .get();

  return {
    date: today,
    publishedToday: Number(published?.n ?? 0),
    views: Number(metric?.views ?? 0),
    likes: Number(metric?.likes ?? 0),
    comments: Number(metric?.comments ?? 0),
    shares: Number(metric?.shares ?? 0),
    followersDelta: Number(metric?.followersDelta ?? 0),
    pendingLeads: Number(leads?.n ?? 0),
  };
}
