import type { CaptureHttpClient } from "./http";
import { isHttpUrl } from "./http";
import type { NormalizedContentUrl } from "./normalize";
import {
  captureReason,
  cleanText,
  htmlToText,
  normalizeContentAuthor,
  unixToIso,
} from "./normalize";
import { capChars, snippet, type AdapterResult, type NormalizedContentDraft } from "./types";

/**
 * B站公开元数据（ADR-107）。
 *
 * - 关键词：只读 `search.bilibili.com/all` 公开结果页，取出 BV 号；
 * - 视频：只读 `api.bilibili.com/x/web-interface/view` 的公开元数据；
 * - 专栏：只读 `x/article/viewinfo` 与 `x/article/view` 的公开正文。
 *
 * 不下载视频 / 音频 / 图片，不登录、不签名、不绕 412 风控。
 * 搜索接口本身返回 412 时直接停下，不换 wbi 签名硬闯。
 */

const SEARCH_URL = "https://search.bilibili.com/all?keyword=";
const VIDEO_API = "https://api.bilibili.com/x/web-interface/view?bvid=";
const ARTICLE_INFO_API = "https://api.bilibili.com/x/article/viewinfo?id=";
const ARTICLE_VIEW_API = "https://api.bilibili.com/x/article/view?id=";
const MAX_SEARCH_ITEMS = 6;
const DETAIL_DELAY_MS = 700;

interface BilibiliApiEnvelope<T> {
  code: number;
  message?: string;
  data?: T;
}

interface BilibiliVideoData {
  bvid?: string;
  aid?: number;
  title?: string;
  desc?: string;
  pubdate?: number;
  duration?: number;
  tname?: string;
  owner?: { name?: string };
  stat?: {
    view?: number;
    like?: number;
    coin?: number;
    favorite?: number;
    reply?: number;
    share?: number;
  };
}

interface BilibiliArticleInfo {
  id?: number;
  title?: string;
  publish_time?: number;
  author_name?: string;
  stats?: {
    view?: number;
    like?: number;
    favorite?: number;
    coin?: number;
    reply?: number;
    share?: number;
  };
}

interface BilibiliArticleView {
  id?: number;
  title?: string;
  content?: string;
  publish_time?: number;
  author_name?: string;
}

function parseJson<T>(body: string): T | null {
  try {
    return JSON.parse(body) as T;
  } catch {
    return null;
  }
}

function apiReason(response: { status: number }, envelope: BilibiliApiEnvelope<unknown> | null): string {
  if (envelope && typeof envelope.code === "number" && envelope.code !== 0) {
    return `B站接口 ${envelope.code}：${envelope.message ?? "没有返回可读原因"}`;
  }
  return `B站接口 HTTP ${response.status}`;
}

export function parseBilibiliSearchBvids(html: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pattern = /\/video\/(BV[0-9A-Za-z]{10})/g;
  let match: RegExpExecArray | null = pattern.exec(html);
  while (match) {
    const bvid = match[1];
    if (!seen.has(bvid)) {
      seen.add(bvid);
      out.push(bvid);
    }
    match = pattern.exec(html);
  }
  return out;
}

export function normalizeBilibiliVideo(
  data: BilibiliVideoData,
  keyword: string | null,
): NormalizedContentDraft | null {
  const bvid = data.bvid?.trim();
  const title = cleanText(data.title ?? "");
  if (!bvid || !title) return null;

  const url = `https://www.bilibili.com/video/${bvid}`;
  const bodyText = capChars(cleanText(data.desc ?? ""), 20_000);

  return {
    platform: "bilibili",
    url,
    urlKey: url,
    title: title.slice(0, 300),
    author: normalizeContentAuthor(data.owner?.name),
    publishedAt: unixToIso(data.pubdate),
    summary: snippet(bodyText, 300),
    bodyText,
    category: data.tname?.trim() ? data.tname.trim().slice(0, 60) : null,
    tags: keyword ? [keyword] : [],
    raw: {
      bvid,
      aid: data.aid ?? null,
      durationSec: data.duration ?? null,
      pubdate: data.pubdate ?? null,
      tname: data.tname ?? null,
      stats: {
        view: data.stat?.view ?? null,
        like: data.stat?.like ?? null,
        coin: data.stat?.coin ?? null,
        favorite: data.stat?.favorite ?? null,
        reply: data.stat?.reply ?? null,
        share: data.stat?.share ?? null,
      },
    },
  };
}

function articleTextFromHtml(html: string): string {
  return capChars(htmlToText(html), 100_000);
}

