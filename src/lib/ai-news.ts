/**
 * AIHOT 热点与精选的对外形状（ADR-102）。页面、接口与模块共用，不带数据库依赖。
 *
 * 只有公开接口能看到的字段：标题、原文 / 站内链接、来源站点、分类、
 * 发布时间、AIHOT 评分与热榜名次 / 信号数。没有正文全文、图片或作者账号。
 */

export const AI_NEWS_CATEGORIES = [
  "ai-models",
  "ai-products",
  "industry",
  "paper",
  "tip",
  "opinion",
  "other",
] as const;

export type AiNewsCategory = (typeof AI_NEWS_CATEGORIES)[number];

export const AI_NEWS_CATEGORY_LABEL: Record<AiNewsCategory, string> = {
  "ai-models": "模型",
  "ai-products": "产品",
  industry: "行业",
  paper: "论文",
  tip: "教程",
  opinion: "观点",
  other: "其他",
};

/** 顶部与列表里的展示顺序，与 AIHOT 站点分类顺序一致。 */
export const AI_NEWS_CATEGORY_ORDER: readonly AiNewsCategory[] = AI_NEWS_CATEGORIES;

export const AI_NEWS_SITE_URL = "https://aihot.news/";

export function isAiNewsCategory(value: unknown): value is AiNewsCategory {
  return typeof value === "string" && (AI_NEWS_CATEGORIES as readonly string[]).includes(value);
}

/** 未知 slug 原样保留，展示时回退到「其他」以外的可读标签。 */
export function aiNewsCategoryLabel(category: string | null | undefined): string {
  if (!category) return AI_NEWS_CATEGORY_LABEL.other;
  if (isAiNewsCategory(category)) return AI_NEWS_CATEGORY_LABEL[category];
  return category;
}

export interface AiNewsItemView {
  id: string;
  externalId: string | null;
  title: string;
  url: string;
  aihotUrl: string;
  storyUrl: string | null;
  summary: string;
  sourceName: string | null;
  category: string;
  categoryLabel: string;
  categoryInferred: boolean;
  score: number | null;
  hotRank: number | null;
  hotSignalCount: number | null;
  hotSourceCount: number | null;
  isSelected: boolean;
  isHot: boolean;
  publishedAt: string | null;
  discoveredAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  /** 列表排序与展示用的时间：原文发布时间优先，其次发现时间、首次入库时间。 */
  occurredAt: string;
  promotedTopicId: string | null;
}

export interface AiNewsCategoryCount {
  category: string;
  label: string;
  count: number;
}

export interface AiNewsRunView {
  id: string;
  trigger: "schedule" | "manual";
  status: AiNewsRunStatus;
  itemsFetched: number;
  hotFetched: number;
  inserted: number;
  updated: number;
  categoryCounts: Record<string, number>;
  reason: string | null;
  httpStatusItems: number | null;
  httpStatusHot: number | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

export type AiNewsRunStatus = "ok" | "partial" | "skipped" | "failed";

export interface AiNewsSummary {
  /** 当前筛选命中的条数。 */
  total: number;
  /** 今天（本机日期）抓取到的去重条数，按 last_seen_at 统计。 */
  todayCount: number;
  /** 今天抓取条目的分类分布。 */
  todayCategories: AiNewsCategoryCount[];
  /** 最近一次抓取的完成时间；没有记录时为 null。 */
  lastFetchedAt: string | null;
}

export interface AiNewsListResult {
  items: AiNewsItemView[];
  summary: AiNewsSummary;
  lastRun: AiNewsRunView | null;
}

export interface AiNewsCollectReport {
  at: string;
  trigger: "schedule" | "manual";
  status: AiNewsRunStatus;
  itemsFetched: number;
  hotFetched: number;
  inserted: number;
  updated: number;
  categoryCounts: Record<string, number>;
  notModified: boolean;
  reason: string | null;
  durationMs: number;
}

/** 列表里的「热度」：热榜优先显示名次与信号数，精选显示 AIHOT 评分。 */
export function aiNewsHeatLabel(item: {
  hotRank: number | null;
  hotSignalCount: number | null;
  score: number | null;
}): string {
  if (item.hotRank !== null) {
    const parts = [`热榜 #${item.hotRank}`];
    if (item.hotSignalCount !== null) parts.push(`${item.hotSignalCount} 信号`);
    return parts.join(" · ");
  }
  if (item.score !== null) return `评分 ${item.score}`;
  return "—";
}

/** 分类分布转一行文字；只用作说明，不画图表。 */
export function aiNewsCategoryText(counts: readonly AiNewsCategoryCount[]): string {
  if (counts.length === 0) return "今天还没有抓取";
  return counts.map((item) => `${item.label} ${item.count}`).join(" · ");
}

/** 给页面和日志用的一句话。不包含标题或摘要正文。 */
export function describeAiNewsReport(report: AiNewsCollectReport): string {
  if (report.status === "skipped") {
    return `跳过：${report.reason ?? "没有抓取"}`;
  }
  if (report.status === "failed") {
    return `抓取失败：${report.reason ?? "接口不可用"}`;
  }
  const parts = [
    `精选 ${report.itemsFetched} 条`,
    `热榜 ${report.hotFetched} 条`,
    `新增 ${report.inserted}`,
    `更新 ${report.updated}`,
  ];
  if (report.notModified) parts.push("远端未变化");
  if (report.status === "partial" && report.reason) parts.push(report.reason);
  return parts.join("，");
}
