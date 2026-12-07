import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import { stripIdentityText } from "@/lib/identity";
import type { MediaPlatformId } from "@/lib/media";
import {
  reviewTriggerLabel,
  shouldRunDaily,
} from "@/server/services/usage-review-schedule";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  mediaCopies,
  mediaEpisodes,
  mediaMetricCollectRuns,
  mediaMetrics,
  settings,
} from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { recordAutoMetric } from "./metrics-service";
import { readMediaSettings } from "./settings-service";

/**
 * 作品数据自动采集（ADR-084 / ADR-085）。
 *
 * 只读自己已发布的小红书作品公开页：点赞、收藏、评论数；浏览能读就读，
 * 读不到由桥接返回 null，不猜数字。每次最多 5 个作品；当天成功 / 失败过的
 * 作品不再自动重读，跳过（skipped）不算「今天已尝试」——同一作品跳过 30 分钟后
 * 可以重试，每天最多尝试 3 次。同一天已有人工登记时不覆盖人工值。开关关闭、
 * 桥接 / 登录不可用、页面改版都记 skipped / failed，不写假数据、不抛 500。
 */

export const METRICS_AUTO_MAX_WORKS = 5;
export const METRICS_AUTO_MIN_GAP_MS = 2500;
export const DEFAULT_METRICS_COLLECT_HOUR = 5;
export const METRICS_COLLECT_MINUTE = 20;
export const METRICS_LAST_RUN_KEY = "metrics:last_run";
/** 跳过后的最小重试间隔；少于这个时间不再为同一作品开浏览器。 */
export const METRICS_SKIP_RETRY_MS = 30 * 60 * 1000;
/** 每个作品每天最多尝试次数（含跳过的尝试），防止反复开页面。 */
export const METRICS_AUTO_MAX_ATTEMPTS_PER_DAY = 3;

export type MetricCollectStatus = "ok" | "skipped" | "failed";

export interface MetricsCollectWork {
  id: string;
  url: string;
}

export interface MetricsCollectRequest {
  platform: "xiaohongshu";
  works: MetricsCollectWork[];
  minGapMs: number;
}

export interface MetricsCollectItem {
  id: string;
  status: MetricCollectStatus;
  /** null 表示公开页没有显示浏览数；不要用 0 冒充。 */
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  collects?: number | null;
  shares?: number | null;
  reason?: string | null;
}

export interface MetricsCollectResult {
  ok: boolean;
  /** true 表示环境不可用（没登录 / 空间被占用），不是代码失败。 */
  skipped?: boolean;
  message?: string;
  results?: MetricsCollectItem[];
}

export interface MediaMetricsBridge {
  collect(request: MetricsCollectRequest): Promise<MetricsCollectResult>;
}

/** 连不上本机桥接：属于环境不可用，记 skipped，不当成桥接代码失败。 */
export class MetricsBridgeUnavailableError extends Error {}

export class HttpMediaMetricsBridge implements MediaMetricsBridge {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 300_000,
  ) {}

  async collect(request: MetricsCollectRequest): Promise<MetricsCollectResult> {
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
      throw new MetricsBridgeUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const payload = (await response.json().catch(() => null)) as
      | (MetricsCollectResult & { error?: string })
      | null;
    if (!payload) {
      throw new Error(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    return payload;
  }
}

export function metricsBridgeFromEnv(
  env: Record<string, string | undefined> = process.env,
): MediaMetricsBridge | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpMediaMetricsBridge(base, token);
}

export interface MetricCollectWorkOutcome {
  copyId: string;
  title: string;
  status: MetricCollectStatus;
  views: number | null;
  likes: number | null;
  comments: number | null;
  collects: number | null;
  shares: number | null;
  reason: string | null;
}

export interface AutoMetricCollectOutcome {
  status: MetricCollectStatus;
  attempted: number;
  collected: number;
  skipped: number;
  failed: number;
  reason: string | null;
  works: MetricCollectWorkOutcome[];
}

