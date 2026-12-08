/**
 * 内容抓取的对外形状（ADR-107）。页面、接口与模块共用，不带数据库依赖。
 *
 * 只描述公开页面能看到的字段；不含 Cookie、登录态、HTML 或账号编号。
 */

export const CAPTURE_PLATFORMS = [
  "wechat_mp",
  "bilibili",
  "xiaohongshu",
  "douyin",
  "wechat_channels",
] as const;

export type CapturePlatform = (typeof CAPTURE_PLATFORMS)[number];

export const CAPTURE_PLATFORM_LABEL: Record<CapturePlatform, string> = {
  wechat_mp: "公众号",
  bilibili: "B站",
  xiaohongshu: "小红书",
  douyin: "抖音",
  wechat_channels: "视频号",
};

export function isCapturePlatform(value: unknown): value is CapturePlatform {
  return (
    typeof value === "string" &&
    (CAPTURE_PLATFORMS as readonly string[]).includes(value)
  );
}

export const CAPTURE_SOURCE_TYPES = ["search", "url", "radar"] as const;
export type CaptureSourceType = (typeof CAPTURE_SOURCE_TYPES)[number];

export const CAPTURE_SOURCE_LABEL: Record<CaptureSourceType, string> = {
  search: "关键词",
  url: "链接",
  radar: "雷达",
};

export const CAPTURE_STATUSES = [
  "candidate",
  "draft",
  "used",
  "archived",
] as const;
export type CaptureStatus = (typeof CAPTURE_STATUSES)[number];

export const CAPTURE_STATUS_LABEL: Record<CaptureStatus, string> = {
  candidate: "待处理",
  draft: "已转草稿",
  used: "已使用",
  archived: "已归档",
};

export const CAPTURE_RUN_STATUSES = ["ok", "partial", "skipped", "failed"] as const;
export type CaptureRunStatus = (typeof CAPTURE_RUN_STATUSES)[number];

export const CAPTURE_RUN_STATUS_LABEL: Record<CaptureRunStatus, string> = {
  ok: "成功",
  partial: "部分成功",
  skipped: "跳过",
  failed: "失败",
};

/**
 * 每个平台在 v1 的能力边界。
 *
 * - `search`：按关键词自动搜索并抓取列表；
 * - `url`：用户主动粘贴单篇链接后读取。
 *
 * 公众号 robots.txt 是 `Disallow: /`，所以不做自动搜索，也不每日抓；
 * 只接受用户主动粘贴的单篇链接，等价于在浏览器里打开一次。
 * 小红书 / 抖音 / 视频号的公开页需要登录或强风控，v1 如实降级。
 */
export interface CapturePlatformPolicy {
  label: string;
  search: boolean;
  url: boolean;
  note: string;
}

export const CAPTURE_PLATFORM_POLICY: Record<CapturePlatform, CapturePlatformPolicy> = {
  wechat_mp: {
    label: "公众号",
    search: false,
    url: true,
    note: "没有公开搜索接口，也不做自动搜索 / 每日抓取；只接受你粘贴的单篇链接，由本机 ego 浏览器在真实登录态下正常打开。桥接未启动、未登录或页面失效时如实跳过。",
  },
  bilibili: {
    label: "B站",
    search: true,
    url: true,
    note: "视频公开元数据可用；专栏接口常返回 -352，v1 不绕风控。只读公开搜索结果页，不下载视频、不登录。",
  },
  xiaohongshu: {
    label: "小红书",
    search: false,
    url: false,
    note: "公开页需要登录态与签名参数，v1 不读；已有雷达只采公开列表信号。",
  },
  douyin: {
    label: "抖音",
    search: false,
    url: false,
    note: "公开页依赖登录态与风控，v1 不读；已有雷达与作品数据走各自链路。",
  },
  wechat_channels: {
    label: "视频号",
    search: false,
    url: false,
    note: "没有公开网页入口，v1 不读。",
  },
};

export interface ContentItemView {
  id: string;
  platform: CapturePlatform;
  platformLabel: string;
  url: string;
  title: string;
  author: string | null;
  publishedAt: string | null;
  summary: string;
  category: string | null;
  tags: string[];
  sourceType: CaptureSourceType;
  sourceLabel: string;
  status: CaptureStatus;
  statusLabel: string;
  /** 抓取通道：`ego` 表示由本机 ego 浏览器打开读取；其它来源为 null。 */
  via: string | null;
  failReason: string | null;
  fetchedAt: string;
  occurredAt: string;
  draftObjectId: string | null;
  generatedPackId: string | null;
  demandTopicId: string | null;
  convertedAt: string | null;
}

export interface ContentFetchRunView {
  id: string;
  platform: CapturePlatform;
  platformLabel: string;
  mode: "keyword" | "url";
  sourceType: CaptureSourceType;
  keyword: string | null;
  url: string | null;
  status: CaptureRunStatus;
  statusLabel: string;
  fetched: number;
  inserted: number;
  duplicates: number;
  failed: number;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
}

export interface ContentFetchSummary {
  total: number;
  candidate: number;
  draft: number;
  used: number;
  archived: number;
  todayFetched: number;
  lastFetchedAt: string | null;
}

export interface ContentFetchReport {
  at: string;
  platform: CapturePlatform;
  mode: "keyword" | "url";
  status: CaptureRunStatus;
  fetched: number;
  inserted: number;
  duplicates: number;
  failed: number;
  reason: string | null;
  runId: string;
}

export interface ContentConvertReport {
  itemId: string;
  demandTopicId: string;
  generatedPackId: string;
  objectId: string | null;
  title: string;
  alreadyConverted: boolean;
}

export function describeContentFetchReport(report: ContentFetchReport): string {
  if (report.status === "skipped") {
    return `跳过：${report.reason ?? "没有抓取"}`;
  }
  if (report.status === "failed") {
    return `抓取失败：${report.reason ?? "页面不可用"}`;
  }
  const parts = [
    `抓到 ${report.fetched} 条`,
    `新增 ${report.inserted}`,
    `重复 ${report.duplicates}`,
  ];
  if (report.failed > 0) parts.push(`失败 ${report.failed}`);
  if (report.status === "partial" && report.reason) parts.push(report.reason);
  return parts.join("，");
}

/** 标题预览：列表里不展开正文，只给一小段摘要。 */
export function contentItemExcerpt(item: ContentItemView, max = 90): string {
  const text = item.summary.trim() || "";
  if (!text) return "";
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max).join("")}…`;
}
