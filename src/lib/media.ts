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

/**
 * 内容发散度（ADR-119）。
 *
 * - faithful：忠实整理。不调用模型，只做去 Markdown 记号与排版；
 * - polish：轻度润色。保留原稿全部句子 / 段落 / 观点，只改错别字与明显不通顺；
 * - creative：发散创作。沿用原有「去 AI 味」模型改写。
 *
 * 知识型内容默认 faithful；发布记录持久化实际使用的档位。
 */
export const MEDIA_DIVERGENCES = ["faithful", "polish", "creative"] as const;
export type MediaDivergence = (typeof MEDIA_DIVERGENCES)[number];

export const MEDIA_DIVERGENCE_LABEL: Record<MediaDivergence, string> = {
  faithful: "忠实整理",
  polish: "轻度润色",
  creative: "发散创作",
};

export const MEDIA_DIVERGENCE_HINT: Record<MediaDivergence, string> = {
  faithful: "不改写原文，不增删观点与段落，只做排版和标题微调。知识型内容选这个。",
  polish: "保留原文全部要点与顺序，只修错别字、标点和明显不通顺的句子。",
  creative: "允许换说法、调整段落节奏；仍不编造原稿没有的数字、案例或经历。",
};

export function isMediaDivergence(value: unknown): value is MediaDivergence {
  return (
    typeof value === "string" &&
    (MEDIA_DIVERGENCES as readonly string[]).includes(value)
  );
}

export const MEDIA_PUBLISH_MODES = ["manual", "auto"] as const;
export type MediaPublishMode = (typeof MEDIA_PUBLISH_MODES)[number];

export const MEDIA_PUBLISH_MODE_LABEL: Record<MediaPublishMode, string> = {
  manual: "平台准备草稿，你点发布",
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
