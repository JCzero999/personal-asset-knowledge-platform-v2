import type { StructurePlatformId } from "@/lib/structures";

/**
 * 结构样本只收「条目页」URL（ADR-091）。
 *
 * 搜索页会混进首页、登录跳转、聚合页等 UI 噪声；落库前按平台校验路径。
 * 公众号只接受公开文章页 `mp.weixin.qq.com/s...`，后台链接与短链都不收。
 */

function parse(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

export function isStructureItemUrl(platform: StructurePlatformId, value: string): boolean {
  const url = parse(value);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  if (platform === "xiaohongshu") {
    return (
      (host === "www.xiaohongshu.com" || host === "xiaohongshu.com") &&
      (path.startsWith("/explore/") ||
        path.startsWith("/discovery/item/") ||
        path.startsWith("/search_result/"))
    );
  }
  if (platform === "douyin") {
    return (
      (host === "www.douyin.com" || host === "douyin.com") &&
      (path.startsWith("/video/") || path.startsWith("/note/"))
    );
  }
  if (platform === "bilibili") {
    return (
      /(^|\.)bilibili\.com$/.test(host) &&
      (path.startsWith("/video/") ||
        path.startsWith("/read/cv") ||
        path.startsWith("/opus/"))
    );
  }
  if (platform === "wechat_mp") {
    return host === "mp.weixin.qq.com" && path.startsWith("/s");
  }
  if (platform === "wechat_channels") {
    return (
      host === "channels.weixin.qq.com" ||
      (host === "weixin.qq.com" && path.startsWith("/sph/"))
    );
  }
  return false;
}

/** 公众号粘贴入口只接受公开文章链接，返回清洗后的 URL 或 null。 */
export function parseWechatArticleUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return null;
  const url = parse(trimmed);
  if (!url) return null;
  if (!isStructureItemUrl("wechat_mp", url.toString())) return null;
  url.hash = "";
  return url.toString();
}
