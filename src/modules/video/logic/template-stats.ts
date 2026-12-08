import { desc, eq } from "drizzle-orm";

import type { AppDatabase } from "@/server/db/client";
import { videoJobs, videoMetrics } from "@/server/db/schema";

/**
 * 结构模板的视频使用统计（ADR-104）。
 *
 * 视频任务在生成时把实际注入的 `structure_template_ids` 写进 video_jobs；
 * 这里按模板聚合任务数、已发布数与最新指标均值，供结构库给「保留 / 修改 /
 * 淘汰」建议。只读本模块的表，不碰图文数据，也不推导缺失指标。
 */

export interface VideoTemplateUsageStat {
  templateId: string;
  /** 引用这条模板的视频任务数（含未发布）。 */
  taskCount: number;
  /** 已登记发布的任务数。 */
  publishedCount: number;
  /** 有指标快照的作品数。 */
  metricWorks: number;
  /** 最早发布时间到最晚采集时间之间的天数；不足 1 天为 0。 */
  observationDays: number;
  avgViews: number | null;
  avgLikes: number | null;
  avgComments: number | null;
  avgShares: number | null;
  avgCollects: number | null;
  /** 0–1；只对有值的作品求平均。 */
  avgCompletionRate: number | null;
  earliestPublishedAt: string | null;
  latestCollectedAt: string | null;
}

export interface VideoTemplateUsageSnapshot {
  byTemplate: Record<string, VideoTemplateUsageStat>;
  /** 全部有指标视频的合计均值，作为「保留 / 修改 / 淘汰」的参照。 */
  baseline: VideoTemplateUsageStat;
}

interface MetricSnapshot {
  collectedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  completionRate: number | null;
}

interface WorkRow {
  jobId: string;
  templateIds: string[];
  publishedAt: string | null;
  metric: MetricSnapshot | null;
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((item): item is string => typeof item === "string"))]
      : [];
  } catch {
    return [];
  }
}

function average(values: Array<number | null>): number | null {
  const usable = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (usable.length === 0) return null;
  const sum = usable.reduce((total, value) => total + value, 0);
  return Math.round((sum / usable.length) * 1000) / 1000;
}

function daysBetween(startIso: string | null, endIso: string | null): number {
  if (!startIso || !endIso) return 0;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.floor((end - start) / 86_400_000);
}

function emptyStat(templateId: string): VideoTemplateUsageStat {
  return {
    templateId,
    taskCount: 0,
    publishedCount: 0,
    metricWorks: 0,
    observationDays: 0,
    avgViews: null,
    avgLikes: null,
    avgComments: null,
    avgShares: null,
    avgCollects: null,
    avgCompletionRate: null,
    earliestPublishedAt: null,
    latestCollectedAt: null,
  };
}

function sumStat(templateId: string, works: WorkRow[]): VideoTemplateUsageStat {
  const withMetric = works.filter((work) => work.metric !== null);
  const published = works.filter((work) => work.publishedAt !== null);
  const earliest = published
    .map((work) => work.publishedAt)
    .filter((value): value is string => value !== null)
    .sort()[0] ?? null;
  const latest = withMetric
    .map((work) => work.metric!.collectedAt)
    .sort()
    .at(-1) ?? null;
  return {
    templateId,
    taskCount: works.length,
    publishedCount: published.length,
    metricWorks: withMetric.length,
    observationDays: daysBetween(earliest, latest),
    avgViews: average(withMetric.map((work) => work.metric!.views)),
    avgLikes: average(withMetric.map((work) => work.metric!.likes)),
    avgComments: average(withMetric.map((work) => work.metric!.comments)),
    avgShares: average(withMetric.map((work) => work.metric!.shares)),
    avgCollects: average(withMetric.map((work) => work.metric!.collects)),
    avgCompletionRate: average(withMetric.map((work) => work.metric!.completionRate)),
    earliestPublishedAt: earliest,
    latestCollectedAt: latest,
  };
}

export function listVideoTemplateUsageStats(
  db: AppDatabase,
  ownerSub: string,
): VideoTemplateUsageSnapshot {
  const jobs = db
    .select()
    .from(videoJobs)
    .where(eq(videoJobs.ownerSub, ownerSub))
    .all();
  const metrics = db
    .select()
    .from(videoMetrics)
    .where(eq(videoMetrics.ownerSub, ownerSub))
    .orderBy(desc(videoMetrics.collectedAt))
    .all();

  const latestMetric = new Map<string, MetricSnapshot>();
  for (const metric of metrics) {
    if (latestMetric.has(metric.jobId)) continue;
    latestMetric.set(metric.jobId, {
      collectedAt: metric.collectedAt,
      views: metric.views,
      likes: metric.likes,
      comments: metric.comments,
      shares: metric.shares,
      collects: metric.collects,
      completionRate: metric.completionRate,
    });
  }

  const works: WorkRow[] = jobs.map((job) => ({
    jobId: job.id,
    templateIds: parseStringArray(job.structureTemplateIds),
    publishedAt: job.publishedAt,
    metric: latestMetric.get(job.id) ?? null,
  }));

  const byTemplate: Record<string, VideoTemplateUsageStat> = {};
  for (const work of works) {
    for (const templateId of work.templateIds) {
      (byTemplate[templateId] ??= emptyStat(templateId));
    }
  }
  for (const templateId of Object.keys(byTemplate)) {
    byTemplate[templateId] = sumStat(
      templateId,
      works.filter((work) => work.templateIds.includes(templateId)),
    );
  }

  return {
    byTemplate,
    baseline: sumStat("__all__", works),
  };
}
