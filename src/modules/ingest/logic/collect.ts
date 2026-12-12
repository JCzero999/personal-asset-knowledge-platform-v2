import {
  AI_NEWS_HOT_URL,
  AI_NEWS_ITEMS_URL,
  AI_NEWS_USER_AGENT,
  HttpAiNewsClient,
  normalizeHotItem,
  normalizeSelectedItem,
  type AiNewsHttpClient,
} from "@/modules/ai-news";
import { INGEST_SOURCE_LABEL, type IngestCollectResult } from "@/lib/ingest";

import {
  toIngestItemInput,
} from "./normalize";
import type { IngestItemInput, IngestSourceFetch } from "./types";

/**
 * 三个固定源的只读适配器（ADR-136）。
 *
 * - AI Hot：复用已有公开 JSON 集成（ADR-102），每次 2 个请求，不登录、
 *   不抓 HTML；
 * - GitHub Trending / HF Papers：走本机桥接的 `/ingest/collect`，由 ego
 *   浏览器只读打开公开页面；页面改版 / 未启动桥接时如实 skipped。
 *
 * 适配器只负责取回并归一；去重、初判、转草稿在流水线里。
 */

export const INGEST_USER_AGENT = AI_NEWS_USER_AGENT;

function safeReason(message: unknown): string {
  const text = String(message ?? "").replace(/\s+/g, " ").trim();
  return (text || "没有返回可读原因").slice(0, 300);
}

function responseReason(status: number): string {
  return `HTTP ${status}`;
}

/** AI Hot 不需要浏览器；沿用现有公开接口与归一化规则。 */
export async function fetchAihotSource(
  options: { now?: Date; client?: AiNewsHttpClient; limit?: number } = {},
): Promise<IngestSourceFetch> {
  const now = options.now ?? new Date();
  const fetchedAt = now.toISOString();
  const limit = options.limit ?? 10;
  const client = options.client ?? new HttpAiNewsClient();
  const headers = {
    accept: "application/json",
    "accept-encoding": "gzip",
    "user-agent": INGEST_USER_AGENT,
  };

  let selectedJson: unknown = null;
  let hotJson: unknown = null;
  let selectedStatus: number | null = null;
  let hotStatus: number | null = null;
  let selectedError: string | null = null;
  let hotError: string | null = null;

  try {
    const response = await client.get(AI_NEWS_ITEMS_URL, headers);
    selectedStatus = response.status;
    if (response.status >= 200 && response.status < 300) selectedJson = response.json;
    else if (response.status !== 304) selectedError = responseReason(response.status);
  } catch (error) {
    selectedError = `精选接口请求失败：${safeReason(error instanceof Error ? error.message : error)}`;
  }

  try {
    const response = await client.get(AI_NEWS_HOT_URL, headers);
    hotStatus = response.status;
    if (response.status >= 200 && response.status < 300) hotJson = response.json;
    else if (response.status !== 304) hotError = responseReason(response.status);
  } catch (error) {
    hotError = `热榜接口请求失败：${safeReason(error instanceof Error ? error.message : error)}`;
  }

  const selectedRaw = Array.isArray((selectedJson as { items?: unknown })?.items)
    ? ((selectedJson as { items: unknown[] }).items)
    : [];
  const hotRaw = Array.isArray((hotJson as { items?: unknown })?.items)
    ? ((hotJson as { items: unknown[] }).items)
    : [];

  const normalized = [
    ...selectedRaw.map((raw) => normalizeSelectedItem(raw)),
    ...hotRaw.map((raw) => normalizeHotItem(raw)),
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));

  const seen = new Set<string>();
  const items: IngestItemInput[] = [];
  for (const item of normalized) {
    if (items.length >= limit) break;
    const mapped = toIngestItemInput(
      "aihot",
      {
        title: item.title,
        url: item.url,
        summary: item.summary,
        author: item.sourceName,
        publishedAt: item.publishedAt ?? item.discoveredAt,
        signals: {
          来源: item.sourceName,
          分类: item.category,
          评分: item.score,
          热榜名次: item.hotRank,
          热度信号: item.hotSignalCount,
          转载源数: item.hotSourceCount,
          精选: item.isSelected ? "是" : "否",
          热榜: item.isHot ? "是" : "否",
        },
        raw: { aihotUrl: item.aihotUrl, storyUrl: item.storyUrl, externalId: item.externalId },
      },
      fetchedAt,
    );
    if (!mapped || seen.has(mapped.urlKey)) continue;
    seen.add(mapped.urlKey);
    items.push(mapped);
  }

  const errors = [selectedError, hotError].filter((value): value is string => Boolean(value));
  const status =
    errors.length === 2 ? "failed" : errors.length === 1 ? "partial" : "ok";
  const reasonParts = [...errors];
  if (selectedStatus === 304 || hotStatus === 304) reasonParts.push("远端内容未变化（304）");
  if (status === "ok" && items.length === 0) reasonParts.push("接口今天没有返回可用条目");

  return {
    source: "aihot",
    status,
    items,
    reason: reasonParts.length > 0 ? reasonParts.join("；").slice(0, 300) : null,
  };
}

