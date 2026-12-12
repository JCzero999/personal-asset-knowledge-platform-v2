import type { IngestSource } from "@/lib/ingest";

/**
 * 采集器统一中间形状（ADR-136）。
 *
 * 三个固定源各有一个适配器，产出这个结构；落库、去重、初判与转草稿
 * 由流水线统一处理。`raw` 只放白名单元数据，不放整段 HTML 或接口响应。
 */
export interface IngestItemInput {
  source: IngestSource;
  url: string;
  /** 规范化后的去重键。 */
  urlKey: string;
  title: string;
  /** 同来源同标题 7 天去重用的哈希。 */
  titleHash: string;
  summary: string;
  bodyText: string;
  author: string | null;
  publishedAt: string | null;
  signals: Record<string, string | number | null>;
  raw: Record<string, unknown>;
  fetchedAt: string;
}

export type IngestSourceStatus = "ok" | "partial" | "skipped" | "failed";

export interface IngestSourceFetch {
  source: IngestSource;
  status: IngestSourceStatus;
  items: IngestItemInput[];
  /** 页面 / 接口失败或被跳过的原因。 */
  reason: string | null;
}

/** 适配器返回的原始条目；规范化在 `toIngestItemInput` 里统一做。 */
export interface RawIngestItem {
  title: unknown;
  url: unknown;
  summary?: unknown;
  bodyText?: unknown;
  author?: unknown;
  publishedAt?: unknown;
  signals?: unknown;
  raw?: Record<string, unknown>;
}