export interface MetricCollectRunView {
  id: string;
  copyId: string;
  title: string;
  platform: MediaPlatformId;
  status: MetricCollectStatus;
  views: number | null;
  likes: number | null;
  comments: number | null;
  collects: number | null;
  shares: number | null;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

export function listMetricCollectRuns(
  db: AppDatabase,
  ownerSub: string,
  limit = 12,
): MetricCollectRunView[] {
  return db
    .select({ run: mediaMetricCollectRuns, title: mediaCopies.title })
    .from(mediaMetricCollectRuns)
    .innerJoin(mediaCopies, eq(mediaCopies.id, mediaMetricCollectRuns.copyId))
    .where(eq(mediaMetricCollectRuns.ownerSub, ownerSub))
    .orderBy(
      desc(mediaMetricCollectRuns.startedAt),
      desc(mediaMetricCollectRuns.id),
    )
    .limit(Math.max(1, Math.min(limit, 50)))
    .all()
    .map((row) => ({
      id: row.run.id,
      copyId: row.run.copyId,
      title: row.title,
      platform: row.run.platform as MediaPlatformId,
      status: row.run.status as MetricCollectStatus,
      views: row.run.views,
      likes: row.run.likes,
      comments: row.run.comments,
      collects: row.run.collects,
      shares: row.run.shares,
      reason: row.run.reason,
      startedAt: row.run.startedAt,
      finishedAt: row.run.finishedAt,
    }));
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

interface CandidateWork {
  copyId: string;
  title: string;
  url: string;
  publishedAt: string | null;
  lastCollectedAt: string | null;
}

/**
 * 候选：本人已发布、有公开链接的小红书作品。
 *
 * 排除今天已有数据（人工或自动）、今天已经成功 / 失败试过的作品，以及
 * 跳过不足 30 分钟或今天已试满 3 次的作品，再按「最久没读」排序。
 * 跳过的运行记录保留作历史，但不当作「今天已尝试」。
 */
function eligibleWorks(
  db: AppDatabase,
  ownerSub: string,
  today: string,
  now: Date,
  limit = METRICS_AUTO_MAX_WORKS,
): CandidateWork[] {
  const copies = db
    .select({
      copyId: mediaCopies.id,
      title: mediaCopies.title,
      url: mediaCopies.externalUrl,
      publishedAt: mediaCopies.publishedAt,
    })
    .from(mediaCopies)
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaCopies.platform, "xiaohongshu"),
        eq(mediaCopies.status, "published"),
        isNotNull(mediaCopies.externalUrl),
      ),
    )
    .orderBy(desc(mediaCopies.publishedAt))
    .limit(100)
    .all()
    .map((row) => ({
      copyId: row.copyId,
      title: row.title,
      url: (row.url ?? "").trim(),
      publishedAt: row.publishedAt,
    }))
    .filter((row) => row.url.length > 0);

  if (copies.length === 0) return [];
  const copyIds = copies.map((copy) => copy.copyId);

  const withMetricToday = new Set(
    db
      .select({ copyId: mediaMetrics.copyId })
      .from(mediaMetrics)
      .where(
        and(
          inArray(mediaMetrics.copyId, copyIds),
          eq(mediaMetrics.collectedAt, today),
        ),
      )
      .all()
      .map((row) => row.copyId),
  );

  const { start, end } = localDayRange(today);
  const attemptedToday = new Set<string>();
  const attemptsToday = new Map<string, number>();
  const latestRun = new Map<string, { startedAt: string; status: string }>();

  for (const row of db
    .select({
      copyId: mediaMetricCollectRuns.copyId,
      startedAt: mediaMetricCollectRuns.startedAt,
      status: mediaMetricCollectRuns.status,
    })
    .from(mediaMetricCollectRuns)
    .where(
      and(
        eq(mediaMetricCollectRuns.ownerSub, ownerSub),
        inArray(mediaMetricCollectRuns.copyId, copyIds),
      ),
    )
    .orderBy(desc(mediaMetricCollectRuns.startedAt))
    .all()) {
    if (!latestRun.has(row.copyId)) {
      latestRun.set(row.copyId, { startedAt: row.startedAt, status: row.status });
    }
    if (row.startedAt >= start && row.startedAt < end) {
      attemptsToday.set(row.copyId, (attemptsToday.get(row.copyId) ?? 0) + 1);
      if (row.status !== "skipped") attemptedToday.add(row.copyId);
    }
  }

  return copies
    .filter((copy) => !withMetricToday.has(copy.copyId))
    .filter((copy) => !attemptedToday.has(copy.copyId))
    .filter(
      (copy) =>
        (attemptsToday.get(copy.copyId) ?? 0) < METRICS_AUTO_MAX_ATTEMPTS_PER_DAY,
    )
    .filter((copy) => {
      // 只对「最近一次是跳过」加冷却；成功 / 失败已在 attemptedToday 里排除。
      const latest = latestRun.get(copy.copyId);
      if (!latest || latest.status !== "skipped") return true;
      const time = new Date(latest.startedAt).getTime();
      if (Number.isNaN(time)) return true;
      return now.getTime() - time >= METRICS_SKIP_RETRY_MS;
    })
    .map((copy) => ({
      ...copy,
      lastCollectedAt: latestRun.get(copy.copyId)?.startedAt ?? null,
    }))
    .sort((a, b) => {
      const left = a.lastCollectedAt ?? "";
      const right = b.lastCollectedAt ?? "";
      if (left !== right) return left < right ? -1 : 1;
      return (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "");
    })
    .slice(0, limit);
}

