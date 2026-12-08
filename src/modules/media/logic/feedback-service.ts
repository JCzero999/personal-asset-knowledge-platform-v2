import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import { testBaseUrl } from "@/lib/llm-settings";
import { VIDEO_PLATFORM_LABEL } from "@/lib/video";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import {
  feedbackAnalysisRuns,
  feedbackInsights,
  mediaCopies,
  mediaEpisodes,
  mediaMetrics,
  settings,
} from "@/server/db/schema";
import {
  resolveLlmConfigWithSource,
  type LlmConfig,
} from "@/server/services/llm-settings-service";
import { writeAudit } from "@/server/services/audit-service";
import { listStructureTemplatesByIds } from "@/shared/contracts/structure-templates";
import {
  collectVideoFeedbackWorks,
  type VideoFeedbackTemplateSource,
  type VideoFeedbackWorkSource,
} from "@/shared/contracts/video-feedback";

import { shiftDateKey } from "./metrics-service";
import {
  DEFAULT_FEEDBACK_TIME,
  DEFAULT_FEEDBACK_WEEKDAY,
  readMediaSettings,
} from "./settings-service";

/**
 * 数据反馈与内容迭代 v1（ADR-096）。
 *
 * 只读近 N 天的已发布作品与 `media_metrics`，按平台分别分桶：
 * 结构模板、标题长度、正文长度、话题数、配图数、发布小时。
 * 每个作品取窗口内最新一条数据（平台数据是累计快照，不能按天相加）。
 *
 * 样本门槛：单个桶 ≥3 条作品，且该平台观测期 ≥7 天，才认为这一桶可下结论。
 * 不足时明确输出「样本不足，不下结论」，不编造；模型不可用时只留统计表。
 *
 * 边界：不改评分、不改收入口径、不改发布流程，也不自动启用 / 停用模板。
 */

export const FEEDBACK_DEFAULT_WINDOW_DAYS = 90;
export const FEEDBACK_MIN_BUCKET_WORKS = 3;
export const FEEDBACK_MIN_OBSERVATION_DAYS = 7;
export const FEEDBACK_MAX_INSIGHTS = 5;
export const FEEDBACK_LAST_RUN_KEY = "feedback:last_run";

export const FEEDBACK_PLATFORMS = ["xiaohongshu", "douyin", "wechat_mp"] as const;
export type FeedbackPlatform = (typeof FEEDBACK_PLATFORMS)[number];

export const FEEDBACK_PLATFORM_LABEL: Record<FeedbackPlatform, string> = {
  xiaohongshu: "小红书",
  douyin: "抖音",
  wechat_mp: "公众号",
};

/** 视频平台与图文分开统计，抖音 / 小红书同名也不同口径（ADR-101）。 */
export const FEEDBACK_VIDEO_PLATFORMS = [
  "douyin",
  "wechat_channels",
  "xiaohongshu",
  "bilibili",
] as const;
export type FeedbackVideoPlatform = (typeof FEEDBACK_VIDEO_PLATFORMS)[number];

export const FEEDBACK_VIDEO_DIMENSION_LABEL = {
  template: "结构模板",
  hookType: "钩子类型",
  duration: "时长档",
  publishHour: "发布时段",
} as const;

export type FeedbackVideoDimension = keyof typeof FEEDBACK_VIDEO_DIMENSION_LABEL;

export type FeedbackKind = "article" | "video";

export const FEEDBACK_DIMENSION_LABEL = {
  template: "结构模板",
  titleLength: "标题长度",
  bodyLength: "正文长度",
  tagCount: "话题数量",
  imageCount: "配图数量",
  publishHour: "发布时段",
} as const;

export type FeedbackDimension = keyof typeof FEEDBACK_DIMENSION_LABEL;
export type FeedbackRunStatus = "ok" | "partial" | "insufficient" | "failed";
export type FeedbackLlmStatus = "ok" | "skipped" | "failed";
export type FeedbackTrigger = "manual" | "weekly";
export type FeedbackConfidence = "low" | "medium" | "high";

export const FEEDBACK_CONFIDENCE_LABEL: Record<FeedbackConfidence, string> = {
  low: "低",
  medium: "中",
  high: "高",
};

export interface FeedbackBucketView {
  dimension: FeedbackDimension;
  /** 分桶键；模板维度是模板 id，其余是区间键。 */
  key: string;
  label: string;
  works: number;
  likesAvg: number;
  collectsAvg: number;
  commentsAvg: number;
  sharesAvg: number;
  /** 只有窗口内至少一条作品读到非零浏览时才有值。 */
  viewsAvg: number | null;
  /** 这一桶是否达到 ≥3 条作品的门槛。 */
  sufficient: boolean;
}

export interface VideoFeedbackBucketView {
  dimension: FeedbackVideoDimension;
  key: string;
  label: string;
  works: number;
  /** 以下均值只按读到的作品算；一条都没有时为 null，不当 0。 */
  viewsAvg: number | null;
  likesAvg: number | null;
  commentsAvg: number | null;
  sharesAvg: number | null;
  collectsAvg: number | null;
  /** 0–1；读不到完播率时为 null。 */
  completionRateAvg: number | null;
  sufficient: boolean;
}

export interface VideoFeedbackPlatformView {
  platform: FeedbackVideoPlatform;
  label: string;
  works: number;
  observationDays: number;
  sufficient: boolean;
  reason: string | null;
  buckets: VideoFeedbackBucketView[];
}

export interface FeedbackPlatformView {
  platform: FeedbackPlatform;
  label: string;
  works: number;
  observationDays: number;
  sufficient: boolean;
  reason: string | null;
  buckets: FeedbackBucketView[];
}

export interface FeedbackSummary {
  windowDays: number;
  startDate: string;
  endDate: string;
  /** 模板 id → 名称与版本（updatedAt），供人回查；图文与视频共用。 */
  templates: Record<string, { name: string; updatedAt: string }>;
  /** 图文平台；口径与 ADR-096 一致。 */
  platforms: FeedbackPlatformView[];
  /** 视频平台；与图文并列，不混算（ADR-101）。 */
  videos: VideoFeedbackPlatformView[];
}

