/**
 * 两个合规渠道。只调官方文档里的接口，不读用户 Cookie，不抓网页。
 *
 * - 抖音：开放平台「获取实时热点词」。用应用的 client_key / client_secret
 *   换 client_token，不是个人账号登录。
 *   文档：https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/data-open-service/hot-video-data/get-current-hot-words/
 * - X：官方近期搜索。只用 Bearer，不请求作者字段。
 *   文档：https://docs.x.com/x-api/posts/search/integrate/recent-search
 *
 * 缺密钥或官方拒绝时返回跳过/失败，调用方继续跑，不改去爬。
 */

import { scrubSecrets, stripIdentityText } from "./identity";

export const DOUYIN_CLIENT_TOKEN_URL = "https://open.douyin.com/oauth/client_token/";
export const DOUYIN_HOT_SENTENCES_URL = "https://open.douyin.com/hotsearch/sentences/";
export const X_RECENT_SEARCH_URL = "https://api.x.com/2/tweets/search/recent";

const MAX_TOPICS = 20;

export interface DemandCandidate {
  topicText: string;
  channel: "douyin" | "x";
  sourceUrl: string | null;
  sourceTopicId: string | null;
}

export interface ChannelOutcome {
  channel: "douyin" | "x";
  status: "ok" | "skipped" | "failed";
  candidates: DemandCandidate[];
  reason: string | null;
}

export interface ChannelEnv {
  douyinClientKey: string;
  douyinClientSecret: string;
  xBearerToken: string;
  xQuery: string;
}

export interface ChannelEnvSource {
  NODE_ENV?: "development" | "production" | "test";
  DOUYIN_CLIENT_KEY?: string;
  DOUYIN_CLIENT_SECRET?: string;
  X_BEARER_TOKEN?: string;
  X_DEMAND_QUERY?: string;
  DEMAND_COLLECT_HOUR?: string;
}

