/**
 * 自媒体运营的展示层取值（ADR-068）。
 *
 * 这里只放页面、接口和模块共用的字面量与中文标签，不碰数据库。
 * 平台能力、字数限制等规则在 `src/modules/media/logic/platforms.ts`。
 */

export const MEDIA_PLATFORM_IDS = [
  "xiaohongshu",
  "wechat_mp",
  "douyin",
  "wechat_channels",
] as const;

export type MediaPlatformId = (typeof MEDIA_PLATFORM_IDS)[number];

export const MEDIA_PLATFORM_LABEL: Record<MediaPlatformId, string> = {
  xiaohongshu: "小红书",
  wechat_mp: "公众号",
  douyin: "抖音",
  wechat_channels: "视频号",
};

export const MEDIA_CONTENT_KINDS = ["image-text", "video"] as const;
export type MediaContentKind = (typeof MEDIA_CONTENT_KINDS)[number];

export const MEDIA_CONTENT_KIND_LABEL: Record<MediaContentKind, string> = {
  "image-text": "图文",
  video: "视频",
};

export const MEDIA_SOURCE_KINDS = ["asset", "pack", "free"] as const;
export type MediaSourceKind = (typeof MEDIA_SOURCE_KINDS)[number];

export const MEDIA_EPISODE_STATUSES = [
  "draft",
  "ready",
  "scheduled",
  "publishing",
  "published",
  "partial",
  "failed",
  "paused",
] as const;

export type MediaEpisodeStatus = (typeof MEDIA_EPISODE_STATUSES)[number];

export const MEDIA_EPISODE_STATUS_LABEL: Record<MediaEpisodeStatus, string> = {
  draft: "草稿",
  ready: "待发布",
  scheduled: "已排期",
  publishing: "发布中",
  published: "已发布",
  partial: "部分完成",
  failed: "失败",
  paused: "已暂停",
};

export const MEDIA_COPY_STATUSES = [
  "draft",
  "queued",
  "publishing",
  "published",
  "manual",
  "failed",
  "paused",
] as const;

export type MediaCopyStatus = (typeof MEDIA_COPY_STATUSES)[number];

export const MEDIA_COPY_STATUS_LABEL: Record<MediaCopyStatus, string> = {
  draft: "文案已备",
  queued: "排队中",
  publishing: "发布中",
  published: "已发布",
  manual: "等你点发布",
  failed: "失败",
  paused: "已暂停",
};

export const MEDIA_LEAD_CHANNELS = [
  "xiaohongshu",
  "wechat_mp",
  "douyin",
  "wechat_channels",
  "other",
] as const;

export type MediaLeadChannel = (typeof MEDIA_LEAD_CHANNELS)[number];

export const MEDIA_LEAD_CHANNEL_LABEL: Record<MediaLeadChannel, string> = {
  xiaohongshu: "小红书",
  wechat_mp: "公众号",
  douyin: "抖音",
  wechat_channels: "视频号",
  other: "其他",
};

export const MEDIA_LEAD_STATUSES = ["pending", "converted", "ignored"] as const;
export type MediaLeadStatus = (typeof MEDIA_LEAD_STATUSES)[number];

export const MEDIA_LEAD_STATUS_LABEL: Record<MediaLeadStatus, string> = {
  pending: "待处理",
  converted: "已进需求",
  ignored: "已忽略",
};

export const MEDIA_PUBLISH_MODES = ["manual", "auto"] as const;
export type MediaPublishMode = (typeof MEDIA_PUBLISH_MODES)[number];

export const MEDIA_PUBLISH_MODE_LABEL: Record<MediaPublishMode, string> = {
  manual: "平台准备，你点发布",
  auto: "到点自动发布",
};

export function isMediaPlatformId(value: unknown): value is MediaPlatformId {
  return (
    typeof value === "string" &&
    (MEDIA_PLATFORM_IDS as readonly string[]).includes(value)
  );
}

export function isMediaLeadChannel(value: unknown): value is MediaLeadChannel {
  return (
    typeof value === "string" &&
    (MEDIA_LEAD_CHANNELS as readonly string[]).includes(value)
  );
}

export function isMediaPublishMode(value: unknown): value is MediaPublishMode {
  return (
    typeof value === "string" &&
    (MEDIA_PUBLISH_MODES as readonly string[]).includes(value)
  );
}

/** 供页面展示：没发布的平台不显示空链接。 */
export function copyStatusLabel(status: string): string {
  return MEDIA_COPY_STATUS_LABEL[status as MediaCopyStatus] ?? status;
}