export function normalizeBilibiliArticle(
  info: BilibiliArticleInfo | null,
  view: BilibiliArticleView | null,
  url: string,
  keyword: string | null,
): NormalizedContentDraft | null {
  const title = cleanText(view?.title ?? info?.title ?? "");
  if (!title) return null;

  const bodyText = articleTextFromHtml(view?.content ?? "");
  const publishedAt =
    unixToIso(view?.publish_time) ?? unixToIso(info?.publish_time) ?? null;

  return {
    platform: "bilibili",
    url,
    urlKey: url,
    title: title.slice(0, 300),
    author: normalizeContentAuthor(view?.author_name ?? info?.author_name),
    publishedAt,
    summary: snippet(bodyText, 300),
    bodyText,
    category: null,
    tags: keyword ? [keyword] : [],
    raw: {
      id: info?.id ?? view?.id ?? null,
      publishTime: info?.publish_time ?? view?.publish_time ?? null,
      stats: {
        view: info?.stats?.view ?? null,
        like: info?.stats?.like ?? null,
        favorite: info?.stats?.favorite ?? null,
        coin: info?.stats?.coin ?? null,
        reply: info?.stats?.reply ?? null,
        share: info?.stats?.share ?? null,
      },
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchVideo(
  client: CaptureHttpClient,
  bvid: string,
  keyword: string | null,
): Promise<NormalizedContentDraft | null> {
  const response = await client.get(`${VIDEO_API}${encodeURIComponent(bvid)}`, {
    accept: "application/json",
  });
  const envelope = parseJson<BilibiliApiEnvelope<BilibiliVideoData>>(response.body);
  if (response.status !== 200 || !envelope || envelope.code !== 0 || !envelope.data) {
    return null;
  }
  return normalizeBilibiliVideo(envelope.data, keyword);
}

export async function fetchBilibiliByKeyword(
  client: CaptureHttpClient,
  keyword: string,
): Promise<AdapterResult> {
  const searchUrl = `${SEARCH_URL}${encodeURIComponent(keyword)}`;
  let searchResponse;
  try {
    searchResponse = await client.get(searchUrl);
  } catch (error) {
    return { status: "failed", items: [], reason: captureReason(error) };
  }

  if (searchResponse.status === 412 || /请求过于频繁|访问过于频繁/.test(searchResponse.body)) {
    return {
      status: "failed",
      items: [],
      reason: "B站搜索接口触发风控（412），v1 不绕行，稍后再试或改用粘贴链接",
    };
  }
  if (searchResponse.status !== 200) {
    return {
      status: "failed",
      items: [],
      reason: `B站搜索结果页 HTTP ${searchResponse.status}`,
    };
  }

  const bvids = parseBilibiliSearchBvids(searchResponse.body).slice(0, MAX_SEARCH_ITEMS);
  if (bvids.length === 0) {
    return {
      status: "ok",
      items: [],
      reason: "公开搜索页没有读到视频结果",
    };
  }

  const items: NormalizedContentDraft[] = [];
  let failed = 0;
  for (const [index, bvid] of bvids.entries()) {
    if (index > 0) await sleep(DETAIL_DELAY_MS);
    try {
      const item = await fetchVideo(client, bvid, keyword);
      if (item) items.push(item);
      else failed += 1;
    } catch {
      failed += 1;
    }
  }

  if (items.length === 0) {
    return {
      status: "failed",
      items: [],
      reason: `搜索到 ${bvids.length} 个视频，但公开元数据全部读取失败`,
    };
  }

  return {
    status: failed > 0 ? "partial" : "ok",
    items,
    reason: failed > 0 ? `${failed} 个视频元数据没有读到` : null,
  };
}

export async function fetchBilibiliByUrl(
  client: CaptureHttpClient,
  normalized: NormalizedContentUrl,
): Promise<AdapterResult> {
  if (!isHttpUrl(normalized.url)) {
    return { status: "failed", items: [], reason: "链接不是 http(s) 地址" };
  }

  if (normalized.kind === "bilibili_video") {
    const bvid = normalized.url.split("/").pop() ?? "";
    try {
      const item = await fetchVideo(client, bvid, null);
      if (!item) {
        return { status: "failed", items: [], reason: "没有读到公开视频元数据，视频可能已删除或受限" };
      }
      return { status: "ok", items: [item], reason: null };
    } catch (error) {
      return { status: "failed", items: [], reason: captureReason(error) };
    }
  }

  if (normalized.kind === "bilibili_article") {
    const cv = /cv(\d+)$/.exec(normalized.url)?.[1] ?? "";
    if (!cv) return { status: "failed", items: [], reason: "专栏链接里没有 cv 编号" };

    try {
      const infoResponse = await client.get(`${ARTICLE_INFO_API}${cv}`, {
        accept: "application/json",
      });
      const infoEnvelope = parseJson<BilibiliApiEnvelope<BilibiliArticleInfo>>(infoResponse.body);
      if (infoResponse.status !== 200 || !infoEnvelope || infoEnvelope.code !== 0) {
        return {
          status: "failed",
          items: [],
          reason: apiReason(infoResponse, infoEnvelope),
        };
      }

      await sleep(DETAIL_DELAY_MS);
      const viewResponse = await client.get(`${ARTICLE_VIEW_API}${cv}`, {
        accept: "application/json",
      });
      const viewEnvelope = parseJson<BilibiliApiEnvelope<BilibiliArticleView>>(viewResponse.body);
      if (viewResponse.status !== 200 || !viewEnvelope || viewEnvelope.code !== 0) {
        return {
          status: "failed",
          items: [],
          reason: apiReason(viewResponse, viewEnvelope),
        };
      }

      const item = normalizeBilibiliArticle(
        infoEnvelope.data ?? null,
        viewEnvelope.data ?? null,
        normalized.url,
        null,
      );
      if (!item) {
        return { status: "failed", items: [], reason: "专栏没有读到标题或正文" };
      }
      return { status: "ok", items: [item], reason: null };
    } catch (error) {
      return { status: "failed", items: [], reason: captureReason(error) };
    }
  }

  return {
    status: "skipped",
    items: [],
    reason: `B站链接只支持 /video/BV… 与 /read/cv…，没有读取 ${normalized.url}`,
  };
}