export function readChannelEnv(env: ChannelEnvSource = process.env): ChannelEnv {
  return {
    douyinClientKey: (env.DOUYIN_CLIENT_KEY ?? "").trim(),
    douyinClientSecret: (env.DOUYIN_CLIENT_SECRET ?? "").trim(),
    xBearerToken: (env.X_BEARER_TOKEN ?? "").trim(),
    xQuery: (env.X_DEMAND_QUERY ?? "").trim(),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function topicFrom(raw: string): string | null {
  const text = stripIdentityText(raw).slice(0, 200);
  if (text.length < 2) return null;
  return text;
}

/** 只读 `sentence`。热度、作者、头像即使出现在 JSON 里也不取出。 */
export function candidatesFromDouyin(payload: unknown): DemandCandidate[] {
  const data = asRecord(asRecord(payload)?.data);
  const list = Array.isArray(data?.list) ? data.list : [];
  const found: DemandCandidate[] = [];

  for (const item of list) {
    const row = asRecord(item);
    if (typeof row?.sentence !== "string") continue;
    const text = topicFrom(row.sentence);
    if (!text) continue;
    found.push({
      topicText: text,
      channel: "douyin",
      sourceUrl: null,
      sourceTopicId: text,
    });
    if (found.length >= MAX_TOPICS) break;
  }

  return found;
}

/** 只读 `id` 和 `text`。不读 author_id、includes.users。 */
export function candidatesFromX(payload: unknown): DemandCandidate[] {
  const list = Array.isArray(asRecord(payload)?.data) ? asRecord(payload)?.data : null;
  const rows = Array.isArray(list) ? list : [];
  const found: DemandCandidate[] = [];

  for (const item of rows) {
    const row = asRecord(item);
    const id = typeof row?.id === "string" ? row.id : "";
    if (!/^\d{5,25}$/.test(id) || typeof row?.text !== "string") continue;
    const text = topicFrom(row.text);
    if (!text) continue;
    found.push({
      topicText: text,
      channel: "x",
      sourceUrl: `https://x.com/i/web/status/${id}`,
      sourceTopicId: id,
    });
    if (found.length >= MAX_TOPICS) break;
  }

  return found;
}

function douyinError(payload: unknown): string | null {
  const data = asRecord(asRecord(payload)?.data);
  const code = data?.error_code;
  if (typeof code === "number" && code !== 0) {
    const description = typeof data?.description === "string" ? data.description.trim() : "";
    return description || `抖音错误码 ${code}`;
  }
  return null;
}

type FetchLike = typeof fetch;

async function readJson(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  secrets: readonly string[],
): Promise<{ ok: true; json: unknown } | { ok: false; reason: string }> {
  try {
    const response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      return { ok: false, reason: scrubSecrets(`接口返回 ${response.status}`, secrets) };
    }
    const json = await response.json().catch(() => null);
    if (json === null) return { ok: false, reason: "接口没有返回 JSON" };
    return { ok: true, json };
  } catch {
    return { ok: false, reason: "连不上官方接口" };
  }
}

async function collectDouyin(env: ChannelEnv, fetchImpl: FetchLike): Promise<ChannelOutcome> {
  if (!env.douyinClientKey || !env.douyinClientSecret) {
    return {
      channel: "douyin",
      status: "skipped",
      candidates: [],
      reason: "未配置抖音开放平台的应用密钥",
    };
  }

  const secrets = [env.douyinClientKey, env.douyinClientSecret];
  const token = await readJson(
    fetchImpl,
    DOUYIN_CLIENT_TOKEN_URL,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_key: env.douyinClientKey,
        client_secret: env.douyinClientSecret,
        grant_type: "client_credential",
      }),
    },
    secrets,
  );
  if (!token.ok) {
    return { channel: "douyin", status: "failed", candidates: [], reason: token.reason };
  }

  const tokenError = douyinError(token.json);
  const accessToken = asRecord(asRecord(token.json)?.data)?.access_token;
  if (tokenError || typeof accessToken !== "string" || !accessToken) {
    return {
      channel: "douyin",
      status: "failed",
      candidates: [],
      reason: scrubSecrets(tokenError ?? "抖音没有返回访问令牌", [...secrets, typeof accessToken === "string" ? accessToken : ""]),
    };
  }

  const hot = await readJson(
    fetchImpl,
    DOUYIN_HOT_SENTENCES_URL,
    { method: "GET", headers: { "access-token": accessToken } },
    [...secrets, accessToken],
  );
  if (!hot.ok) {
    return { channel: "douyin", status: "failed", candidates: [], reason: hot.reason };
  }
  const hotError = douyinError(hot.json);
  if (hotError) {
    return {
      channel: "douyin",
      status: "failed",
      candidates: [],
      reason: scrubSecrets(hotError, [...secrets, accessToken]),
    };
  }

  return {
    channel: "douyin",
    status: "ok",
    candidates: candidatesFromDouyin(hot.json),
    reason: null,
  };
}

async function collectX(env: ChannelEnv, fetchImpl: FetchLike): Promise<ChannelOutcome> {
  if (!env.xBearerToken) {
    return {
      channel: "x",
      status: "skipped",
      candidates: [],
      reason: "未配置 X 的访问令牌",
    };
  }
  if (!env.xQuery) {
    return {
      channel: "x",
      status: "skipped",
      candidates: [],
      reason: "未配置要搜索的题目关键词",
    };
  }
  if (env.xQuery.length > 400) {
    return {
      channel: "x",
      status: "failed",
      candidates: [],
      reason: "搜索词超过 400 字",
    };
  }

  const params = new URLSearchParams({ query: env.xQuery, max_results: "10" });
  const result = await readJson(
    fetchImpl,
    `${X_RECENT_SEARCH_URL}?${params.toString()}`,
    { method: "GET", headers: { authorization: `Bearer ${env.xBearerToken}` } },
    [env.xBearerToken],
  );
  if (!result.ok) {
    return { channel: "x", status: "failed", candidates: [], reason: result.reason };
  }

  return {
    channel: "x",
    status: "ok",
    candidates: candidatesFromX(result.json),
    reason: null,
  };
}

export async function collectChannels(
  env: ChannelEnv,
  fetchImpl: FetchLike = fetch,
): Promise<ChannelOutcome[]> {
  const [douyin, x] = await Promise.all([
    collectDouyin(env, fetchImpl),
    collectX(env, fetchImpl),
  ]);
  return [douyin, x];
}