export interface FeedbackRunView {
  id: string;
  runDate: string;
  trigger: FeedbackTrigger;
  status: FeedbackRunStatus;
  llmStatus: FeedbackLlmStatus;
  windowDays: number;
  sampleCount: number;
  sufficientPlatforms: number;
  videoSampleCount: number;
  videoSufficientPlatforms: number;
  summary: FeedbackSummary;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface FeedbackInsightView {
  id: string;
  runId: string;
  kind: FeedbackKind;
  platform: FeedbackPlatform | FeedbackVideoPlatform;
  rank: number;
  text: string;
  confidence: FeedbackConfidence;
  sampleCount: number;
  basis: string[];
}

export interface FeedbackAnalyzeOptions {
  trigger?: FeedbackTrigger;
  windowDays?: number;
  now?: Date;
  deps?: FeedbackAnalyzeDeps;
}

export interface FeedbackAnalyzeDeps {
  /** 测试注入；不传时按现有「系统 → 大模型」设置解析。 */
  config?: LlmConfig;
  fetchImpl?: typeof fetch;
}

export interface FeedbackTickResult {
  status: "ok" | "insufficient" | "failed";
  reason: string | null;
  run: FeedbackRunView | null;
}

const MAX_SUMMARY_CHARS = 100_000;
const LLM_TIMEOUT_MS = 120_000;
const MAX_LLM_TOKENS = 1500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function readWindowDays(raw: unknown): number {
  if (raw === undefined) return FEEDBACK_DEFAULT_WINDOW_DAYS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 365) {
    return FEEDBACK_DEFAULT_WINDOW_DAYS;
  }
  return value;
}

function toDateKey(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : localDateKey(date);
}

