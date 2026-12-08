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

export const VIDEO_JOB_STATUSES = ["draft", "reviewed", "exported"] as const;
export type VideoJobStatus = (typeof VIDEO_JOB_STATUSES)[number];

export const VIDEO_JOB_STATUS_LABEL: Record<VideoJobStatus, string> = {
  draft: "草稿",
  reviewed: "已审",
  exported: "已导出",
};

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
