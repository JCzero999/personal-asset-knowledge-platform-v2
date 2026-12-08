import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import { stripIdentityText } from "@/lib/identity";
import type { VideoPlatformId } from "@/lib/video";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  settings,
  videoJobs,
  videoMetricCollectRuns,
  videoMetrics,
} from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import { shouldRunDaily } from "@/server/services/usage-review-schedule";
import { readMediaSettings } from "@/shared/contracts/media-settings";

/**
 * 视频指标自动采集（ADR-101）。
 *
 * 只读已经人工登记为「已发布」的视频：
 * - 抖音：复用本机桥接的创作中心内容管理列表，按实际发布标题对回；
 * - 小红书：有公开链接时读公开页；没有链接如实跳过；
 * - 视频号 / B站：本期没有只读数据入口，每天记 skipped 并写原因。
 *
 * 规则与图文作品数据采集一致：每天固定窗口一轮，每个平台每轮最多 5 条，
 * 每个视频每天最多尝试 3 次，跳过 30 分钟后可重试；跳过不耗当天额度。
 * 读不到的字段写 NULL，不写 0、不估算完播率。
 */

export const VIDEO_METRICS_LAST_RUN_KEY = "video_metrics:last_run";
export const VIDEO_METRICS_MAX_WORKS = 5;
export const VIDEO_METRICS_MIN_GAP_MS = 2500;
export const VIDEO_METRICS_SKIP_RETRY_MS = 30 * 60 * 1000;
export const VIDEO_METRICS_MAX_ATTEMPTS_PER_DAY = 3;
export const VIDEO_METRICS_COLLECT_HOUR = 5;
export const VIDEO_METRICS_COLLECT_MINUTE = 20;

/** 本期有只读采集入口的平台；视频号与 B站 只记 skipped。 */
export const VIDEO_METRICS_BRIDGE_PLATFORMS = ["douyin", "xiaohongshu"] as const;
export type VideoMetricsBridgePlatform = (typeof VIDEO_METRICS_BRIDGE_PLATFORMS)[number];

export type VideoMetricCollectStatus = "ok" | "skipped" | "failed";
export type VideoMetricSource = "manual" | "auto";

export interface VideoMetricView {
  id: string;
  jobId: string;
  collectedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  /** 0–1；后台不显示时为 null。 */
  completionRate: number | null;
  followersDelta: number | null;
  note: string | null;
  source: VideoMetricSource;
  createdAt: string;
}