function daysBetween(start: string, end: string): number {
  const diff = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`);
  if (!Number.isFinite(diff) || diff < 0) return 1;
  return Math.floor(diff / 86_400_000) + 1;
}

function stripHtml(text: string): string {
  return text.replace(/<[^>]*>/g, "");
}

interface RangeBin {
  key: string;
  label: string;
  min: number;
  max: number;
}

const TITLE_BINS: RangeBin[] = [
  { key: "<=10", label: "10 字以内", min: 0, max: 10 },
  { key: "11-20", label: "11–20 字", min: 11, max: 20 },
  { key: "21-30", label: "21–30 字", min: 21, max: 30 },
  { key: "31+", label: "31 字以上", min: 31, max: Number.POSITIVE_INFINITY },
];

const BODY_BINS: RangeBin[] = [
  { key: "<300", label: "300 字以内", min: 0, max: 299 },
  { key: "300-599", label: "300–599 字", min: 300, max: 599 },
  { key: "600-999", label: "600–999 字", min: 600, max: 999 },
  { key: "1000+", label: "1000 字以上", min: 1000, max: Number.POSITIVE_INFINITY },
];

const TAG_BINS: RangeBin[] = [
  { key: "0", label: "0 个", min: 0, max: 0 },
  { key: "1-2", label: "1–2 个", min: 1, max: 2 },
  { key: "3-5", label: "3–5 个", min: 3, max: 5 },
  { key: "6+", label: "6 个以上", min: 6, max: Number.POSITIVE_INFINITY },
];

const IMAGE_BINS: RangeBin[] = [
  { key: "0", label: "0 张", min: 0, max: 0 },
  { key: "1", label: "1 张", min: 1, max: 1 },
  { key: "2-3", label: "2–3 张", min: 2, max: 3 },
  { key: "4+", label: "4 张以上", min: 4, max: Number.POSITIVE_INFINITY },
];

const HOUR_BINS: RangeBin[] = [
  { key: "00-05", label: "00–05 点", min: 0, max: 5 },
  { key: "06-11", label: "06–11 点", min: 6, max: 11 },
  { key: "12-17", label: "12–17 点", min: 12, max: 17 },
  { key: "18-23", label: "18–23 点", min: 18, max: 23 },
];

function binFor(value: number, bins: RangeBin[]): RangeBin {
  return bins.find((bin) => value >= bin.min && value <= bin.max) ?? bins[bins.length - 1]!;
}

interface FeedbackWork {
  copyId: string;
  platform: FeedbackPlatform;
  title: string;
  body: string;
  tags: number;
  images: number;
  templateIds: string[];
  publishedAt: string | null;
  publishedDate: string | null;
  collectedAt: string;
  views: number;
  likes: number;
  comments: number;
  collects: number;
  shares: number;
}

function collectWorks(
  db: AppDatabase,
  ownerSub: string,
  startDate: string,
  endDate: string,
): FeedbackWork[] {
  const rows = db
    .select({
      copy: mediaCopies,
      metric: mediaMetrics,
    })
    .from(mediaMetrics)
    .innerJoin(mediaCopies, eq(mediaCopies.id, mediaMetrics.copyId))
    .innerJoin(mediaEpisodes, eq(mediaEpisodes.id, mediaCopies.episodeId))
    .where(
      and(
        eq(mediaEpisodes.ownerSub, ownerSub),
        eq(mediaCopies.status, "published"),
        inArray(mediaCopies.platform, [...FEEDBACK_PLATFORMS]),
        gte(mediaMetrics.collectedAt, startDate),
        lte(mediaMetrics.collectedAt, endDate),
      ),
    )
    .all();

  // 同一作品窗口内可能有多天快照；取收集日期最新的一条，避免累计值被重复相加。
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const current = latest.get(row.copy.id);
    if (!current || row.metric.collectedAt > current.metric.collectedAt) {
      latest.set(row.copy.id, row);
    }
  }

  return [...latest.values()].map(({ copy, metric }) => {
    const images = parseStringArray(copy.images);
    return {
      copyId: copy.id,
      platform: copy.platform as FeedbackPlatform,
      title: copy.title,
      body: copy.body,
      tags: parseStringArray(copy.tags).length,
      images: images.length > 0 ? images.length : copy.coverPath ? 1 : 0,
      templateIds: parseStringArray(copy.structureTemplateIds),
      publishedAt: copy.publishedAt,
      publishedDate: toDateKey(copy.publishedAt),
      collectedAt: metric.collectedAt,
      views: metric.views,
      likes: metric.likes,
      comments: metric.comments,
      collects: metric.collects,
      shares: metric.shares,
    };
  });
}

function average(sum: number, count: number): number {
  return count > 0 ? Math.round((sum / count) * 10) / 10 : 0;
}

interface BucketAccumulator {
  dimension: FeedbackDimension;
  key: string;
  label: string;
  works: number;
  likes: number;
  collects: number;
  comments: number;
  shares: number;
  views: number;
  /** 读到非零浏览的作品数；浏览均值只按这些作品算。 */
  viewsWorks: number;
}

function addBucket(
  buckets: Map<string, BucketAccumulator>,
  dimension: FeedbackDimension,
  key: string,
  label: string,
  work: FeedbackWork,
): void {
  const id = `${dimension}|${key}`;
  const bucket =
    buckets.get(id) ??
    {
      dimension,
      key,
      label,
      works: 0,
      likes: 0,
      collects: 0,
      comments: 0,
      shares: 0,
      views: 0,
      viewsWorks: 0,
    };
  bucket.works += 1;
  bucket.likes += work.likes;
  bucket.collects += work.collects;
  bucket.comments += work.comments;
  bucket.shares += work.shares;
  if (work.views > 0) {
    bucket.views += work.views;
    bucket.viewsWorks += 1;
  }
  buckets.set(id, bucket);
}

interface PlatformAccumulator {
  platform: FeedbackPlatform;
  works: FeedbackWork[];
  buckets: Map<string, BucketAccumulator>;
  earliestDate: string | null;
  latestDate: string | null;
}

function addWorkToPlatform(platform: PlatformAccumulator, work: FeedbackWork): void {
  platform.works.push(work);
  const startDate = work.publishedDate ?? work.collectedAt;
  if (!platform.earliestDate || startDate < platform.earliestDate) {
    platform.earliestDate = startDate;
  }
  if (!platform.latestDate || work.collectedAt > platform.latestDate) {
    platform.latestDate = work.collectedAt;
  }

  if (work.templateIds.length === 0) {
    addBucket(platform.buckets, "template", "none", "未使用模板", work);
  } else {
    for (const templateId of work.templateIds) {
      addBucket(platform.buckets, "template", templateId, `模板 ${templateId.slice(0, 8)}`, work);
    }
  }

  const titleLength = [...work.title].length;
  const titleBin = binFor(titleLength, TITLE_BINS);
  addBucket(platform.buckets, "titleLength", titleBin.key, titleBin.label, work);

  const bodyLength = [...stripHtml(work.body)].length;
  const bodyBin = binFor(bodyLength, BODY_BINS);
  addBucket(platform.buckets, "bodyLength", bodyBin.key, bodyBin.label, work);

  const tagBin = binFor(work.tags, TAG_BINS);
  addBucket(platform.buckets, "tagCount", tagBin.key, tagBin.label, work);

  const imageBin = binFor(work.images, IMAGE_BINS);
  addBucket(platform.buckets, "imageCount", imageBin.key, imageBin.label, work);

  if (work.publishedAt) {
    const hour = new Date(work.publishedAt).getHours();
    if (Number.isFinite(hour)) {
      const hourBin = binFor(hour, HOUR_BINS);
      addBucket(platform.buckets, "publishHour", hourBin.key, hourBin.label, work);
    }
  }
}

const VIDEO_DURATION_BINS: RangeBin[] = [
  { key: "<=30", label: "30 秒以内", min: 0, max: 30 },
  { key: "31-60", label: "31–60 秒", min: 31, max: 60 },
  { key: "61-120", label: "61–120 秒", min: 61, max: 120 },
  { key: "121+", label: "121 秒以上", min: 121, max: Number.POSITIVE_INFINITY },
];

const VIDEO_DIMENSION_ORDER: FeedbackVideoDimension[] = [
  "template",
  "hookType",
  "duration",
  "publishHour",
];

function nullAverage(values: Array<number | null>): number | null {
  const usable = values.filter((value): value is number => value !== null);
  if (usable.length === 0) return null;
  return average(
    usable.reduce((total, value) => total + value, 0),
    usable.length,
  );
}

interface VideoBucketAccumulator {
  dimension: FeedbackVideoDimension;
  key: string;
  label: string;
  works: number;
  views: Array<number | null>;
  likes: Array<number | null>;
  comments: Array<number | null>;
  shares: Array<number | null>;
  collects: Array<number | null>;
  completionRates: Array<number | null>;
}

function addVideoBucket(
  buckets: Map<string, VideoBucketAccumulator>,
  dimension: FeedbackVideoDimension,
  key: string,
  label: string,
  work: VideoFeedbackWorkSource,
): void {
  const id = `${dimension}|${key}`;
  const bucket =
    buckets.get(id) ??
    {
      dimension,
      key,
      label,
      works: 0,
      views: [],
      likes: [],
      comments: [],
      shares: [],
      collects: [],
      completionRates: [],
    };
  bucket.works += 1;
  bucket.views.push(work.views);
  bucket.likes.push(work.likes);
  bucket.comments.push(work.comments);
  bucket.shares.push(work.shares);
  bucket.collects.push(work.collects);
  bucket.completionRates.push(work.completionRate);
  buckets.set(id, bucket);
}

interface VideoPlatformAccumulator {
  platform: FeedbackVideoPlatform;
  works: VideoFeedbackWorkSource[];
  buckets: Map<string, VideoBucketAccumulator>;
  earliestDate: string | null;
  latestDate: string | null;
}

function addVideoWorkToPlatform(
  platform: VideoPlatformAccumulator,
  work: VideoFeedbackWorkSource,
): void {
  platform.works.push(work);
  const startDate = work.publishedDate ?? work.collectedAt;
  if (!platform.earliestDate || startDate < platform.earliestDate) {
    platform.earliestDate = startDate;
  }
  if (!platform.latestDate || work.collectedAt > platform.latestDate) {
    platform.latestDate = work.collectedAt;
  }

  if (work.templateIds.length === 0) {
    addVideoBucket(platform.buckets, "template", "none", "未使用视频模板", work);
  } else {
    for (const templateId of work.templateIds) {
      addVideoBucket(
        platform.buckets,
        "template",
        templateId,
        `模板 ${templateId.slice(0, 8)}`,
        work,
      );
    }
  }

  if (work.hookTypes.length === 0) {
    addVideoBucket(platform.buckets, "hookType", "none", "未记录钩子类型", work);
  } else {
    for (const hookType of work.hookTypes) {
      addVideoBucket(platform.buckets, "hookType", hookType, hookType, work);
    }
  }

  if (work.durationSec === null) {
    addVideoBucket(platform.buckets, "duration", "unknown", "未知时长", work);
  } else {
    const bin = binFor(work.durationSec, VIDEO_DURATION_BINS);
    addVideoBucket(platform.buckets, "duration", bin.key, bin.label, work);
  }

  if (work.publishedAt) {
    const hour = new Date(work.publishedAt).getHours();
    if (Number.isFinite(hour)) {
      const bin = binFor(hour, HOUR_BINS);
      addVideoBucket(platform.buckets, "publishHour", bin.key, bin.label, work);
    }
  }
}

function buildVideoSummary(
  works: VideoFeedbackWorkSource[],
  videoTemplates: Record<string, VideoFeedbackTemplateSource>,
): VideoFeedbackPlatformView[] {
  const platforms = new Map<FeedbackVideoPlatform, VideoPlatformAccumulator>();
  for (const platform of FEEDBACK_VIDEO_PLATFORMS) {
    platforms.set(platform, {
      platform,
      works: [],
      buckets: new Map(),
      earliestDate: null,
      latestDate: null,
    });
  }
  for (const work of works) {
    const target = platforms.get(work.platform as FeedbackVideoPlatform);
    if (target) addVideoWorkToPlatform(target, work);
  }

  return FEEDBACK_VIDEO_PLATFORMS.map((platform) => {
    const entry = platforms.get(platform)!;
    const worksCount = entry.works.length;
    const observationDays =
      entry.earliestDate && entry.latestDate
        ? daysBetween(entry.earliestDate, entry.latestDate)
        : 0;
    const reasons: string[] = [];
    if (worksCount < FEEDBACK_MIN_BUCKET_WORKS) {
      reasons.push(
        `只有 ${worksCount} 条带数据的已发布视频（至少 ${FEEDBACK_MIN_BUCKET_WORKS} 条）`,
      );
    }
    if (observationDays < FEEDBACK_MIN_OBSERVATION_DAYS) {
      reasons.push(`观测期 ${observationDays} 天（至少 ${FEEDBACK_MIN_OBSERVATION_DAYS} 天）`);
    }
    const sufficient =
      worksCount >= FEEDBACK_MIN_BUCKET_WORKS &&
      observationDays >= FEEDBACK_MIN_OBSERVATION_DAYS;

    const buckets = [...entry.buckets.values()]
      .map((bucket) => ({
        dimension: bucket.dimension,
        key: bucket.key,
        label:
          bucket.dimension === "template" && bucket.key !== "none"
            ? videoTemplates[bucket.key]?.name ?? bucket.label
            : bucket.label,
        works: bucket.works,
        viewsAvg: nullAverage(bucket.views),
        likesAvg: nullAverage(bucket.likes),
        commentsAvg: nullAverage(bucket.comments),
        sharesAvg: nullAverage(bucket.shares),
        collectsAvg: nullAverage(bucket.collects),
        completionRateAvg: nullAverage(bucket.completionRates),
        sufficient: bucket.works >= FEEDBACK_MIN_BUCKET_WORKS,
      }))
      .sort(
        (a, b) =>
          VIDEO_DIMENSION_ORDER.indexOf(a.dimension) -
            VIDEO_DIMENSION_ORDER.indexOf(b.dimension) ||
          b.works - a.works ||
          a.label.localeCompare(b.label, "zh-CN"),
      );

    return {
      platform,
      label: VIDEO_PLATFORM_LABEL[platform],
      works: worksCount,
      observationDays,
      sufficient,
      reason: reasons.length > 0 ? `样本不足：${reasons.join("；")}，不下结论` : null,
      buckets,
    };
  });
}

const DIMENSION_ORDER: FeedbackDimension[] = [
  "template",
  "titleLength",
  "bodyLength",
  "tagCount",
  "imageCount",
  "publishHour",
];

function buildSummary(
  db: AppDatabase,
  ownerSub: string,
  works: FeedbackWork[],
  videoWorks: VideoFeedbackWorkSource[],
  videoTemplates: Record<string, VideoFeedbackTemplateSource>,
  windowDays: number,
  startDate: string,
  endDate: string,
): FeedbackSummary {
  const platforms = new Map<FeedbackPlatform, PlatformAccumulator>();
  for (const platform of FEEDBACK_PLATFORMS) {
    platforms.set(platform, {
      platform,
      works: [],
      buckets: new Map(),
      earliestDate: null,
      latestDate: null,
    });
  }
  for (const work of works) {
    const target = platforms.get(work.platform);
    if (target) addWorkToPlatform(target, work);
  }

  const templateIds = [
    ...new Set([
      ...works.flatMap((work) => work.templateIds),
      ...Object.keys(videoTemplates),
    ]),
  ];
  const templateRows = listStructureTemplatesByIds(db, ownerSub, templateIds);
  const templates: FeedbackSummary["templates"] = Object.fromEntries(
    templateRows.map((template) => [
      template.id,
      { name: template.name, updatedAt: template.updatedAt },
    ]),
  );

  const platformViews: FeedbackPlatformView[] = [];
  for (const platform of FEEDBACK_PLATFORMS) {
    const entry = platforms.get(platform)!;
    const worksCount = entry.works.length;
    const observationDays =
      entry.earliestDate && entry.latestDate
        ? daysBetween(entry.earliestDate, entry.latestDate)
        : 0;
    const reasons: string[] = [];
    if (worksCount < FEEDBACK_MIN_BUCKET_WORKS) {
      reasons.push(`只有 ${worksCount} 条带数据的已发布作品（至少 ${FEEDBACK_MIN_BUCKET_WORKS} 条）`);
    }
    if (observationDays < FEEDBACK_MIN_OBSERVATION_DAYS) {
      reasons.push(`观测期 ${observationDays} 天（至少 ${FEEDBACK_MIN_OBSERVATION_DAYS} 天）`);
    }
    const sufficient = worksCount >= FEEDBACK_MIN_BUCKET_WORKS && observationDays >= FEEDBACK_MIN_OBSERVATION_DAYS;

    const bucketViews = [...entry.buckets.values()]
      .map((bucket) => ({
        dimension: bucket.dimension,
        key: bucket.key,
        label:
          bucket.dimension === "template" && bucket.key !== "none"
            ? templates[bucket.key]?.name ?? bucket.label
            : bucket.label,
        works: bucket.works,
        likesAvg: average(bucket.likes, bucket.works),
        collectsAvg: average(bucket.collects, bucket.works),
        commentsAvg: average(bucket.comments, bucket.works),
        sharesAvg: average(bucket.shares, bucket.works),
        viewsAvg:
          bucket.viewsWorks > 0 ? average(bucket.views, bucket.viewsWorks) : null,
        sufficient: bucket.works >= FEEDBACK_MIN_BUCKET_WORKS,
      }))
      .sort(
        (a, b) =>
          DIMENSION_ORDER.indexOf(a.dimension) - DIMENSION_ORDER.indexOf(b.dimension) ||
          b.works - a.works ||
          a.label.localeCompare(b.label, "zh-CN"),
      );

    platformViews.push({
      platform,
      label: FEEDBACK_PLATFORM_LABEL[platform],
      works: worksCount,
      observationDays,
      sufficient,
      reason: reasons.length > 0 ? `样本不足：${reasons.join("；")}，不下结论` : null,
      buckets: bucketViews,
    });
  }

  return {
    windowDays,
    startDate,
    endDate,
    templates,
    platforms: platformViews,
    videos: buildVideoSummary(videoWorks, videoTemplates),
  };
}

function summaryText(summary: unknown): string {
  const text = JSON.stringify(summary);
  return text.length > MAX_SUMMARY_CHARS ? text.slice(0, MAX_SUMMARY_CHARS) : text;
}

function parseSummary(raw: string): FeedbackSummary {
  const fallback = (): FeedbackSummary => ({
    windowDays: FEEDBACK_DEFAULT_WINDOW_DAYS,
    startDate: "",
    endDate: "",
    templates: {},
    platforms: [],
    videos: [],
  });
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || !Array.isArray(parsed.platforms)) return fallback();
    return {
      windowDays:
        typeof parsed.windowDays === "number" ? parsed.windowDays : FEEDBACK_DEFAULT_WINDOW_DAYS,
      startDate: typeof parsed.startDate === "string" ? parsed.startDate : "",
      endDate: typeof parsed.endDate === "string" ? parsed.endDate : "",
      templates: isRecord(parsed.templates)
        ? (parsed.templates as FeedbackSummary["templates"])
        : {},
      platforms: (parsed.platforms as FeedbackPlatformView[])
        .filter((platform) => isRecord(platform))
        .map((platform) => ({
          ...platform,
          buckets: Array.isArray(platform.buckets) ? platform.buckets : [],
        })),
      videos: (Array.isArray(parsed.videos) ? (parsed.videos as VideoFeedbackPlatformView[]) : [])
        .filter((platform) => isRecord(platform))
        .map((platform) => ({
          ...platform,
          buckets: Array.isArray(platform.buckets) ? platform.buckets : [],
        })),
    };
  } catch {
    return fallback();
  }
}

function toRunView(row: typeof feedbackAnalysisRuns.$inferSelect): FeedbackRunView {
  return {
    id: row.id,
    runDate: row.runDate,
    trigger: row.trigger as FeedbackTrigger,
    status: row.status as FeedbackRunStatus,
    llmStatus: row.llmStatus as FeedbackLlmStatus,
    windowDays: row.windowDays,
    sampleCount: row.sampleCount,
    sufficientPlatforms: row.sufficientPlatforms,
    videoSampleCount: row.videoSampleCount,
    videoSufficientPlatforms: row.videoSufficientPlatforms,
    summary: parseSummary(row.summary),
    reason: row.reason,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

function toInsightView(row: typeof feedbackInsights.$inferSelect): FeedbackInsightView {
  return {
    id: row.id,
    runId: row.runId,
    kind: row.kind as FeedbackKind,
    platform: row.platform as FeedbackPlatform | FeedbackVideoPlatform,
    rank: row.rank,
    text: row.text,
    confidence: row.confidence as FeedbackConfidence,
    sampleCount: row.sampleCount,
    basis: parseStringArray(row.basis),
  };
}

export function latestFeedbackRun(
  db: AppDatabase,
  ownerSub: string,
): FeedbackRunView | null {
  const row = db
    .select()
    .from(feedbackAnalysisRuns)
    .where(eq(feedbackAnalysisRuns.ownerSub, ownerSub))
    .orderBy(desc(feedbackAnalysisRuns.finishedAt), desc(feedbackAnalysisRuns.id))
    .limit(1)
    .get();
  return row ? toRunView(row) : null;
}

export function listFeedbackInsights(
  db: AppDatabase,
  runId: string,
): FeedbackInsightView[] {
  return db
    .select()
    .from(feedbackInsights)
    .where(eq(feedbackInsights.runId, runId))
    .orderBy(feedbackInsights.rank, feedbackInsights.id)
    .all()
    .map(toInsightView);
}

function existingRun(
  db: AppDatabase,
  ownerSub: string,
  runDate: string,
): typeof feedbackAnalysisRuns.$inferSelect | null {
  return (
    db
      .select()
      .from(feedbackAnalysisRuns)
      .where(
        and(
          eq(feedbackAnalysisRuns.ownerSub, ownerSub),
          eq(feedbackAnalysisRuns.runDate, runDate),
        ),
      )
      .get() ?? null
  );
}

interface LlmSuggestion {
  kind: FeedbackKind;
  platform: FeedbackPlatform | FeedbackVideoPlatform;
  text: string;
  confidence: FeedbackConfidence;
  sampleCount: number;
  basis: string[];
}

function buildLlmPayload(summary: FeedbackSummary): string {
  const platforms = summary.platforms
    .filter((platform) => platform.sufficient)
    .map((platform) => ({
      kind: "article",
      platform: platform.platform,
      label: platform.label,
      works: platform.works,
      observationDays: platform.observationDays,
      buckets: platform.buckets
        .filter((bucket) => bucket.sufficient)
        .map((bucket) => ({
          dimension: bucket.dimension,
          dimensionLabel: FEEDBACK_DIMENSION_LABEL[bucket.dimension],
          key: bucket.key,
          label: bucket.label,
          works: bucket.works,
          likesAvg: bucket.likesAvg,
          collectsAvg: bucket.collectsAvg,
          commentsAvg: bucket.commentsAvg,
          sharesAvg: bucket.sharesAvg,
          viewsAvg: bucket.viewsAvg,
        })),
    }));

  const videos = summary.videos
    .filter((platform) => platform.sufficient)
    .map((platform) => ({
      kind: "video",
      platform: platform.platform,
      label: platform.label,
      works: platform.works,
      observationDays: platform.observationDays,
      buckets: platform.buckets
        .filter((bucket) => bucket.sufficient)
        .map((bucket) => ({
          dimension: bucket.dimension,
          dimensionLabel: FEEDBACK_VIDEO_DIMENSION_LABEL[bucket.dimension],
          key: bucket.key,
          label: bucket.label,
          works: bucket.works,
          viewsAvg: bucket.viewsAvg,
          likesAvg: bucket.likesAvg,
          commentsAvg: bucket.commentsAvg,
          sharesAvg: bucket.sharesAvg,
          collectsAvg: bucket.collectsAvg,
          completionRatePct:
            bucket.completionRateAvg === null
              ? null
              : Math.round(bucket.completionRateAvg * 1000) / 10,
        })),
    }));

  return [
    `统计窗口：${summary.startDate} 至 ${summary.endDate}，共 ${summary.windowDays} 天。`,
    "以下只保留达到样本门槛的桶（每桶至少 3 条作品，平台观测期至少 7 天）。",
    "图文与视频是两套口径，平台之间也不要混算；没有列出的平台 / 桶一律不下结论。",
    "图文统计（JSON）：",
    JSON.stringify(platforms),
    "视频统计（JSON）：",
    JSON.stringify(videos),
  ].join("\n");
}

function llmSystemPrompt(): string {
  return [
    "你是自媒体内容复盘助手。只根据给定统计表给建议，不编造数据，不引用没有列出的平台或桶。",
    "最多 5 条，按影响从大到小。每条必须可执行，并且明确是图文还是视频。",
    "图文建议针对结构模板、标题、段落组织、配图数量或发布时段；视频建议针对结构模板、钩子类型、时长档或发布时段。",
    "不要建议自动改模板、改评分、改发布流程，也不要承诺收益。",
    "只输出 JSON 数组，不要 Markdown 代码块，不要解释。",
    '每项字段：{"kind":"article|video","platform":"平台 id","text":"一句可执行建议","confidence":"high|medium|low","sampleCount":整数,"basis":["维度:分桶键"]}。',
    "图文平台：xiaohongshu|douyin|wechat_mp；视频平台：douyin|wechat_channels|xiaohongshu|bilibili。",
    "sampleCount 必须来自统计里该平台或所引用桶的实际作品数；不足 10 条不要标 high，不足 5 条只能标 low。",
  ].join("\n");
}

async function callFeedbackModel(
  config: LlmConfig,
  summary: FeedbackSummary,
  fetchImpl: typeof fetch,
): Promise<string> {
  const response = await fetchImpl(`${testBaseUrl(config.provider, config.baseUrl)}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: llmSystemPrompt() },
        { role: "user", content: buildLlmPayload(summary) },
      ],
      temperature: 0.3,
      max_tokens: MAX_LLM_TOKENS,
      stream: false,
    }),
    signal: AbortSignal.timeout(Math.min(config.timeoutMs, LLM_TIMEOUT_MS)),
  });
  if (!response.ok) {
    await response.text().catch(() => "");
    throw new Error(`模型服务返回 HTTP ${response.status}`);
  }
  const payload = (await response.json().catch(() => null)) as
    | { choices?: Array<{ message?: { content?: unknown } }> }
    | null;
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("模型没有返回内容");
  return content;
}