export interface IngestBridgeClient {
  collect(source: "github_trending" | "hf_papers", limit: number): Promise<IngestCollectResult>;
}

export class HttpIngestBridgeClient implements IngestBridgeClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 180_000,
  ) {}

  async collect(
    source: "github_trending" | "hf_papers",
    limit: number,
  ): Promise<IngestCollectResult> {
    const response = await fetch(`${this.baseUrl.replace(/\/+$/, "")}/ingest/collect`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({ source, limit }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return {
        ok: false,
        skipped: response.status === 503,
        reason: `桥接返回 HTTP ${response.status}：${safeReason(text)}`,
      };
    }

    return (await response.json().catch(() => ({
      ok: false,
      skipped: true,
      reason: "桥接返回的不是可读 JSON",
    }))) as IngestCollectResult;
  }
}

export function createIngestBridgeClientFromEnv(
  env: Record<string, string | undefined> = process.env,
): IngestBridgeClient | null {
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!token) return null;
  const base =
    env.MEDIA_BRIDGE_BASE_URL?.trim() ||
    `http://127.0.0.1:${env.MEDIA_BRIDGE_PORT?.trim() || "9400"}`;
  return new HttpIngestBridgeClient(base, token);
}

/** 通过桥接抓一个浏览器源；没配置桥接时如实跳过。 */
export async function fetchBridgeSource(
  source: "github_trending" | "hf_papers",
  options: {
    now?: Date;
    client?: IngestBridgeClient | null;
    limit?: number;
  } = {},
): Promise<IngestSourceFetch> {
  const now = options.now ?? new Date();
  const fetchedAt = now.toISOString();
  const limit = options.limit ?? 10;
  const client =
    options.client === undefined ? createIngestBridgeClientFromEnv() : options.client;

  if (!client) {
    return {
      source,
      status: "skipped",
      items: [],
      reason: "没有配置 MEDIA_BRIDGE_TOKEN，本机桥接不可用；GitHub / HF 源码先跳过",
    };
  }

  let result: IngestCollectResult;
  try {
    result = await client.collect(source, limit);
  } catch (error) {
    return {
      source,
      status: "failed",
      items: [],
      reason: `桥接采集失败：${safeReason(error instanceof Error ? error.message : error)}`,
    };
  }

  if (!result.ok) {
    return {
      source,
      status: result.skipped ? "skipped" : "failed",
      items: [],
      reason: safeReason(result.reason ?? `${INGEST_SOURCE_LABEL[source]} 没有返回条目`),
    };
  }

  const items: IngestItemInput[] = [];
  const seen = new Set<string>();
  for (const raw of result.items ?? []) {
    if (items.length >= limit) break;
    const mapped = toIngestItemInput(
      source,
      {
        title: raw.title,
        url: raw.url,
        summary: raw.summary,
        author: raw.author,
        publishedAt: raw.publishedAt,
        signals: raw.signals,
      },
      fetchedAt,
    );
    if (!mapped || seen.has(mapped.urlKey)) continue;
    seen.add(mapped.urlKey);
    items.push(mapped);
  }

  if (items.length === 0) {
    return {
      source,
      status: "skipped",
      items: [],
      reason: result.reason ?? `${INGEST_SOURCE_LABEL[source]} 页面没有读到可用条目（可能改版）`,
    };
  }

  return { source, status: "ok", items, reason: null };
}