export interface VideoMetricCollectRunView {
  id: string;
  jobId: string;
  platform: VideoPlatformId;
  status: VideoMetricCollectStatus;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  completionRate: number | null;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface VideoMetricsCollectWork {
  id: string;
  /** 小红书公开页链接；抖音不需要。 */
  url?: string;
  /** 抖音按实际发布标题对回列表；小红书不用。 */
  title?: string;
}

export interface VideoMetricsCollectRequest {
  platform: VideoMetricsBridgePlatform;
  works: VideoMetricsCollectWork[];
  minGapMs: number;
}

export interface VideoMetricsCollectItem {
  id: string;
  status: VideoMetricCollectStatus;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  collects?: number | null;
  /** 0–1；列表没有完播率时不传或传 null。 */
  completionRate?: number | null;
  publishedAt?: string | null;
  reason?: string | null;
}

export interface VideoMetricsCollectResult {
  ok: boolean;
  skipped?: boolean;
  message?: string;
  results?: VideoMetricsCollectItem[];
}

export interface VideoMetricsBridge {
  collect(request: VideoMetricsCollectRequest): Promise<VideoMetricsCollectResult>;
}

/** 连不上本机桥接：属于环境不可用，记 skipped，不当成桥接代码失败。 */
export class VideoMetricsBridgeUnavailableError extends Error {}

export class HttpVideoMetricsBridge implements VideoMetricsBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 300_000,
  ) {}

  async collect(request: VideoMetricsCollectRequest): Promise<VideoMetricsCollectResult> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/metrics/collect`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new VideoMetricsBridgeUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const payload = (await response.json().catch(() => null)) as
      | (VideoMetricsCollectResult & { error?: string })
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    return payload;
  }
}

export function videoMetricsBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): VideoMetricsBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpVideoMetricsBridge(base, token);
}

export interface VideoMetricWorkOutcome {
  jobId: string;
  platform: VideoPlatformId;
  title: string;
  status: VideoMetricCollectStatus;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  completionRate: number | null;
  publishedAt: string | null;
  reason: string | null;
}

export interface AutoVideoMetricCollectOutcome {
  status: VideoMetricCollectStatus;
  attempted: number;
  collected: number;
  skipped: number;
  failed: number;
  reason: string | null;
  works: VideoMetricWorkOutcome[];
}

function toMetricView(row: typeof videoMetrics.$inferSelect): VideoMetricView {
  return {
    id: row.id,
    jobId: row.jobId,
    collectedAt: row.collectedAt,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    collects: row.collects,
    completionRate: row.completionRate,
    followersDelta: row.followersDelta,
    note: row.note,
    source: row.source as VideoMetricSource,
    createdAt: row.createdAt,
  };
}

function toRunView(row: typeof videoMetricCollectRuns.$inferSelect): VideoMetricCollectRunView {
  return {
    id: row.id,
    jobId: row.jobId,
    platform: row.platform as VideoPlatformId,
    status: row.status as VideoMetricCollectStatus,
    views: row.views,
    likes: row.likes,
    comments: row.comments,
    shares: row.shares,
    collects: row.collects,
    completionRate: row.completionRate,
    reason: row.reason,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/** 给视频工位列表用：一次取回这批视频各自最新的一条快照。 */
export function latestVideoMetricsForJobs(
  db: AppDatabase,
  ownerSub: string,
  jobIds: string[],
): Map<string, VideoMetricView> {
  if (jobIds.length === 0) return new Map();
  const rows = db
    .select()
    .from(videoMetrics)
    .where(and(eq(videoMetrics.ownerSub, ownerSub), inArray(videoMetrics.jobId, jobIds)))
    .orderBy(desc(videoMetrics.collectedAt), desc(videoMetrics.createdAt))
    .all();
  const latest = new Map<string, VideoMetricView>();
  for (const row of rows) {
    if (!latest.has(row.jobId)) latest.set(row.jobId, toMetricView(row));
  }
  return latest;
}

/** 给视频工位用：一次取回这批视频各自最近一次采集尝试。 */
export function latestVideoCollectRunsForJobs(
  db: AppDatabase,
  ownerSub: string,
  jobIds: string[],
): Map<string, VideoMetricCollectRunView> {
  if (jobIds.length === 0) return new Map();
  const rows = db
    .select()
    .from(videoMetricCollectRuns)
    .where(
      and(
        eq(videoMetricCollectRuns.ownerSub, ownerSub),
        inArray(videoMetricCollectRuns.jobId, jobIds),
      ),
    )
    .orderBy(desc(videoMetricCollectRuns.startedAt), desc(videoMetricCollectRuns.id))
    .all();
  const latest = new Map<string, VideoMetricCollectRunView>();
  for (const row of rows) {
    if (!latest.has(row.jobId)) latest.set(row.jobId, toRunView(row));
  }
  return latest;
}

export function listVideoMetrics(
  db: AppDatabase,
  ownerSub: string,
  jobId: string,
  limit = 30,
): VideoMetricView[] {
  return db
    .select()
    .from(videoMetrics)
    .where(and(eq(videoMetrics.ownerSub, ownerSub), eq(videoMetrics.jobId, jobId)))
    .orderBy(desc(videoMetrics.collectedAt))
    .limit(Math.max(1, Math.min(limit, 100)))
    .all()
    .map(toMetricView);
}

function safeReason(message: unknown): string | null {
  if (typeof message !== "string" || !message.trim()) return null;
  const scrubbed = stripIdentityText(message.replace(/Bearer\s+\S+/gi, "Bearer ***"));
  return (scrubbed || "桥接没有返回可读原因").slice(0, 300);
}

function readCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

/** 桥接传 0–1；越界或非数字都当读不到。 */
function readCompletionRate(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? Math.round(value * 10_000) / 10_000
    : null;
}

interface CandidateWork {
  jobId: string;
  platform: VideoPlatformId;
  title: string;
  url: string;
  publishedAt: string | null;
  lastCollectedAt: string | null;
}

/**
 * 候选：已登记发布且有可用于匹配的标题 / 链接的视频。
 * 排除今天已有快照、今天已经成功 / 失败试过、跳过不足 30 分钟或今天已试满
 * 3 次的视频，再按「最久没读」排序。
 */
function eligibleWorks(
  db: AppDatabase,
  ownerSub: string,
  platform: VideoPlatformId,
  today: string,
  now: Date,
  limit = VIDEO_METRICS_MAX_WORKS,
): CandidateWork[] {
  const jobs = db
    .select({
      jobId: videoJobs.id,
      title: videoJobs.title,
      publishedTitle: videoJobs.publishedTitle,
      url: videoJobs.externalUrl,
      publishedAt: videoJobs.publishedAt,
    })
    .from(videoJobs)
    .where(
      and(
        eq(videoJobs.ownerSub, ownerSub),
        eq(videoJobs.platform, platform),
        isNotNull(videoJobs.publishedAt),
      ),
    )
    .orderBy(desc(videoJobs.publishedAt))
    .limit(100)
    .all()
    .map((row) => ({
      jobId: row.jobId,
      platform,
      title: (row.publishedTitle ?? row.title ?? "").trim(),
      url: (row.url ?? "").trim(),
      publishedAt: row.publishedAt,
    }))
    .filter((row) =>
      platform === "douyin" ? row.title.length > 0 : true,
    );

  if (jobs.length === 0) return [];
  const jobIds = jobs.map((job) => job.jobId);

  const withMetricToday = new Set(
    db
      .select({ jobId: videoMetrics.jobId })
      .from(videoMetrics)
      .where(
        and(
          inArray(videoMetrics.jobId, jobIds),
          eq(videoMetrics.collectedAt, today),
        ),
      )
      .all()
      .map((row) => row.jobId),
  );

  const { start, end } = localDayRange(today);
  const attemptedToday = new Set<string>();
  const attemptsToday = new Map<string, number>();
  const latestRun = new Map<string, { startedAt: string; status: string }>();

  for (const row of db
    .select({
      jobId: videoMetricCollectRuns.jobId,
      startedAt: videoMetricCollectRuns.startedAt,
      status: videoMetricCollectRuns.status,
    })
    .from(videoMetricCollectRuns)
    .where(
      and(
        eq(videoMetricCollectRuns.ownerSub, ownerSub),
        inArray(videoMetricCollectRuns.jobId, jobIds),
      ),
    )
    .orderBy(desc(videoMetricCollectRuns.startedAt))
    .all()) {
    if (!latestRun.has(row.jobId)) {
      latestRun.set(row.jobId, { startedAt: row.startedAt, status: row.status });
    }
    if (row.startedAt >= start && row.startedAt < end) {
      attemptsToday.set(row.jobId, (attemptsToday.get(row.jobId) ?? 0) + 1);
      if (row.status !== "skipped") attemptedToday.add(row.jobId);
    }
  }

  return jobs
    .filter((job) => !withMetricToday.has(job.jobId))
    .filter((job) => !attemptedToday.has(job.jobId))
    .filter(
      (job) =>
        (attemptsToday.get(job.jobId) ?? 0) < VIDEO_METRICS_MAX_ATTEMPTS_PER_DAY,
    )
    .filter((job) => {
      const latest = latestRun.get(job.jobId);
      if (!latest || latest.status !== "skipped") return true;
      const time = new Date(latest.startedAt).getTime();
      if (Number.isNaN(time)) return true;
      return now.getTime() - time >= VIDEO_METRICS_SKIP_RETRY_MS;
    })
    .map((job) => ({
      ...job,
      lastCollectedAt: latestRun.get(job.jobId)?.startedAt ?? null,
    }))
    .sort((a, b) => {
      const left = a.lastCollectedAt ?? "";
      const right = b.lastCollectedAt ?? "";
      if (left !== right) return left < right ? -1 : 1;
      return (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "");
    })
    .slice(0, limit);
}

interface WriteVideoMetricInput {
  jobId: string;
  collectedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  completionRate: number | null;
  note: string | null;
  source: VideoMetricSource;
}

/** 同一天同一视频只留一行；自动采集只在没有人工快照时覆盖（ADR-101）。 */
function writeVideoMetric(
  db: AppDatabase,
  actor: ActorContext,
  input: WriteVideoMetricInput,
  now: Date,
): void {
  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(videoMetrics)
      .values({
        id: ulid(),
        ownerSub: actor.sub,
        jobId: input.jobId,
        collectedAt: input.collectedAt,
        views: input.views,
        likes: input.likes,
        comments: input.comments,
        shares: input.shares,
        collects: input.collects,
        completionRate: input.completionRate,
        followersDelta: null,
        note: input.note,
        source: input.source,
        createdAt: nowIso,
      })
      .onConflictDoUpdate({
        target: [videoMetrics.jobId, videoMetrics.collectedAt],
        set: {
          views: input.views,
          likes: input.likes,
          comments: input.comments,
          shares: input.shares,
          collects: input.collects,
          completionRate: input.completionRate,
          note: input.note,
          source: input.source,
        },
        where: sql`${videoMetrics.source} <> 'manual'`,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "video.metric.auto_collect",
      targetType: "video_job",
      targetId: input.jobId,
      detail: {
        collectedAt: input.collectedAt,
        source: input.source,
        views: input.views,
        likes: input.likes,
        comments: input.comments,
        shares: input.shares,
        collects: input.collects,
        completionRate: input.completionRate,
      },
      createdAt: nowIso,
    });
  });
}

interface RecordRunInput {
  jobId: string;
  platform: VideoPlatformId;
  status: VideoMetricCollectStatus;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  completionRate: number | null;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

function recordRun(
  db: AppDatabase,
  actor: ActorContext,
  input: RecordRunInput,
): void {
  db.insert(videoMetricCollectRuns)
    .values({
      id: ulid(),
      ownerSub: actor.sub,
      jobId: input.jobId,
      platform: input.platform,
      status: input.status,
      views: input.views,
      likes: input.likes,
      comments: input.comments,
      shares: input.shares,
      collects: input.collects,
      completionRate: input.completionRate,
      reason: input.reason,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();
}

function emptyOutcome(
  status: VideoMetricCollectStatus,
  reason: string,
): AutoVideoMetricCollectOutcome {
  return {
    status,
    attempted: 0,
    collected: 0,
    skipped: 0,
    failed: 0,
    reason,
    works: [],
  };
}

const VIDEO_METRIC_LABELS = ["播放", "点赞", "评论", "分享", "收藏"] as const;

function hasAnyMetric(input: {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  completionRate: number | null;
}): boolean {
  return (
    input.views !== null ||
    input.likes !== null ||
    input.comments !== null ||
    input.shares !== null ||
    input.collects !== null ||
    input.completionRate !== null
  );
}

function metricNote(
  platform: VideoPlatformId,
  values: {
    views: number | null;
    likes: number | null;
    comments: number | null;
    shares: number | null;
    collects: number | null;
    completionRate: number | null;
  },
): string | null {
  const base =
    platform === "douyin" ? "抖音创作中心，自动采集" : "小红书公开页，自动采集";
  const missing: string[] = VIDEO_METRIC_LABELS.filter((_label, index) => {
    const value = [
      values.views,
      values.likes,
      values.comments,
      values.shares,
      values.collects,
    ][index];
    return value === null;
  });
  if (values.completionRate === null) missing.push("完播率");
  if (missing.length === 0) return base;
  return `${base}；未显示：${missing.join("、")}`.slice(0, 200);
}

interface PlatformBatch {
  platform: VideoPlatformId;
  works: CandidateWork[];
}

interface BatchOutcome {
  outcomes: VideoMetricWorkOutcome[];
  collected: number;
  skipped: number;
  failed: number;
}

function skippedBatch(
  db: AppDatabase,
  actor: ActorContext,
  batch: PlatformBatch,
  reason: string,
  nowIso: string,
): BatchOutcome {
  for (const work of batch.works) {
    recordRun(db, actor, {
      jobId: work.jobId,
      platform: batch.platform,
      status: "skipped",
      views: null,
      likes: null,
      comments: null,
      shares: null,
      collects: null,
      completionRate: null,
      reason,
      startedAt: nowIso,
      finishedAt: nowIso,
    });
  }
  return {
    outcomes: batch.works.map((work) => ({
      jobId: work.jobId,
      platform: batch.platform,
      title: work.title,
      status: "skipped" as const,
      views: null,
      likes: null,
      comments: null,
      shares: null,
      collects: null,
      completionRate: null,
      publishedAt: work.publishedAt,
      reason,
    })),
    collected: 0,
    skipped: batch.works.length,
    failed: 0,
  };
}

function isBridgePlatform(
  platform: VideoPlatformId,
): platform is VideoMetricsBridgePlatform {
  return (VIDEO_METRICS_BRIDGE_PLATFORMS as readonly string[]).includes(platform);
}

function bridgeWork(
  work: CandidateWork,
  platform: VideoMetricsBridgePlatform,
): VideoMetricsCollectWork {
  return platform === "douyin"
    ? { id: work.jobId, title: work.title }
    : { id: work.jobId, url: work.url };
}

function applyBridgeResult(
  db: AppDatabase,
  actor: ActorContext,
  batch: PlatformBatch,
  result: VideoMetricsCollectResult,
  input: { today: string; nowIso: string; now: Date },
): BatchOutcome {
  const platform = batch.platform as VideoMetricsBridgePlatform;
  const items = Array.isArray(result.results) ? result.results : [];
  const byId = new Map<string, VideoMetricsCollectItem>();
  for (const item of items) {
    if (item && typeof item.id === "string") byId.set(item.id, item);
  }

  const topLevelSkipped = Boolean(result.skipped);
  const topReason =
    safeReason(result.message) ??
    (topLevelSkipped
      ? "桥接或登录态不可用"
      : result.ok
        ? "桥接没有返回这个视频的结果"
        : "桥接返回失败");

  const outcomes: VideoMetricWorkOutcome[] = [];
  let collected = 0;
  let skipped = 0;
  let failed = 0;

  batch.works.forEach((work, index) => {
    const item = byId.get(work.jobId) ?? items[index];
    let status: VideoMetricCollectStatus;
    let reason: string | null = null;
    let views: number | null = null;
    let likes: number | null = null;
    let comments: number | null = null;
    let shares: number | null = null;
    let collects: number | null = null;
    let completionRate: number | null = null;
    let publishedAt: string | null = null;

    if (topLevelSkipped) {
      status = "skipped";
      reason = topReason;
    } else if (!result.ok) {
      status = "failed";
      reason = topReason;
    } else if (!item) {
      status = "failed";
      reason = "桥接没有返回这个视频的结果";
    } else if (item.status === "skipped") {
      status = "skipped";
      reason = safeReason(item.reason) ?? "桥接或登录态不可用";
    } else if (item.status !== "ok") {
      status = "failed";
      reason = safeReason(item.reason) ?? "页面没有读到数据（可能改版）";
    } else {
      views = readCount(item.views);
      likes = readCount(item.likes);
      comments = readCount(item.comments);
      shares = readCount(item.shares);
      collects = readCount(item.collects);
      completionRate = readCompletionRate(item.completionRate);
      publishedAt = typeof item.publishedAt === "string" ? item.publishedAt : null;

      const metrics = { views, likes, comments, shares, collects, completionRate };
      if (!hasAnyMetric(metrics)) {
        status = "failed";
        reason = "清单没有读到播放 / 点赞 / 评论 / 分享 / 收藏 / 完播率（可能改版）";
      } else {
        try {
          writeVideoMetric(
            db,
            actor,
            {
              jobId: work.jobId,
              collectedAt: input.today,
              views,
              likes,
              comments,
              shares,
              collects,
              completionRate,
              note: metricNote(platform, metrics),
              source: "auto",
            },
            input.now,
          );
          status = "ok";
        } catch (error) {
          status = "failed";
          reason = safeReason(error instanceof Error ? error.message : String(error));
        }
      }
    }

    recordRun(db, actor, {
      jobId: work.jobId,
      platform: batch.platform,
      status,
      views,
      likes,
      comments,
      shares,
      collects,
      completionRate,
      reason,
      startedAt: input.nowIso,
      finishedAt: input.nowIso,
    });

    if (status === "ok") collected += 1;
    else if (status === "skipped") skipped += 1;
    else failed += 1;

    outcomes.push({
      jobId: work.jobId,
      platform: batch.platform,
      title: work.title,
      status,
      views,
      likes,
      comments,
      shares,
      collects,
      completionRate,
      publishedAt,
      reason,
    });
  });

  return { outcomes, collected, skipped, failed };
}

export interface CollectAutoVideoMetricsOptions {
  bridge?: VideoMetricsBridge | null;
  now?: Date;
  /** 只跑指定平台；真实校验与测试可定向跑一个平台。 */
  platforms?: readonly VideoPlatformId[];
}

const DEFAULT_VIDEO_PLATFORMS: readonly VideoPlatformId[] = [
  "douyin",
  "xiaohongshu",
  "wechat_channels",
  "bilibili",
];

export async function collectAutoVideoMetrics(
  db: AppDatabase,
  actor: ActorContext,
  options: CollectAutoVideoMetricsOptions = {},
): Promise<AutoVideoMetricCollectOutcome> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = localDateKey(now);
  const settingsView = readMediaSettings(db, actor.sub);

  if (!settingsView.metricsAutoEnabled) {
    return emptyOutcome("skipped", "作品数据自动采集没有开启；需要先在运营规则里打开");
  }

  const platforms = options.platforms?.length
    ? options.platforms
    : DEFAULT_VIDEO_PLATFORMS;
  const batches: PlatformBatch[] = platforms
    .map((platform) => ({
      platform,
      works: eligibleWorks(db, actor.sub, platform, today, now),
    }))
    .filter((batch) => batch.works.length > 0);

  const attempted = batches.reduce((total, batch) => total + batch.works.length, 0);
  if (attempted === 0) {
    return emptyOutcome(
      "skipped",
      "没有需要采集的视频（已登记的都已读过今天的数据，或还没有登记发布的视频）",
    );
  }

  const bridge = options.bridge === undefined ? videoMetricsBridgeFromEnv() : options.bridge;

  const outcomes: VideoMetricWorkOutcome[] = [];
  let collected = 0;
  let skipped = 0;
  let failed = 0;

  for (const batch of batches) {
    const platform = batch.platform;
    if (!isBridgePlatform(platform)) {
      const partial = skippedBatch(
        db,
        actor,
        batch,
        platform === "wechat_channels"
          ? "视频号没有接入只读数据采集；需要先登录视频号助手，本期不自动扫码"
          : "B站没有接入只读数据采集；本期只登记发布，不采视频数据",
        nowIso,
      );
      outcomes.push(...partial.outcomes);
      skipped += partial.skipped;
      continue;
    }

    if (!bridge) {
      const partial = skippedBatch(
        db,
        actor,
        batch,
        "没有配置本机桥接，先启动 npm run media:bridge",
        nowIso,
      );
      outcomes.push(...partial.outcomes);
      skipped += partial.skipped;
      continue;
    }

    const usable = batch.works.filter((work) =>
      platform === "xiaohongshu" ? work.url.length > 0 : work.title.length > 0,
    );
    const usableIds = new Set(usable.map((work) => work.jobId));
    const unusable = batch.works.filter((work) => !usableIds.has(work.jobId));
    if (unusable.length > 0) {
      const partial = skippedBatch(
        db,
        actor,
        { platform, works: unusable },
        platform === "xiaohongshu"
          ? "还没有公开链接，无法读取小红书视频数据；先登记公开链接"
          : "没有可匹配的标题，无法读取抖音视频数据",
        nowIso,
      );
      outcomes.push(...partial.outcomes);
      skipped += partial.skipped;
    }
    if (usable.length === 0) continue;

    let result: VideoMetricsCollectResult;
    try {
      result = await bridge.collect({
        platform,
        works: usable.map((work) => bridgeWork(work, platform)),
        minGapMs: VIDEO_METRICS_MIN_GAP_MS,
      });
    } catch (error) {
      const unavailable = error instanceof VideoMetricsBridgeUnavailableError;
      const reason = unavailable
        ? "连不上本机桥接，先启动 npm run media:bridge"
        : safeReason(error instanceof Error ? error.message : String(error)) ??
          "桥接返回失败";
      const partial = skippedBatch(
        db,
        actor,
        { platform, works: usable },
        reason,
        nowIso,
      );
      outcomes.push(...partial.outcomes);
      skipped += partial.skipped;
      continue;
    }

    const partial = applyBridgeResult(
      db,
      actor,
      { platform, works: usable },
      result,
      { today, nowIso, now },
    );
    outcomes.push(...partial.outcomes);
    collected += partial.collected;
    skipped += partial.skipped;
    failed += partial.failed;
  }

  writeAudit(db, {
    actor,
    action: "video.metric.auto_collect",
    targetType: "video_metric_collect",
    targetId: today,
    detail: {
      attempted,
      collected,
      skipped,
      failed,
      platforms: batches.map((batch) => ({
        platform: batch.platform,
        attempted: batch.works.length,
      })),
    },
    createdAt: nowIso,
  });

  const status: VideoMetricCollectStatus =
    collected > 0 ? "ok" : failed > 0 ? "failed" : "skipped";

  return {
    status,
    attempted,
    collected,
    skipped,
    failed,
    reason: outcomes.find((item) => item.reason)?.reason ?? null,
    works: outcomes,
  };
}

/* ---------------- 每日固定窗口（沿用图文采集的 05:20） ---------------- */

export function parseVideoMetricsCollectHour(raw: string | null | undefined): number {
  const text = (raw ?? "").trim();
  if (!text) return VIDEO_METRICS_COLLECT_HOUR;
  const hour = Number(text);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return VIDEO_METRICS_COLLECT_HOUR;
  }
  return hour;
}

export function shouldCollectVideoMetrics(
  lastRun: string | null | undefined,
  now: Date,
  hour: number = VIDEO_METRICS_COLLECT_HOUR,
): boolean {
  return shouldRunDaily(lastRun, now, hour, VIDEO_METRICS_COLLECT_MINUTE);
}

export function readVideoMetricsLastRun(db: AppDatabase): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, VIDEO_METRICS_LAST_RUN_KEY))
    .get();
  return row?.value ?? null;
}

function claimVideoMetricsRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string },
): boolean {
  const values = {
    key: VIDEO_METRICS_LAST_RUN_KEY,
    valueEncrypted: input.today,
    updatedAt: input.nowIso,
    updatedBy: input.actorSub,
  };
  const result = db
    .insert(settings)
    .values(values)
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: values.valueEncrypted,
        updatedAt: values.updatedAt,
        updatedBy: values.updatedBy,
      },
      where: sql`${settings.valueEncrypted} <> ${input.today}`,
    })
    .run();
  return result.changes > 0;
}

function releaseVideoMetricsRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string; previous: string | null },
): void {
  const guard = and(
    eq(settings.key, VIDEO_METRICS_LAST_RUN_KEY),
    eq(settings.valueEncrypted, input.today),
  );
  if (input.previous !== null) {
    db.update(settings)
      .set({
        valueEncrypted: input.previous,
        updatedAt: input.nowIso,
        updatedBy: input.actorSub,
      })
      .where(guard)
      .run();
    return;
  }
  db.delete(settings).where(guard).run();
}

export interface AutoVideoMetricTickOptions {
  now?: Date;
  hour?: number;
  bridge?: VideoMetricsBridge | null;
}

/**
 * 到点才跑：默认本地 05:20 后、每天最多一次成功 / 失败轮次。没到点或今天
 * 已经跑过返回 null；整轮 skipped 会释放当天额度，下一轮还能再试。
 */
export async function runAutoVideoMetricCollectTick(
  db: AppDatabase,
  actor: ActorContext,
  options: AutoVideoMetricTickOptions = {},
): Promise<AutoVideoMetricCollectOutcome | null> {
  const now = options.now ?? new Date();
  const hour =
    options.hour ?? parseVideoMetricsCollectHour(process.env.METRICS_COLLECT_HOUR);
  const lastRun = readVideoMetricsLastRun(db);

  if (!shouldCollectVideoMetrics(lastRun, now, hour)) return null;

  const settingsView = readMediaSettings(db, actor.sub);
  if (!settingsView.metricsAutoEnabled) {
    return emptyOutcome("skipped", "作品数据自动采集没有开启；需要先在运营规则里打开");
  }

  const claim = {
    today: localDateKey(now),
    nowIso: now.toISOString(),
    actorSub: actor.sub,
  };
  if (!claimVideoMetricsRun(db, claim)) return null;

  try {
    const outcome = await collectAutoVideoMetrics(db, actor, {
      bridge: options.bridge,
      now,
    });
    if (outcome.status === "skipped") {
      releaseVideoMetricsRun(db, { ...claim, previous: lastRun });
    }
    return outcome;
  } catch (error) {
    releaseVideoMetricsRun(db, { ...claim, previous: lastRun });
    throw error;
  }
}
