import {
  CAPTURE_PLATFORM_POLICY,
  type CapturePlatform,
  type CaptureSourceType,
} from "@/lib/content-capture";

import { fetchBilibiliByKeyword, fetchBilibiliByUrl } from "./bilibili";
import {
  weChatDraftFromEgo,
  WeChatEgoUnavailableError,
  type WeChatEgoClient,
} from "./ego-wechat";
import type { CaptureHttpClient } from "./http";
import { captureReason, normalizeContentUrl } from "./normalize";
import type { AdapterResult, CaptureFetchContext } from "./types";
import { wechatSearchSkippedReason } from "./wechat";

/**
 * 统一采集接口：`fetch(platform, query | url)` → 归一化条目。
 *
 * 平台不支持就返回 skipped + 原因，不编数据、不换别的抓法。
 */

export interface AdapterRequest extends CaptureFetchContext {
  platform: CapturePlatform;
  mode: "keyword" | "url";
  /** 公众号单篇链接走本机 ego 浏览器；null 表示桥接未配置。 */
  ego?: WeChatEgoClient | null;
}

function skipped(reason: string): AdapterResult {
  return { status: "skipped", items: [], reason };
}

async function fetchWeChatByUrl(
  ego: WeChatEgoClient | null | undefined,
  normalizedUrl: ReturnType<typeof normalizeContentUrl>,
): Promise<AdapterResult> {
  if (!normalizedUrl || normalizedUrl.kind !== "wechat_article") {
    return { status: "failed", items: [], reason: "不是公众号文章链接" };
  }
  if (!ego) {
    return skipped(
      "公众号链接需要本机 ego 浏览器；桥接未配置，先启动桥接并配置 MEDIA_BRIDGE_TOKEN",
    );
  }

  let result;
  try {
    result = await ego.fetchArticle(normalizedUrl.url);
  } catch (error) {
    if (error instanceof WeChatEgoUnavailableError) {
      return skipped(captureReason(error));
    }
    return { status: "failed", items: [], reason: captureReason(error) };
  }

  if (!result.ok || !result.item) {
    return {
      status: result.skipped ? "skipped" : "failed",
      items: [],
      reason: captureReason(result.reason ?? "ego 没有读到文章内容"),
    };
  }

  const item = weChatDraftFromEgo(result.item, normalizedUrl.url);
  if (!item) {
    return {
      status: "failed",
      items: [],
      reason: "ego 打开的不是可读的公众号文章页，或标题 / 正文缺失",
    };
  }
  return { status: "ok", items: [item], reason: "经本机 ego 浏览器打开读取" };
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
    return fetchWeChatByUrl(request.ego, normalized);
  }
  if (request.platform === "bilibili") {
    return fetchBilibiliByUrl(client, normalized);
  }
  return skipped(policy.note);
}

export type { CaptureSourceType };
