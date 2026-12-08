import {
  CAPTURE_PLATFORM_POLICY,
  type CapturePlatform,
  type CaptureSourceType,
} from "@/lib/content-capture";

import { fetchBilibiliByKeyword, fetchBilibiliByUrl } from "./bilibili";
import type { CaptureHttpClient } from "./http";
import { captureReason, normalizeContentUrl } from "./normalize";
import type { AdapterResult, CaptureFetchContext } from "./types";
import { parseWeChatArticle, wechatSearchSkippedReason } from "./wechat";

/**
 * 统一采集接口：`fetch(platform, query | url)` → 归一化条目。
 *
 * 平台不支持就返回 skipped + 原因，不编数据、不换别的抓法。
 */

export interface AdapterRequest extends CaptureFetchContext {
  platform: CapturePlatform;
  mode: "keyword" | "url";
}

function skipped(reason: string): AdapterResult {
  return { status: "skipped", items: [], reason };
}

async function fetchWeChatByUrl(
  client: CaptureHttpClient,
  normalizedUrl: ReturnType<typeof normalizeContentUrl>,
): Promise<AdapterResult> {
  if (!normalizedUrl || normalizedUrl.kind !== "wechat_article") {
    return { status: "failed", items: [], reason: "不是公众号文章链接" };
  }

  let response;
  try {
    response = await client.get(normalizedUrl.url, { accept: "text/html" });
  } catch (error) {
    return { status: "failed", items: [], reason: captureReason(error) };
  }

  if (response.status === 404) {
    return { status: "failed", items: [], reason: "文章不存在或已删除（HTTP 404）" };
  }
  if (response.status !== 200) {
    return {
      status: "failed",
      items: [],
      reason: `公众号文章页 HTTP ${response.status}`,
    };
  }

  const parsed = parseWeChatArticle(response.body, normalizedUrl.url);
  if (!parsed.ok) {
    return { status: "failed", items: [], reason: parsed.reason };
  }
  return { status: "ok", items: [parsed.item], reason: null };
}

export async function fetchFromPlatform(
  client: CaptureHttpClient,
  request: AdapterRequest,
): Promise<AdapterResult> {
  const policy = CAPTURE_PLATFORM_POLICY[request.platform];

  if (request.mode === "keyword") {
    const keyword = (request.keyword ?? "").trim();
    if (!keyword) {
      return { status: "failed", items: [], reason: "关键词是空的" };
    }
    if (!policy.search) {
      return skipped(
        request.platform === "wechat_mp"
          ? wechatSearchSkippedReason()
          : `${policy.label}${policy.note}`,
      );
    }
    if (request.platform === "bilibili") {
      return fetchBilibiliByKeyword(client, keyword);
    }
    return skipped(`${policy.label} v1 不支持按关键词抓取`);
  }

  const rawUrl = (request.url ?? "").trim();
  if (!rawUrl) {
    return { status: "failed", items: [], reason: "链接是空的" };
  }
  if (!policy.url) {
    return skipped(policy.note);
  }

  const normalized = normalizeContentUrl(rawUrl);
  if (!normalized) {
    return {
      status: "failed",
      items: [],
      reason: "读不懂这个链接；公众号只支持文章页，B站只支持视频与专栏页",
    };
  }
  if (normalized.platform && normalized.platform !== request.platform) {
    return {
      status: "failed",
      items: [],
      reason: `链接属于${CAPTURE_PLATFORM_POLICY[normalized.platform].label}，和所选平台不一致`,
    };
  }

  if (request.platform === "wechat_mp") {
    return fetchWeChatByUrl(client, normalized);
  }
  if (request.platform === "bilibili") {
    return fetchBilibiliByUrl(client, normalized);
  }
  return skipped(policy.note);
}

export type { CaptureSourceType };
