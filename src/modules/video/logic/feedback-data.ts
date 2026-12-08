import { and, eq, gte, isNotNull, lte } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import type { VideoPlatformId } from "@/lib/video";
import type { AppDatabase } from "@/server/db/client";
import { videoJobs, videoMetrics } from "@/server/db/schema";
import { listStructureTemplatesByIds } from "@/shared/contracts/structure-templates";

/**
 * 给数据反馈用的只读视频样本（ADR-101）。
 *
 * 只取已经登记发布、且在窗口内有视频快照的 video_jobs；同一视频取窗口内
 * 最新一条累计快照，不按天相加。模板归属与钩子类型来自生成时实际注入的
 * 视频结构模板，不从正文猜。
 */

export interface VideoFeedbackTemplateSource {
  name: string;
  updatedAt: string;
  hookType: string | null;
}

export interface VideoFeedbackWorkSource {
  jobId: string;
  platform: VideoPlatformId;
  title: string;
  durationSec: number | null;
  templateIds: string[];
  /** 视频模板上写的钩子类型；没有模板时为空数组。 */
  hookTypes: string[];
  publishedAt: string | null;
  publishedDate: string | null;
  collectedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  collects: number | null;
  /** 0–1；读不到为 null。 */
  completionRate: number | null;
}

export interface VideoFeedbackData {
  works: VideoFeedbackWorkSource[];
  templates: Record<string, VideoFeedbackTemplateSource>;
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseDurationSec(raw: string): number | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const value = (parsed as { estimatedDurationSec?: unknown }).estimatedDurationSec;
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? Math.round(value)
      : null;
  } catch {
    return null;
  }
}

function toDateKey(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : localDateKey(date);
}

export function collectVideoFeedbackWorks(
  db: AppDatabase,
  ownerSub: string,
  startDate: string,
  endDate: string,
): VideoFeedbackData {
  const rows = db
    .select({ job: videoJobs, metric: videoMetrics })
    .from(videoMetrics)
    .innerJoin(videoJobs, eq(videoJobs.id, videoMetrics.jobId))
    .where(
      and(
        eq(videoJobs.ownerSub, ownerSub),
        isNotNull(videoJobs.publishedAt),
        gte(videoMetrics.collectedAt, startDate),
        lte(videoMetrics.collectedAt, endDate),
      ),
    )
    .all();

  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const current = latest.get(row.job.id);
    if (!current || row.metric.collectedAt > current.metric.collectedAt) {
      latest.set(row.job.id, row);
    }
  }

  const works = [...latest.values()];
  const templateIds = [
    ...new Set(
      works.flatMap(({ job }) => parseStringArray(job.structureTemplateIds)),
    ),
  ];
  const templateRows = listStructureTemplatesByIds(db, ownerSub, templateIds);
  const templates: Record<string, VideoFeedbackTemplateSource> = Object.fromEntries(
    templateRows.map((template) => [
      template.id,
      {
        name: template.name,
        updatedAt: template.updatedAt,
        hookType: template.video?.hookType ?? null,
      },
    ]),
  );

  return {
    templates,
    works: works.map(({ job, metric }) => {
      const ids = parseStringArray(job.structureTemplateIds);
      const hookTypes = [
        ...new Set(
          ids
            .map((id) => templates[id]?.hookType ?? "")
            .map((value) => value.trim())
            .filter((value) => value.length > 0),
        ),
      ];
      return {
        jobId: job.id,
        platform: job.platform as VideoPlatformId,
        title: job.title,
        durationSec: parseDurationSec(job.scriptJson),
        templateIds: ids,
        hookTypes,
        publishedAt: job.publishedAt ?? null,
        publishedDate: toDateKey(job.publishedAt),
        collectedAt: metric.collectedAt,
        views: metric.views,
        likes: metric.likes,
        comments: metric.comments,
        shares: metric.shares,
        collects: metric.collects,
        completionRate: metric.completionRate,
      };
    }),
  };
}
