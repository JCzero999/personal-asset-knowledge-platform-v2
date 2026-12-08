import type {
  VideoDraftStatus,
  VideoJobStatus,
  VideoMaterialKind,
  VideoPlatformId,
  VideoSourceKind,
} from "@/lib/video";

import type { VideoMetricCollectRunView, VideoMetricView } from "./metrics";

/**
 * 视频工位的数据形状（ADR-099）。
 *
 * 这里只描述落库 JSON 与页面读取的类型，不碰数据库、不发请求。
 */

export interface VideoScriptSegment {
  index: number;
  section: string;
  line: string;
  /** 从 0 开始的秒数；页面与 SRT 共用同一份时间码。 */
  startSec: number;
  endSec: number;
  start: string;
  end: string;
}

export interface VideoSubtitleLine {
  index: number;
  text: string;
  startSec: number;
  endSec: number;
  start: string;
  end: string;
}

export interface VideoScriptPayload {
  version: 1;
  sourceTitle: string;
  titleCandidates: string[];
  hook3s: string;
  segments: VideoScriptSegment[];
  subtitles: VideoSubtitleLine[];
  coverText: string;
  hashtags: string[];
  estimatedDurationSec: number;
  structureTemplateIds: string[];
  model: string;
  generatedAt: string;
}

export interface VideoStoryboardShot {
  shot: number;
  durationSec: number;
  visual: string;
  material: string;
}

export interface VideoMaterialItem {
  id: string;
  kind: VideoMaterialKind;
  label: string;
  /** 素材包内的相对路径，当前只是占位，文件未生成。 */
  path: string;
  placeholder: true;
  note: string | null;
}

export interface VideoStoryboardPayload {
  version: 1;
  shots: VideoStoryboardShot[];
  materials: VideoMaterialItem[];
}

export type VideoQaStatus = "ok" | "failed" | "pending";

export type VideoQaCheckStatus = "pass" | "warn" | "fail";

export interface VideoQaCheck {
  id: string;
  label: string;
  status: VideoQaCheckStatus;
  /** 可读结论；失败时写清楚哪一条、什么值、超过多少。 */
  detail: string;
}

export interface VideoQaOverride {
  reason: string;
  at: string;
}

/** 第二期质检结果；与「生成是否成功」的 status 分开存。 */
export interface VideoQaReview {
  version: 1;
  status: "pending" | "passed" | "failed";
  platform: VideoPlatformId;
  checks: VideoQaCheck[];
  runAt: string | null;
  /** QA 失败后人工覆盖的理由与时间；没覆盖为 null。 */
  override: VideoQaOverride | null;
}

export interface VideoQaPayload {
  version: 1;
  status: VideoQaStatus;
  reason: string | null;
  model: string | null;
  checks: string[];
  warnings: string[];
  structureTemplateIds: string[];
  generatedAt: string | null;
  review: VideoQaReview;
}

export interface VideoJobView {
  id: string;
  sourceKind: VideoSourceKind;
  sourceId: string;
  platform: VideoPlatformId;
  structureTemplateIds: string[];
  title: string;
  status: VideoJobStatus;
  /** 从脚本时间码推导的预计时长；没有脚本时为 null。 */
  durationSec: number | null;
  script: VideoScriptPayload | null;
  storyboard: VideoStoryboardPayload | null;
  qa: VideoQaPayload;
  exportPath: string | null;
  /** 人工从剪映导出的成片路径（仓库相对路径或本机绝对路径）。 */
  finalVideoPath: string | null;
  draftStatus: VideoDraftStatus;
  draftUrl: string | null;
  draftUploadedAt: string | null;
  draftNote: string | null;
  /** 人工登记的平台发布信息；未发布时三者为空（ADR-101）。 */
  publishedAt: string | null;
  publishedTitle: string | null;
  externalUrl: string | null;
  /** 最新一条视频数据；还没采到时为空。 */
  latestMetric: VideoMetricView | null;
  /** 最近一次采集尝试；用于显示 skipped / failed 原因。 */
  lastCollect: VideoMetricCollectRunView | null;
  createdAt: string;
  updatedAt: string;
}

export interface VideoSourceOption {
  id: string;
  label: string;
  detail: string;
}

export interface VideoSourceOptions {
  packs: VideoSourceOption[];
  demands: VideoSourceOption[];
}

export function emptyQaReview(platform: VideoPlatformId): VideoQaReview {
  return {
    version: 1,
    status: "pending",
    platform,
    checks: [],
    runAt: null,
    override: null,
  };
}

export function emptyQaPayload(platform: VideoPlatformId = "douyin"): VideoQaPayload {
  return {
    version: 1,
    status: "pending",
    reason: null,
    model: null,
    checks: [],
    warnings: [],
    structureTemplateIds: [],
    generatedAt: null,
    review: emptyQaReview(platform),
  };
}