function parseSuggestionArray(raw: string): unknown[] {
  const text = raw.trim().replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) throw new Error("模型没有返回 JSON 数组");
  const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
  if (!Array.isArray(parsed)) throw new Error("模型返回的不是数组");
  return parsed;
}

function clampConfidence(
  confidence: unknown,
  sampleCount: number,
): FeedbackConfidence {
  const value =
    confidence === "high" || confidence === "medium" || confidence === "low"
      ? confidence
      : "low";
  if (sampleCount < 5) return "low";
  if (sampleCount < 10 && value === "high") return "medium";
  return value;
}

function validateSuggestions(
  raw: unknown[],
  summary: FeedbackSummary,
): LlmSuggestion[] {
  const article = new Map(
    summary.platforms
      .filter((platform) => platform.sufficient)
      .map((platform) => [platform.platform, platform.works] as const),
  );
  const video = new Map(
    summary.videos
      .filter((platform) => platform.sufficient)
      .map((platform) => [platform.platform, platform.works] as const),
  );
  const suggestions: LlmSuggestion[] = [];
  const seen = new Set<string>();

  const inferKind = (platform: string, rawKind: unknown): FeedbackKind | null => {
    if (rawKind === "article" || rawKind === "video") return rawKind;
    if (article.has(platform as FeedbackPlatform)) return "article";
    if (video.has(platform as FeedbackVideoPlatform)) return "video";
    return null;
  };

  for (const entry of raw) {
    if (suggestions.length >= FEEDBACK_MAX_INSIGHTS) break;
    if (!isRecord(entry)) continue;
    const platform = entry.platform;
    if (typeof platform !== "string") continue;
    const kind = inferKind(platform, entry.kind);
    if (!kind) continue;
    const platformWorks =
      kind === "article"
        ? article.get(platform as FeedbackPlatform)
        : video.get(platform as FeedbackVideoPlatform);
    if (platformWorks === undefined) continue;

    const text = typeof entry.text === "string" ? entry.text.replace(/\s+/g, " ").trim() : "";
    if (text.length < 4 || text.length > 300) continue;
    if (seen.has(`${kind}|${text}`)) continue;

    const rawCount = Number(entry.sampleCount);
    const sampleCount =
      Number.isInteger(rawCount) && rawCount > 0
        ? Math.min(rawCount, platformWorks)
        : platformWorks;
    if (sampleCount < FEEDBACK_MIN_BUCKET_WORKS) continue;

    const basis = Array.isArray(entry.basis)
      ? entry.basis
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.slice(0, 80))
          .slice(0, 10)
      : [];

    seen.add(`${kind}|${text}`);
    suggestions.push({
      kind,
      platform: platform as FeedbackPlatform | FeedbackVideoPlatform,
      text,
      confidence: clampConfidence(entry.confidence, sampleCount),
      sampleCount,
      basis,
    });
  }

  return suggestions;
}

