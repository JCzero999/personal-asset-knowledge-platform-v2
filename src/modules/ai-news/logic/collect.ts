import type { AiNewsCollectReport, AiNewsRunStatus } from "@/lib/ai-news";
import { stripIdentityText } from "@/lib/identity";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";

import {
  normalizeHotItem,
  normalizeSelectedItem,
  type NormalizedAiNewsItem,
} from "./normalize";
import {
  AI_NEWS_ETAG_HOT_KEY,
  AI_NEWS_ETAG_ITEMS_KEY,
  AI_NEWS_LAST_ATTEMPT_KEY,
  readAiNewsLastAttempt,
  readAiNewsSetting,
  recordAiNewsRun,
  upsertAiNewsItems,
  writeAiNewsSetting,
} from "./store";

/**
 * AIHOT 采集（ADR-102）。
 *
 * 只调站点公开只读 JSON 接口，不用浏览器、不登录、不抓 HTML：
 *   - /api/v1/items?mode=selected&window=24h （精选，最近 24 小时）
 *   - /api/v1/hot-topics （过去 48 小时热点榜 Top 10）
 *
 * 站点要求 Accept-Encoding: gzip，匿名只读；同一 IP 每小时最多 150 次。
 * 每次采集只发 2 个请求，带 ETag 做条件请求；手动刷新最短间隔 5 分钟。
 * 接口失败只记 failed / partial 与原因，不写假条目。
 */

export const AI_NEWS_ITEMS_URL =
  "https://aihot.news/api/v1/items?mode=selected&window=24h&limit=100&by=timeline";
export const AI_NEWS_HOT_URL = "https://aihot.news/api/v1/hot-topics";
export const AI_NEWS_MIN_GAP_MS = 5 * 60 * 1000;
export const AI_NEWS_USER_AGENT =
  "PAKP-AINews/1.0 (personal local use; attribution: https://aihot.news/)";

export interface AiNewsHttpResponse {
  status: number;
  etag: string | null;
  json: unknown;
}

export interface AiNewsHttpClient {
  get(url: string, headers: Record<string, string>): Promise<AiNewsHttpResponse>;
}

/** 真实 HTTP 客户端；测试注入假客户端。 */
export class HttpAiNewsClient implements AiNewsHttpClient {
  constructor(private readonly timeoutMs = 20_000) {}

  async get(url: string, headers: Record<string, string>): Promise<AiNewsHttpResponse> {
    const response = await fetch(url, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const etag = response.headers.get("etag");
    if (response.status === 304) {
      return { status: 304, etag, json: null };
    }
    const json = await response.json().catch(() => null);
    return { status: response.status, etag, json };
  }
}

function requestHeaders(etag: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "application/json",
    "accept-encoding": "gzip",
    "user-agent": AI_NEWS_USER_AGENT,
  };
  if (etag) headers["if-none-match"] = etag;
  return headers;
}

function safeReason(message: unknown): string {
  const text = stripIdentityText(
    String(message ?? "").replace(/Bearer\s+\S+/gi, "Bearer ***"),
  );
  return (text || "接口没有返回可读原因").slice(0, 300);
}

function responseReason(response: AiNewsHttpResponse): string {
  const json = response.json;
  if (typeof json === "object" && json !== null && !Array.isArray(json)) {
    const record = json as Record<string, unknown>;
    const detail = typeof record.detail === "string" ? record.detail : "";
    const title = typeof record.title === "string" ? record.title : "";
    const message = detail || title;
    if (message) return `HTTP ${response.status}：${safeReason(message)}`;
  }
  return `HTTP ${response.status}`;
}

function itemsArray(json: unknown): unknown[] | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const items = (json as Record<string, unknown>).items;
  return Array.isArray(items) ? items : null;
}

function tally(items: readonly NormalizedAiNewsItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item.category] = (counts[item.category] ?? 0) + 1;
  }
  return counts;
}

export interface CollectAiNewsOptions {
  trigger: "schedule" | "manual";
  now?: Date;
  client?: AiNewsHttpClient;
}

/**
 * 跑一次采集。手动和每日调度共用；命中间隔限制时只写一条 skipped 记录，
 * 不访问 AIHOT。所有失败都收敛成报告，不向调用方抛网络错误。
 */
