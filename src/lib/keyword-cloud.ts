/**
 * 需求主题页「领域关键词词云」的对外形状（ADR-106）。
 *
 * 页面、接口与雷达模块共用，不带数据库依赖。词云只覆盖公开数据：
 * AIHOT 精选 / 热榜、选题雷达候选、需求主题与手动关键词；不抓私域、
 * 不新增外部采集链路。
 */

export const KEYWORD_CLOUD_CATEGORIES = [
  "hot",
  "tool",
  "policy",
  "frontier",
  "career",
] as const;

export type KeywordCloudCategory = (typeof KEYWORD_CLOUD_CATEGORIES)[number];

export const KEYWORD_CLOUD_CATEGORY_LABEL: Record<KeywordCloudCategory, string> = {
  hot: "热点",
  tool: "工具",
  policy: "政策",
  frontier: "前沿",
  career: "求职转行",
};

/** 页面上的固定顺序：与主人要的五类一致。 */
export const KEYWORD_CLOUD_CATEGORY_ORDER: readonly KeywordCloudCategory[] = [
  "hot",
  "tool",
  "policy",
  "frontier",
  "career",
];

export const KEYWORD_CLOUD_SOURCE_KEYS = [
  "selected",
  "hot",
  "radar",
  "demand",
  "manual",
] as const;

export type KeywordCloudSourceKey = (typeof KEYWORD_CLOUD_SOURCE_KEYS)[number];

export const KEYWORD_CLOUD_SOURCE_LABEL: Record<KeywordCloudSourceKey, string> = {
  selected: "AIHOT 精选",
  hot: "AIHOT 热榜",
  radar: "选题雷达",
  demand: "需求主题",
  manual: "手动关键词",
};

/** 词云最多保留的词数，落在 60–100 的区间内。 */
export const KEYWORD_CLOUD_MAX_WORDS = 80;

/** 手动刷新冷却，防止连点；不触发任何外部来源。 */
export const KEYWORD_CLOUD_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

/** 生成窗口：超过 7 天的条目不再计入词云。 */
export const KEYWORD_CLOUD_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** 每条来源文档收敛成词云只需的字段。 */
export interface KeywordCloudSourceDoc {
  title: string;
  summary: string;
  /** 生效时间 ISO：发布时间优先，其次发现 / 入库时间。 */
  effectiveAt: string;
  source: KeywordCloudSourceKey;
  /** AIHOT 站点分类 slug，其它来源为 null。 */
  sourceCategory: string | null;
}

export interface KeywordCloudWordView {
  word: string;
  normalized: string;
  category: KeywordCloudCategory;
  categoryLabel: string;
  /** 归一化后的权重，0–1；页面按它决定字号。 */
  weight: number;
  rank: number;
  sourceCount: number;
  sourceStats: Partial<Record<KeywordCloudSourceKey, number>>;
  lastSeenAt: string | null;
}

export interface KeywordCloudSnapshotView {
  /** 快照所属的本机日期 YYYY-MM-DD。 */
  date: string;
  generatedAt: string;
  trigger: "schedule" | "manual";
  /** 没有新数据时沿用上一份快照，页面标注「沿用」。 */
  stale: boolean;
  words: KeywordCloudWordView[];
}

export interface KeywordCloudView {
  snapshot: KeywordCloudSnapshotView | null;
  /** 当前雷达关键词，用于高亮「已加入」。 */
  keywords: string[];
  /** 距离下一次手动刷新可用的毫秒数；0 表示现在可刷新。 */
  cooldownRemainingMs: number;
  lastAttemptAt: string | null;
}

export function isKeywordCloudCategory(value: unknown): value is KeywordCloudCategory {
  return (
    typeof value === "string" &&
    (KEYWORD_CLOUD_CATEGORIES as readonly string[]).includes(value)
  );
}

export function keywordCloudCategoryLabel(category: string): string {
  return isKeywordCloudCategory(category)
    ? KEYWORD_CLOUD_CATEGORY_LABEL[category]
    : KEYWORD_CLOUD_CATEGORY_LABEL.hot;
}

/** 页面字号：13px 起步，权重 1 时约 31px，最小权重也保持可读。 */
export function keywordCloudFontSize(weight: number, isSmallScreen = false): string {
  const safe = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  const base = isSmallScreen ? 12 : 13;
  const span = isSmallScreen ? 7 : 18;
  return `${(base + span * safe).toFixed(1)}px`;
}

/** 来源统计转一行说明，用于 hover 与无障碍提示。 */
export function describeKeywordSources(
  stats: Partial<Record<KeywordCloudSourceKey, number>>,
): string {
  const parts: string[] = [];
  for (const key of KEYWORD_CLOUD_SOURCE_KEYS) {
    const value = stats[key];
    if (value && value > 0) parts.push(`${KEYWORD_CLOUD_SOURCE_LABEL[key]} ${value}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "暂无来源统计";
}