async function generateSuggestions(
  db: AppDatabase,
  summary: FeedbackSummary,
  deps: FeedbackAnalyzeDeps | undefined,
): Promise<{
  status: FeedbackLlmStatus;
  reason: string | null;
  suggestions: LlmSuggestion[];
}> {
  const sufficientPlatforms = summary.platforms.filter((platform) => platform.sufficient);
  const sufficientVideos = summary.videos.filter((platform) => platform.sufficient);
  if (sufficientPlatforms.length === 0 && sufficientVideos.length === 0) {
    return { status: "skipped", reason: "没有平台达到样本门槛，不下结论", suggestions: [] };
  }

  let config = deps?.config;
  if (!config) {
    try {
      const resolved = resolveLlmConfigWithSource(db);
      if (resolved.source === "default") {
        return {
          status: "skipped",
          reason: "还没有配置可用的模型，本次只出统计表",
          suggestions: [],
        };
      }
      config = resolved.config;
    } catch {
      return {
        status: "skipped",
        reason: "读取模型配置失败，本次只出统计表",
        suggestions: [],
      };
    }
  }

  let parsed: unknown[];
  try {
    const raw = await callFeedbackModel(config, summary, deps?.fetchImpl ?? fetch);
    parsed = parseSuggestionArray(raw);
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : "模型归纳失败",
      suggestions: [],
    };
  }

  const suggestions = validateSuggestions(parsed, summary);
  if (suggestions.length === 0) {
    return {
      status: "failed",
      reason: "模型输出没有可用建议（平台、样本或文案不合格）",
      suggestions: [],
    };
  }
  return { status: "ok", reason: null, suggestions };
}

