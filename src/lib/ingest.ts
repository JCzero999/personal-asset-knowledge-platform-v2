/**
 * 内容获取 → 资产工作台流水线的对外形状（ADR-136）。
 *
 * 页面、接口、CLI 与桥接共用；不带数据库依赖，也不含任何账号、Cookie
 * 或登录态字段。只描述公开页面能看到的条目与运行结果。
 */

export const INGEST_SOURCES = ["aihot", "github_trending", "hf_papers"] as const;
export type IngestSource = (typeof INGEST_SOURCES)[number];

export const INGEST_SOURCE_LABEL: Record<IngestSource, string> = {
  aihot: "AI Hot",
  github_trending: "GitHub Trending",
  hf_papers: "Hugging Face Papers",
};

export const INGEST_SOURCE_HOME: Record<IngestSource, string> = {
  aihot: "https://aihot.news/",
  github_trending: "https://github.com/trending?since=daily",
  hf_papers: "https://huggingface.co/papers",
};

export function isIngestSource(value: unknown): value is IngestSource {
  return (
    typeof value === "string" &&
    (INGEST_SOURCES as readonly string[]).includes(value)
  );
}

/** 单条内容的处置状态。`candidate` 仍可评 / 可转；`news` 进新闻池；`archived` 只存档。 */
export const INGEST_ITEM_STATUSES = [
  "candidate",
  "news",
  "archived",
  "draft",
  "failed",
] as const;
export type IngestItemStatus = (typeof INGEST_ITEM_STATUSES)[number];

export const INGEST_ITEM_STATUS_LABEL: Record<IngestItemStatus, string> = {
  candidate: "待处理",
  news: "已进新闻池",
  archived: "已存档",
  draft: "已转草稿",
  failed: "处理失败",
};

/**
 * 内容去向：asset=转资产草稿；news=新闻池（只存档，等自媒体新闻合集）；
 * archive=低分 / 不适合，只存档。AI 初判前为 null。
 */
export const INGEST_DESTINATIONS = ["asset", "news", "archive"] as const;
export type IngestDestination = (typeof INGEST_DESTINATIONS)[number];

export const INGEST_DESTINATION_LABEL: Record<IngestDestination, string> = {
  asset: "资产草稿",
  news: "新闻池",
  archive: "仅存档",
};

/** AI 初判的内容类型：news=时效性新闻/动态；evergreen=方法论/工作系统/科普。 */
export const INGEST_CONTENT_KINDS = ["news", "evergreen"] as const;
export type IngestContentKind = (typeof INGEST_CONTENT_KINDS)[number];

export const INGEST_CONTENT_KIND_LABEL: Record<IngestContentKind, string> = {
  news: "新闻/动态",
  evergreen: "方法论/常青",
};

/** AI 初判状态。`pending` 还没评；`passed` 达到阈值；`news` 进新闻池。 */
export const INGEST_AI_STATUSES = ["pending", "passed", "rejected", "news", "failed"] as const;
export type IngestAiStatus = (typeof INGEST_AI_STATUSES)[number];

export const INGEST_AI_STATUS_LABEL: Record<IngestAiStatus, string> = {
  pending: "待初判",
  passed: "值得资产化",
  rejected: "只存档",
  news: "新闻/动态",
  failed: "初判失败",
};

export const INGEST_RUN_STATUSES = ["ok", "partial", "skipped", "failed"] as const;
export type IngestRunStatus = (typeof INGEST_RUN_STATUSES)[number];

export const INGEST_RUN_STATUS_LABEL: Record<IngestRunStatus, string> = {
  ok: "成功",
  partial: "部分成功",
  skipped: "跳过",
  failed: "失败",
};

/** 默认阈值：低于 60 分只存档，不转草稿。 */
export const INGEST_DEFAULT_MIN_SCORE = 60;

/** 默认每天 07:00 触发；可用 `INGEST_COLLECT_TIME=HH:MM` 覆盖。 */
export const INGEST_DEFAULT_COLLECT_TIME = "07:00";

/** 每个源每次最多取多少条（三个源各抓一次，避免一次扫太多）。 */
export const INGEST_DEFAULT_PER_SOURCE = 10;

/** 每次运行最多让模型初判多少条，控制费用；其余留到下一次。 */
export const INGEST_DEFAULT_MAX_ASSESS = 20;

