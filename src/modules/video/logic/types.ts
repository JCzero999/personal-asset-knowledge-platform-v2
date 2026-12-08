import type {
  VideoDraftStatus,
  VideoJobStatus,
  VideoMaterialKind,
  VideoPlatformId,
  VideoRenderStatus,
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

export type VideoTtsEngine = "edge-tts" | "sapi";

export interface VideoRenderSegmentReport {
  index: number;
  engine: VideoTtsEngine;
  plannedSec: number;
  durationSec: number;
  driftSec: number;
}

export interface VideoRenderShotReport {
  shot: number;
  /** episode-visual = 知识包视觉图；recording = 本地录屏；placeholder = 渐变占位。 */
  source: "episode-visual" | "recording" | "placeholder";
  image: string | null;
  durationSec: number;
  frames: number;
}

/** 本地成片合成的结果摘要（ADR-103）；写进 video_jobs.render_report_json。 */
export interface VideoRenderReport {
  version: 1;
  ffmpeg: string;
  ttsEngine: VideoTtsEngine | "mixed";
  ttsVoice: string | null;
  segments: VideoRenderSegmentReport[];
  sync: {
    /** audio = 以实测音频为准重排字幕；script = 脚本时间码与音频差 ≤ 0.5 秒。 */
    mode: "audio" | "script";
    maxDriftSec: number;
    retimed: boolean;
  };
  shots: VideoRenderShotReport[];
  placeholders: number;
  subtitleCount: number;
  warnings: string[];
  files: {
    final: string;
    video: string;
    audio: string;
    subtitles: string;
  };
  output: {
    bytes: number;
    durationSec: number;
    width: number;
    height: number;
    fps: number;
  };
  startedAt: string;
  finishedAt: string;
}

export interface VideoJobTemplateRef {
  id: string;
  name: string;
  version: number;
  platform: string;
  kind: string;
}

export interface VideoJobView {
  id: string;
  sourceKind: VideoSourceKind;
  sourceId: string;
  platform: VideoPlatformId;
  structureTemplateIds: string[];
  /** 所用结构模板的名称与版本；已删除 / 找不到时为空数组。 */
  structureTemplates: VideoJobTemplateRef[];
  title: string;
  status: VideoJobStatus;
  /** 从脚本时间码推导的预计时长；没有脚本时为 null。 */
  durationSec: number | null;
  script: VideoScriptPayload | null;
  storyboard: VideoStoryboardPayload | null;
  qa: VideoQaPayload;
  exportPath: string | null;
  /** 成片路径：人工上传 / 剪映登记，或本地合成产物（ADR-103）。 */
  finalVideoPath: string | null;
  /** 本地合成状态与最近一次结果；none 表示还没跑过。 */
  renderStatus: VideoRenderStatus;
  renderStartedAt: string | null;
  renderFinishedAt: string | null;
  /** 实测成片时长、宽高；没合成成功时为空。 */
  renderDurationSec: number | null;
  renderWidth: number | null;
  renderHeight: number | null;
  /** 合成进度或最后完成的一步；失败时保留失败前的进度。 */
  renderNote: string | null;
  renderError: string | null;
  renderReport: VideoRenderReport | null;
  /** 合成时选用的本地录屏素材 id（ADR-104）。 */
  renderRecordingIds: string[];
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