function writeRun(
  db: AppDatabase,
  actor: ActorContext,
  input: {
    runDate: string;
    trigger: FeedbackTrigger;
    status: FeedbackRunStatus;
    llmStatus: FeedbackLlmStatus;
    windowDays: number;
    sampleCount: number;
    sufficientPlatforms: number;
    videoSampleCount: number;
    videoSufficientPlatforms: number;
    summary: FeedbackSummary;
    reason: string | null;
    startedAt: string;
    finishedAt: string;
    suggestions: LlmSuggestion[];
  },
  existing: typeof feedbackAnalysisRuns.$inferSelect | null,
): string {
  const nowIso = input.finishedAt;
  const runId = existing?.id ?? ulid();
  const values = {
    id: runId,
    ownerSub: actor.sub,
    runDate: input.runDate,
    trigger: input.trigger,
    status: input.status,
    llmStatus: input.llmStatus,
    windowDays: input.windowDays,
    sampleCount: input.sampleCount,
    sufficientPlatforms: input.sufficientPlatforms,
    videoSampleCount: input.videoSampleCount,
    videoSufficientPlatforms: input.videoSufficientPlatforms,
    summary: summaryText(input.summary),
    reason: input.reason,
    startedAt: input.startedAt,
    finishedAt: nowIso,
    createdAt: existing?.createdAt ?? nowIso,
  };

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    if (existing) {
      database
        .update(feedbackAnalysisRuns)
        .set({
          trigger: values.trigger,
          status: values.status,
          llmStatus: values.llmStatus,
          windowDays: values.windowDays,
          sampleCount: values.sampleCount,
          sufficientPlatforms: values.sufficientPlatforms,
          videoSampleCount: values.videoSampleCount,
          videoSufficientPlatforms: values.videoSufficientPlatforms,
          summary: values.summary,
          reason: values.reason,
          startedAt: values.startedAt,
          finishedAt: values.finishedAt,
        })
        .where(eq(feedbackAnalysisRuns.id, runId))
        .run();
      database.delete(feedbackInsights).where(eq(feedbackInsights.runId, runId)).run();
    } else {
      database.insert(feedbackAnalysisRuns).values(values).run();
    }

    input.suggestions.forEach((suggestion, index) => {
      database
        .insert(feedbackInsights)
        .values({
          id: ulid(),
          runId,
          ownerSub: actor.sub,
          kind: suggestion.kind,
          platform: suggestion.platform,
          rank: index + 1,
          text: suggestion.text,
          confidence: suggestion.confidence,
          sampleCount: suggestion.sampleCount,
          basis: JSON.stringify(suggestion.basis),
          createdAt: nowIso,
        })
        .run();
    });

    writeAudit(database, {
      actor,
      action: "media.feedback.analyze",
      targetType: "feedback_analysis_run",
      targetId: runId,
      detail: {
        runDate: input.runDate,
        trigger: input.trigger,
        status: input.status,
        llmStatus: input.llmStatus,
        sampleCount: input.sampleCount,
        videoSampleCount: input.videoSampleCount,
        insights: input.suggestions.length,
      },
      createdAt: nowIso,
    });
  });

  return runId;
}

