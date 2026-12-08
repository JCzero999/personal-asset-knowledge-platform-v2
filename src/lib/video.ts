/**
 * 自媒体视频工位的展示层取值（ADR-099）。
 *
 * 这里只放页面、接口和模块共用的字面量与中文标签，不碰数据库。
 * 视频脚本、分镜与素材的类型在 `src/modules/video/logic/types.ts`。
 */

export const VIDEO_PLATFORM_IDS = [
  "douyin",
  "wechat_channels",
  "xiaohongshu",
  "bilibili",
] as const;

export type VideoPlatformId = (typeof VIDEO_PLATFORM_IDS)[number];

export const VIDEO_PLATFORM_LABEL: Record<VideoPlatformId, string> = {
  douyin: "抖音",
  wechat_channels: "视频号",
  xiaohongshu: "小红书",
  bilibili: "B站",
};

export const VIDEO_SOURCE_KINDS = ["pack", "demand"] as const;
export type VideoSourceKind = (typeof VIDEO_SOURCE_KINDS)[number];

export const VIDEO_SOURCE_KIND_LABEL: Record<VideoSourceKind, string> = {
  pack: "生成知识包",
  demand: "已通过需求",
};

export const VIDEO_JOB_STATUSES = [
  "draft",
  "qa_passed",
  "qa_failed",
  "reviewed",
  "exported",
] as const;
export type VideoJobStatus = (typeof VIDEO_JOB_STATUSES)[number];

export const VIDEO_JOB_STATUS_LABEL: Record<VideoJobStatus, string> = {
  draft: "草稿",
  qa_passed: "质检通过",
  qa_failed: "质检未通过",
  reviewed: "已审",
  exported: "已导出",
};

/** 本地成片合成状态（ADR-103）；none 表示还没跑过合成。 */
export const VIDEO_RENDER_STATUSES = [
  "none",
  "rendering",
  "ready",
  "failed",
] as const;
export type VideoRenderStatus = (typeof VIDEO_RENDER_STATUSES)[number];

export const VIDEO_RENDER_STATUS_LABEL: Record<VideoRenderStatus, string> = {
  none: "未合成",
  rendering: "合成中",
  ready: "已合成",
  failed: "合成失败",
};

export function isVideoRenderStatus(value: unknown): value is VideoRenderStatus {
  return (
    typeof value === "string" &&
    (VIDEO_RENDER_STATUSES as readonly string[]).includes(value)
  );
}

/** 草稿箱上传状态；none 表示还没传过。 */
export const VIDEO_DRAFT_STATUSES = [
  "none",
  "uploading",
  "uploaded",
  "manual",
  "failed",
  "skipped",
] as const;
export type VideoDraftStatus = (typeof VIDEO_DRAFT_STATUSES)[number];

export const VIDEO_DRAFT_STATUS_LABEL: Record<VideoDraftStatus, string> = {
  none: "未上传",
  uploading: "上传中",
  uploaded: "已存草稿",
  manual: "已填写，停在发布前",
  failed: "上传失败",
  skipped: "跳过",
};

export function isVideoDraftStatus(value: unknown): value is VideoDraftStatus {
  return (
    typeof value === "string" &&
    (VIDEO_DRAFT_STATUSES as readonly string[]).includes(value)
  );
}

export const VIDEO_MATERIAL_KINDS = [
  "image",
  "video",
  "tts",
  "bgm",
  "other",
] as const;

export type VideoMaterialKind = (typeof VIDEO_MATERIAL_KINDS)[number];

export const VIDEO_MATERIAL_KIND_LABEL: Record<VideoMaterialKind, string> = {
  image: "图片",
  video: "视频",
  tts: "TTS 配音",
  bgm: "背景音乐",
  other: "其他",
};

/** 视频工位里可选的平台；结构模板库的视频平台用同一组。 */
export const VIDEO_STRUCTURE_PLATFORMS = VIDEO_PLATFORM_IDS;

export function isVideoPlatformId(value: unknown): value is VideoPlatformId {
  return (
    typeof value === "string" &&
    (VIDEO_PLATFORM_IDS as readonly string[]).includes(value)
  );
}

export function isVideoSourceKind(value: unknown): value is VideoSourceKind {
  return (
    typeof value === "string" &&
    (VIDEO_SOURCE_KINDS as readonly string[]).includes(value)
  );
}

export function isVideoJobStatus(value: unknown): value is VideoJobStatus {
  return (
    typeof value === "string" &&
    (VIDEO_JOB_STATUSES as readonly string[]).includes(value)
  );
}

export function isVideoMaterialKind(value: unknown): value is VideoMaterialKind {
  return (
    typeof value === "string" &&
    (VIDEO_MATERIAL_KINDS as readonly string[]).includes(value)
  );
}
