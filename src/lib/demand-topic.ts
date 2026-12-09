/**
 * 需求主题的对外形状。页面和接口共用这一份，不带数据库依赖。
 *
 * 这里只有题目和来源说明。没有评论者、作者、头像或原始响应。
 */

export const DEMAND_CHANNELS = [
  "manual",
  "douyin",
  "x",
  "lead",
  "xiaohongshu",
  "wechat_mp",
  "bilibili",
  "wechat_channels",
  "aihot",
] as const;
export const DEMAND_STATUSES = ["pending", "approved", "rejected"] as const;

export type DemandChannel = (typeof DEMAND_CHANNELS)[number];
export type DemandStatus = (typeof DEMAND_STATUSES)[number];
export type DemandListFilter = DemandStatus | "all";

export const DEMAND_CHANNEL_LABEL: Record<DemandChannel, string> = {
  manual: "自己写的",
  douyin: "抖音",
  x: "X",
  lead: "线索",
  xiaohongshu: "小红书",
  wechat_mp: "公众号",
  bilibili: "B站",
  wechat_channels: "视频号",
  aihot: "AI 热点",
};

export const DEMAND_STATUS_LABEL: Record<DemandStatus, string> = {
  pending: "待审核",
  approved: "已通过",
  rejected: "已拒绝",
};

export interface DemandTopicView {
  id: string;
  topicText: string;
  channel: DemandChannel;
  sourceUrl: string | null;
  sourceTopicId: string | null;
  status: DemandStatus;
  collectedAt: string;
  reviewedAt: string | null;
  /** 点审核的登录身份；未审核为 null。只读展示，不是评论者。 */
  reviewedBy: string | null;
}

export interface DemandTopicCounts {
  pending: number;
  approved: number;
  rejected: number;
}

export interface DemandChannelReport {
  channel: "douyin" | "x";
  status: "ok" | "skipped" | "failed";
  inserted: number;
  duplicates: number;
  reason: string | null;
}

export interface DemandCollectReport {
  at: string;
  trigger: "schedule" | "manual";
  inserted: number;
  duplicates: number;
  channels: DemandChannelReport[];
}

export function isDemandListFilter(value: string): value is DemandListFilter {
  return value === "all" || (DEMAND_STATUSES as readonly string[]).includes(value);
}

/** 给页面和日志用的一句话。不包含题目正文，避免把长列表再刷一遍。 */
export function describeDemandReport(report: DemandCollectReport): string {
  const parts = report.channels.map((item) => {
    const name = DEMAND_CHANNEL_LABEL[item.channel];
    if (item.status === "skipped") return `${name}跳过${item.reason ? `（${item.reason}）` : ""}`;
    if (item.status === "failed") return `${name}失败${item.reason ? `（${item.reason}）` : ""}`;
    return `${name}新增 ${item.inserted}，重复 ${item.duplicates}`;
  });
  return `新增 ${report.inserted} 条。${parts.join("；")}`;
}