/**
 * 跑一次数据反馈分析。
 *
 * 同一天最多一行：如果当天已经有非 failed 的结果，直接返回它；
 * 只有上一次失败时才会在原行上重跑并替换建议。这样手动连点与每周任务
 * 不会产生重复记录。
 */
export async function runFeedbackAnalysis(
  db: AppDatabase,
  actor: ActorContext,
  options: FeedbackAnalyzeOptions = {},
): Promise<FeedbackRunView> {
  const now = options.now ?? new Date();
  const runDate = localDateKey(now);
  const windowDays = readWindowDays(options.windowDays);
  const trigger = options.trigger ?? "manual";

  const existing = existingRun(db, actor.sub, runDate);
  if (existing && existing.status !== "failed") {
    return toRunView(existing);
  }

  const startedAt = now.toISOString();
  const endDate = runDate;
  const startDate = shiftDateKey(endDate, -(windowDays - 1));
  const works = collectWorks(db, actor.sub, startDate, endDate);
  const videoData = collectVideoFeedbackWorks(db, actor.sub, startDate, endDate);
  const summary = buildSummary(
    db,
    actor.sub,
    works,
    videoData.works,
    videoData.templates,
    windowDays,
    startDate,
    endDate,
  );
  const sufficientPlatforms = summary.platforms.filter((platform) => platform.sufficient).length;
  const videoSufficientPlatforms = summary.videos.filter(
    (platform) => platform.sufficient,
  ).length;
  const totalSufficientPlatforms = sufficientPlatforms + videoSufficientPlatforms;

  let llmStatus: FeedbackLlmStatus = "skipped";
  let reason: string | null = null;
  let suggestions: LlmSuggestion[] = [];
  if (works.length === 0 && videoData.works.length === 0) {
    reason = "窗口内没有带数据的已发布作品，样本不足，不下结论";
  } else if (totalSufficientPlatforms === 0) {
    reason = "没有平台同时满足每桶 ≥3 条作品且观测 ≥7 天，样本不足，不下结论";
  } else {
    const generated = await generateSuggestions(db, summary, options.deps);
    llmStatus = generated.status;
    reason = generated.reason;
    suggestions = generated.suggestions;
    if (llmStatus === "failed") {
      reason = `建议生成失败，只出统计表：${generated.reason ?? "未知原因"}`;
    }
  }

  const status: FeedbackRunStatus =
    works.length === 0 && videoData.works.length === 0
      ? "insufficient"
      : totalSufficientPlatforms === 0
        ? "insufficient"
        : llmStatus === "failed"
          ? "partial"
          : "ok";

  const finishedAt = new Date().toISOString();
  const runId = writeRun(
    db,
    actor,
    {
      runDate,
      trigger,
      status,
      llmStatus,
      windowDays,
      sampleCount: works.length,
      sufficientPlatforms,
      videoSampleCount: videoData.works.length,
      videoSufficientPlatforms,
      summary,
      reason,
      startedAt,
      finishedAt,
      suggestions,
    },
    existing,
  );

  const row = db
    .select()
    .from(feedbackAnalysisRuns)
    .where(eq(feedbackAnalysisRuns.id, runId))
    .get();
  if (!row) throw new Error("数据反馈分析写入后读不到结果");
  return toRunView(row);
}