/** 每次运行最多转多少条草稿。 */
export const INGEST_DEFAULT_MAX_DRAFTS = 20;

/** 标签新增上限：每个草稿最多新建 3 个标签。 */
export const INGEST_MAX_NEW_TAGS = 3;

/** 标签新增的整轮安全上限：一次运行最多新建 12 个，避免标签爆炸。 */
export const INGEST_MAX_NEW_TAGS_PER_RUN = 12;

/** 分类新增上限：一次运行最多新建 1 个分类，先复用/合并相近词条。 */
export const INGEST_MAX_NEW_CATEGORIES = 1;

/**
 * 不作为入库大类的旧内容形态 / 系统分类。
 *
 * `article`（文章）、`script`（音视频脚本）等是旧的作品形态；`github` 是
 * 早期工具来源分类。入库应按工作台图谱里的大类（知识库 / 工具 / 项目 /
 * 简历求职…）归类，不能再把内容形态当大类写进草稿。
 */
export const INGEST_EXCLUDED_CATEGORY_CODES = [
  "article",
  "script",
  "course",
  "live",
  "consult",
  "flomo",
  "uncategorized",
  "github",
] as const;

/** 同一来源同标题的去重窗口：7 天。 */
export const INGEST_TITLE_DEDUPE_DAYS = 7;

/** 桥接只读采集的返回形状。`items` 只在 ok 时有意义。 */
export interface IngestCollectJob {
  source: "github_trending" | "hf_papers";
  limit?: number;
}

export interface IngestCollectItem {
  title: string;
  url: string;
  summary: string;
  author: string | null;
  publishedAt: string | null;
  /** 公开互动数据：star / 点赞 / 趋势等，键名按来源定义。 */
  signals: Record<string, string | number | null>;
}

export interface IngestCollectResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  items?: IngestCollectItem[];
  proxy?: string;
}

/** 页面与接口用的条目视图。 */
export interface IngestItemView {
  id: string;
  source: IngestSource;
  sourceLabel: string;
  url: string;
  title: string;
  summary: string;
  author: string | null;
  publishedAt: string | null;
  signals: Record<string, string | number | null>;
  fetchedAt: string;
  status: IngestItemStatus;
  statusLabel: string;
  aiStatus: IngestAiStatus;
  aiStatusLabel: string;
  aiScore: number | null;
  aiReason: string | null;
  aiKeyPoints: string[];
  aiKind: IngestContentKind | null;
  aiKindLabel: string | null;
  aiKindReason: string | null;
  destination: IngestDestination | null;
  destinationLabel: string | null;
  categoryCode: string | null;
  tags: string[];
  draftObjectId: string | null;
  convertedAt: string | null;
  failReason: string | null;
}

export interface IngestSourceRunView {
  source: IngestSource;
  status: IngestRunStatus;
  fetched: number;
  inserted: number;
  duplicates: number;
  skipped: number;
  failed: number;
  /** 进新闻池的条数（只存不转资产）。 */
  news: number;
  reason: string | null;
}

export interface IngestRunView {
  id: string;
  trigger: "schedule" | "manual";
  status: IngestRunStatus;
  statusLabel: string;
  fetched: number;
  inserted: number;
  duplicates: number;
  passed: number;
  rejected: number;
  news: number;
  drafted: number;
  failed: number;
  reason: string | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  sources: IngestSourceRunView[];
}

export interface IngestSummary {
  total: number;
  todayFetched: number;
  candidate: number;
  news: number;
  archived: number;
  draft: number;
  failed: number;
  lastRunAt: string | null;
}

export interface IngestListResult {
  items: IngestItemView[];
  summary: IngestSummary;
  lastRun: IngestRunView | null;
  runs: IngestRunView[];
  enabled: boolean;
  collectTime: string;
  minScore: number;
}

/** 单次运行的计数（CLI 与调度共用）。 */
export interface IngestRunReport {
  at: string;
  trigger: "schedule" | "manual";
  status: IngestRunStatus;
  fetched: number;
  inserted: number;
  duplicates: number;
  passed: number;
  rejected: number;
  news: number;
  drafted: number;
  failed: number;
  reason: string | null;
  durationMs: number;
  sources: IngestSourceRunView[];
  /** dry-run 时为 true：只抓取与统计，不写库、不调模型。 */
  dryRun: boolean;
}