function recordRun(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    copyId: string;
    status: MetricCollectStatus;
    views: number | null;
    likes: number | null;
    comments: number | null;
    collects: number | null;
    shares: number | null;
    reason: string | null;
    startedAt: string;
    finishedAt: string;
  },
): void {
  db.insert(mediaMetricCollectRuns)
    .values({
      id: ulid(),
      ownerSub: actor.sub,
      copyId: input.copyId,
      platform: "xiaohongshu",
      status: input.status,
      views: input.views,
      likes: input.likes,
      comments: input.comments,
      collects: input.collects,
      shares: input.shares,
      reason: input.reason,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();
}

function emptyOutcome(
  status: MetricCollectStatus,
  reason: string,
): AutoMetricCollectOutcome {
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

function metricNote(views: number | null): string | null {
  return views === null ? "浏览未公开，自动采集未填" : null;
}

export interface CollectAutoMetricsOptions {
  bridge?: MediaMetricsBridge | null;
  now?: Date;
}

/**
 * 跑一轮自动采集。返回按作品的结果；关闭开关时不碰桥接、不写运行记录。
 * `bridge` 未显式传入时从环境变量取；没有配置时整轮记 skipped。
 */
export async function collectAutoMetrics(
  db: AppDatabase,
  actor: ActorContext,
  options: CollectAutoMetricsOptions = {},
): Promise<AutoMetricCollectOutcome> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const today = localDateKey(now);
  const settingsView = readMediaSettings(db, actor.sub);

  if (!settingsView.metricsAutoEnabled) {
    return emptyOutcome("skipped", "作品数据自动采集没有开启；需要先在运营规则里打开");
  }

  const works = eligibleWorks(db, actor.sub, today, now);
  if (works.length === 0) {
    return emptyOutcome(
      "skipped",
      "没有需要采集的作品（已发布小红书作品今天都读过，或还没有公开链接）",
    );
  }

  const bridge = options.bridge === undefined ? metricsBridgeFromEnv() : options.bridge;
  if (!bridge) {
    return emptyOutcome(
      "skipped",
      "没有配置本机桥接，先启动 npm run media:bridge；人工登记仍可用",
    );
  }

  let result: MetricsCollectResult;
  try {
    result = await bridge.collect({
      platform: "xiaohongshu",
      works: works.map((work) => ({ id: work.copyId, url: work.url })),
      minGapMs: METRICS_AUTO_MIN_GAP_MS,
    });
  } catch (error) {
    const unavailable = error instanceof MetricsBridgeUnavailableError;
    const reason = unavailable
      ? "连不上本机桥接，先启动 npm run media:bridge"
      : safeReason(error instanceof Error ? error.message : String(error)) ??
        "桥接返回失败";
    for (const work of works) {
      recordRun(db, actor, {
        copyId: work.copyId,
        status: unavailable ? "skipped" : "failed",
        views: null,
        likes: null,
        comments: null,
        collects: null,
        shares: null,
        reason,
        startedAt: nowIso,
        finishedAt: nowIso,
      });
    }
    return {
      status: unavailable ? "skipped" : "failed",
      attempted: works.length,
      collected: 0,
      skipped: unavailable ? works.length : 0,
      failed: unavailable ? 0 : works.length,
      reason,
      works: works.map((work) => ({
        copyId: work.copyId,
        title: work.title,
        status: unavailable ? "skipped" : "failed",
        views: null,
        likes: null,
        comments: null,
        collects: null,
        shares: null,
        reason,
      })),
    };
  }

  const items = Array.isArray(result.results) ? result.results : [];
  const byId = new Map<string, MetricsCollectItem>();
  for (const item of items) {
    if (item && typeof item.id === "string") byId.set(item.id, item);
  }

  const topLevelSkipped = Boolean(result.skipped);
  const topReason =
    safeReason(result.message) ??
    (topLevelSkipped
      ? "桥接或登录态不可用"
      : result.ok
        ? "桥接没有返回这个作品的结果"
        : "桥接返回失败");

  const outcomes: MetricCollectWorkOutcome[] = [];
  let collected = 0;
  let skipped = 0;
  let failed = 0;

  works.forEach((work, index) => {
    const item = byId.get(work.copyId) ?? items[index];
    let status: MetricCollectStatus;
    let reason: string | null = null;
    let views: number | null = null;
    let likes: number | null = null;
    let comments: number | null = null;
    let collects: number | null = null;
    let shares: number | null = null;

    if (topLevelSkipped) {
      status = "skipped";
      reason = topReason;
    } else if (!result.ok) {
      status = "failed";
      reason = topReason;
    } else if (!item) {
      status = "failed";
      reason = "桥接没有返回这个作品的结果";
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
      collects = readCount(item.collects);
      shares = readCount(item.shares);

      // 点赞 / 收藏 / 评论是必须读到的字段；缺任一项说明页面结构变了，
      // 宁可不写，也不把 0 当成真实数据。
      if (likes === null || comments === null || collects === null) {
        status = "failed";
        reason = "页面没有读到点赞 / 收藏 / 评论数（可能改版）";
      } else {
        const existing = db
          .select({ id: mediaMetrics.id })
          .from(mediaMetrics)
          .where(
            and(
              eq(mediaMetrics.copyId, work.copyId),
              eq(mediaMetrics.collectedAt, today),
            ),
          )
          .get();
        if (existing) {
          status = "skipped";
          reason = "当天已经有人工登记，保留人工数据";
        } else {
          try {
            recordAutoMetric(
              db,
              actor,
              {
                copyId: work.copyId,
                collectedAt: today,
                views: views ?? 0,
                likes,
                comments,
                collects,
                shares: shares ?? 0,
                note: metricNote(views),
              },
              now,
            );
            status = "ok";
          } catch (error) {
            status = "failed";
            reason = safeReason(error instanceof Error ? error.message : String(error));
          }
        }
      }
    }

    recordRun(db, actor, {
      copyId: work.copyId,
      status,
      views,
      likes,
      comments,
      collects,
      shares,
      reason,
      startedAt: nowIso,
      finishedAt: nowIso,
    });

    if (status === "ok") collected += 1;
    else if (status === "skipped") skipped += 1;
    else failed += 1;

    outcomes.push({
      copyId: work.copyId,
      title: work.title,
      status,
      views,
      likes,
      comments,
      collects,
      shares,
      reason,
    });
  });

  writeAudit(db, {
    actor,
    action: "media.metric.auto_collect",
    targetType: "media_metric_collect",
    targetId: today,
    detail: {
      attempted: works.length,
      collected,
      skipped,
      failed,
      topLevelSkipped,
    },
    createdAt: nowIso,
  });

  const status: MetricCollectStatus =
    collected > 0 ? "ok" : topLevelSkipped ? "skipped" : failed > 0 ? "failed" : "skipped";

  return {
    status,
    attempted: works.length,
    collected,
    skipped,
    failed,
    reason: outcomes.find((item) => item.reason)?.reason ?? null,
    works: outcomes,
  };
}

/* ---------------- 每日固定窗口（沿用选题雷达的每日判定） ---------------- */

export function parseMetricsCollectHour(raw: string | null | undefined): number {
  const text = (raw ?? "").trim();
  if (!text) return DEFAULT_METRICS_COLLECT_HOUR;
  const hour = Number(text);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return DEFAULT_METRICS_COLLECT_HOUR;
  }
  return hour;
}

export function shouldCollectMetrics(
  lastRun: string | null | undefined,
  now: Date,
  hour: number,
): boolean {
  return shouldRunDaily(lastRun, now, hour, METRICS_COLLECT_MINUTE);
}

export function metricsCollectTriggerLabel(hour: number): string {
  return reviewTriggerLabel(hour, METRICS_COLLECT_MINUTE);
}

export function readMetricsLastRun(db: AppDatabase): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, METRICS_LAST_RUN_KEY))
    .get();
  return row?.value ?? null;
}

function claimMetricsRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string },
): boolean {
  const values = {
    key: METRICS_LAST_RUN_KEY,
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

function releaseMetricsRun(
  db: AppDatabase,
  input: { today: string; nowIso: string; actorSub: string; previous: string | null },
): void {
  const guard = and(
    eq(settings.key, METRICS_LAST_RUN_KEY),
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

export interface AutoMetricTickOptions {
  now?: Date;
  hour?: number;
  bridge?: MediaMetricsBridge | null;
}

/**
 * 到点才跑：默认本地 05:20 后、每天最多一次成功 / 失败轮次。没到点或今天已经
 * 跑过返回 null，不访问桥接；关闭开关时返回 skipped，不认领当天额度，打开后
 * 当天仍能跑。整轮 skipped 会放开当天额度，下一轮循环可重试。
 */
export async function runAutoMetricCollectTick(
  db: AppDatabase,
  actor: ActorContext,
  options: AutoMetricTickOptions = {},
): Promise<AutoMetricCollectOutcome | null> {
  const now = options.now ?? new Date();
  const hour =
    options.hour ?? parseMetricsCollectHour(process.env.METRICS_COLLECT_HOUR);
  const lastRun = readMetricsLastRun(db);

  if (!shouldCollectMetrics(lastRun, now, hour)) return null;

  const settingsView = readMediaSettings(db, actor.sub);
  if (!settingsView.metricsAutoEnabled) {
    return emptyOutcome("skipped", "作品数据自动采集没有开启；需要先在运营规则里打开");
  }

  const claim = {
    today: localDateKey(now),
    nowIso: now.toISOString(),
    actorSub: actor.sub,
  };
  if (!claimMetricsRun(db, claim)) return null;

  try {
    const outcome = await collectAutoMetrics(db, actor, {
      bridge: options.bridge,
      now,
    });
    // 整轮 skipped（空间被占 / 登录失效 / 页面不可达 / 桥接没起 / 暂时没有
    // 可读作品）不占用当天额度：放开 last_run，后面的运营循环还能再试；
    // 同一作品的重试间隔与每天 3 次上限在 eligibleWorks 里单独限制。
    if (outcome.status === "skipped") {
      releaseMetricsRun(db, { ...claim, previous: lastRun });
    }
    return outcome;
  } catch (error) {
    releaseMetricsRun(db, { ...claim, previous: lastRun });
    throw error;
  }
}