export function readFeedbackLastRun(db: AppDatabase): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, FEEDBACK_LAST_RUN_KEY))
    .get();
  return row?.value ?? null;
}

function claimFeedbackRun(
  db: AppDatabase,
  input: { date: string; nowIso: string; actorSub: string },
): void {
  const values = {
    key: FEEDBACK_LAST_RUN_KEY,
    valueEncrypted: input.date,
    updatedAt: input.nowIso,
    updatedBy: input.actorSub,
  };
  db.insert(settings)
    .values(values)
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: values.valueEncrypted,
        updatedAt: values.updatedAt,
        updatedBy: values.updatedBy,
      },
    })
    .run();
}

/**
 * 每周固定窗口该不该跑（纯函数，方便单测）。
 * `weekday` 用 1=周一 … 7=周日；本地日期已经跑过就不跑。
 */
export function shouldRunWeeklyFeedback(
  lastRun: string | null | undefined,
  now: Date,
  weekday: number = DEFAULT_FEEDBACK_WEEKDAY,
  time: string = DEFAULT_FEEDBACK_TIME,
): boolean {
  const targetWeekday = Number.isInteger(weekday) && weekday >= 1 && weekday <= 7
    ? weekday % 7
    : DEFAULT_FEEDBACK_WEEKDAY % 7;
  if (now.getDay() !== targetWeekday) return false;

  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  const hour = match ? Number(match[1]) : 6;
  const minute = match ? Number(match[2]) : 30;
  if (now.getHours() * 60 + now.getMinutes() < hour * 60 + minute) return false;

  const today = localDateKey(now);
  return typeof lastRun === "string" ? lastRun !== today : true;
}

/**
 * 运营循环的每周数据反馈任务。
 *
 * 不在窗口内或开关关闭时返回 null（不写库、不耗额度）；
 * 到了窗口才跑一次，成功 / 样本不足都记下当天已跑，失败下次轮询再试。
 */
export async function runWeeklyFeedbackTick(
  db: AppDatabase,
  actor: ActorContext,
  options: { now?: Date; deps?: FeedbackAnalyzeDeps } = {},
): Promise<FeedbackTickResult | null> {
  const now = options.now ?? new Date();
  const settingsView = readMediaSettings(db, actor.sub);
  if (!settingsView.feedbackAutoEnabled) return null;

  const lastRun = readFeedbackLastRun(db);
  if (
    !shouldRunWeeklyFeedback(
      lastRun,
      now,
      settingsView.feedbackWeekday,
      settingsView.feedbackTime,
    )
  ) {
    return null;
  }

  try {
    const run = await runFeedbackAnalysis(db, actor, {
      trigger: "weekly",
      now,
      deps: options.deps,
    });
    claimFeedbackRun(db, {
      date: run.runDate,
      nowIso: new Date().toISOString(),
      actorSub: actor.sub,
    });
    return {
      status:
        run.status === "failed" ? "failed" : run.status === "insufficient" ? "insufficient" : "ok",
      reason: run.reason,
      run,
    };
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : "数据反馈分析失败",
      run: null,
    };
  }
}