export async function collectAiNews(
  db: AppDatabase,
  actor: ActorContext,
  options: CollectAiNewsOptions,
): Promise<AiNewsCollectReport> {
  const now = options.now ?? new Date();
  const startedAt = now.toISOString();
  const trigger = options.trigger;

  const lastAttempt = readAiNewsLastAttempt(db);
  if (lastAttempt) {
    const lastTime = Date.parse(lastAttempt);
    if (!Number.isNaN(lastTime) && now.getTime() - lastTime < AI_NEWS_MIN_GAP_MS) {
      const reason = "距上次抓取不到 5 分钟，先不打扰 AIHOT";
      recordAiNewsRun(db, {
        trigger,
        status: "skipped",
        itemsFetched: 0,
        hotFetched: 0,
        inserted: 0,
        updated: 0,
        categoryCounts: {},
        reason,
        httpStatusItems: null,
        httpStatusHot: null,
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
      });
      return {
        at: startedAt,
        trigger,
        status: "skipped",
        itemsFetched: 0,
        hotFetched: 0,
        inserted: 0,
        updated: 0,
        categoryCounts: {},
        notModified: false,
        reason,
        durationMs: 0,
      };
    }
  }

  writeAiNewsSetting(db, AI_NEWS_LAST_ATTEMPT_KEY, startedAt, actor, startedAt);

  const client = options.client ?? new HttpAiNewsClient();
  let itemsResponse: AiNewsHttpResponse | null = null;
  let hotResponse: AiNewsHttpResponse | null = null;
  let itemsError: string | null = null;
  let hotError: string | null = null;

  try {
    itemsResponse = await client.get(
      AI_NEWS_ITEMS_URL,
      requestHeaders(readAiNewsSetting(db, AI_NEWS_ETAG_ITEMS_KEY)),
    );
  } catch (error) {
    itemsError = `精选接口请求失败：${safeReason(error instanceof Error ? error.message : error)}`;
  }

  try {
    hotResponse = await client.get(
      AI_NEWS_HOT_URL,
      requestHeaders(readAiNewsSetting(db, AI_NEWS_ETAG_HOT_KEY)),
    );
  } catch (error) {
    hotError = `热榜接口请求失败：${safeReason(error instanceof Error ? error.message : error)}`;
  }

  let selectedRaw: unknown[] = [];
  let hotRaw: unknown[] = [];
  let itemsNotModified = false;
  let hotNotModified = false;

  if (itemsResponse) {
    if (itemsResponse.status === 304) {
      itemsNotModified = true;
    } else if (itemsResponse.status >= 200 && itemsResponse.status < 300) {
      const parsed = itemsArray(itemsResponse.json);
      if (parsed) selectedRaw = parsed;
      else itemsError = `精选接口返回格式不对：${responseReason(itemsResponse)}`;
    } else {
      itemsError = `精选接口失败：${responseReason(itemsResponse)}`;
    }
  }

  if (hotResponse) {
    if (hotResponse.status === 304) {
      hotNotModified = true;
    } else if (hotResponse.status >= 200 && hotResponse.status < 300) {
      const parsed = itemsArray(hotResponse.json);
      if (parsed) hotRaw = parsed;
      else hotError = `热榜接口返回格式不对：${responseReason(hotResponse)}`;
    } else {
      hotError = `热榜接口失败：${responseReason(hotResponse)}`;
    }
  }

  if (itemsResponse?.etag) {
    writeAiNewsSetting(db, AI_NEWS_ETAG_ITEMS_KEY, itemsResponse.etag, actor, startedAt);
  }
  if (hotResponse?.etag) {
    writeAiNewsSetting(db, AI_NEWS_ETAG_HOT_KEY, hotResponse.etag, actor, startedAt);
  }

  const normalized: NormalizedAiNewsItem[] = [];
  for (const raw of selectedRaw) {
    const item = normalizeSelectedItem(raw);
    if (item) normalized.push(item);
  }
  for (const raw of hotRaw) {
    const item = normalizeHotItem(raw);
    if (item) normalized.push(item);
  }

  const { inserted, updated } = upsertAiNewsItems(db, normalized, startedAt);
  const categoryCounts = tally(normalized);
  const itemsFetched = selectedRaw.length;
  const hotFetched = hotRaw.length;
  const errors = [itemsError, hotError].filter((value): value is string => Boolean(value));
  const notModified = itemsNotModified && hotNotModified;

  let status: AiNewsRunStatus;
  if (itemsError && hotError) status = "failed";
  else if (itemsError || hotError) status = "partial";
  else status = "ok";

  let reason: string | null = errors.length > 0 ? errors.join("；") : null;
  if (!reason && notModified) reason = "远端内容未变化（304）";
  if (!reason && status === "ok" && itemsFetched === 0 && hotFetched === 0) {
    reason = "接口今天没有返回条目";
  }

  const finishedAt = new Date().toISOString();
  const durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt));
  const run = recordAiNewsRun(db, {
    trigger,
    status,
    itemsFetched,
    hotFetched,
    inserted,
    updated,
    categoryCounts,
    reason,
    httpStatusItems: itemsResponse?.status ?? null,
    httpStatusHot: hotResponse?.status ?? null,
    startedAt,
    finishedAt,
    durationMs,
  });

  return {
    at: run.finishedAt,
    trigger,
    status,
    itemsFetched,
    hotFetched,
    inserted,
    updated,
    categoryCounts,
    notModified,
    reason,
    durationMs,
  };
}
