/**
 * 选题雷达的对外形状（ADR-083）。页面、接口与模块共用，不带数据库依赖。
 *
 * 只有公开列表页能看到的信号：标题、公开链接、热度 / 点赞 / 排名等 JSON、
 * ≤120 字摘要。没有正文全文、没有作者或账号。
 */

export const RADAR_PLATFORMS = [
  "xiaohongshu",
  "wechat_mp",
  "douyin",
  "bilibili",
  "wechat_channels",
] as const;

export type RadarPlatform = (typeof RADAR_PLATFORMS)[number];

export const RADAR_PLATFORM_LABEL: Record<RadarPlatform, string> = {
  xiaohongshu: "小红书",
  wechat_mp: "公众号",
  douyin: "抖音",
  bilibili: "B站",
  wechat_channels: "视频号",
};

export const RADAR_CANDIDATE_STATUSES = [
  "pending",
  "approved",
  "dismissed",
  "promoted",
] as const;

export type RadarCandidateStatus = (typeof RADAR_CANDIDATE_STATUSES)[number];

export const RADAR_CANDIDATE_STATUS_LABEL: Record<RadarCandidateStatus, string> = {
  pending: "待审核",
  approved: "已通过",
  dismissed: "已忽略",
  promoted: "已进需求",
};

export interface RadarCandidateView {
  id: string;
  platform: RadarPlatform;
  title: string;
  url: string;
  signals: Record<string, string | number>;
  summary: string;
  firstSeenAt: string;
  status: RadarCandidateStatus;
  promotedTopicId: string | null;
}

export interface RadarCandidateCounts {
  pending: number;
  approved: number;
  dismissed: number;
  promoted: number;
}

export interface RadarSettingsView {
  ownerSub: string;
  enabled: boolean;
  sources: Record<RadarPlatform, boolean>;
  /** 领域关键词；空数组表示退回 v1 的首页 / 热点 feed（ADR-086）。 */
  keywords: string[];
  updatedAt: string | null;
}

export interface RadarCollectPlatformReport {
  platform: RadarPlatform;
  status: "ok" | "skipped" | "failed";
  /** 这一轮命中的搜索关键词；用 feed 时为 null。 */
  keyword?: string | null;
  candidatesFound: number;
  filtered: number;
  inserted: number;
  duplicates: number;
  reason: string | null;
}

export interface RadarCollectReport {
  at: string;
  trigger: "schedule" | "manual";
  batchId: string;
  inserted: number;
  duplicates: number;
  filtered: number;
  platforms: RadarCollectPlatformReport[];
}

export interface RadarRunView {
  id: string;
  platform: RadarPlatform;
  status: "ok" | "skipped" | "failed";
  candidatesFound: number;
  filtered: number;
  inserted: number;
  duplicates: number;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

export function isRadarPlatform(value: unknown): value is RadarPlatform {
  return typeof value === "string" && (RADAR_PLATFORMS as readonly string[]).includes(value);
}

/** 给页面和日志用的一句话。不包含题目正文。 */
export function describeRadarReport(report: RadarCollectReport): string {
  const parts = report.platforms.map((item) => {
    const name = `${RADAR_PLATFORM_LABEL[item.platform]}${item.keyword ? `「${item.keyword}」` : ""}`;
    if (item.status === "skipped") return `${name}跳过${item.reason ? `（${item.reason}）` : ""}`;
    if (item.status === "failed") return `${name}失败${item.reason ? `（${item.reason}）` : ""}`;
    return `${name}新增 ${item.inserted}，重复 ${item.duplicates}${item.filtered > 0 ? `，过滤 ${item.filtered}` : ""}`;
  });
  return `新增 ${report.inserted} 条。${parts.join("；")}`;
}
