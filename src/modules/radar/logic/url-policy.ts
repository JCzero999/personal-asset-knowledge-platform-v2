import type { RadarPlatform } from "@/lib/radar";

/**
 * 选题雷达只收「条目页」链接（ADR-086 修订）。
 *
 * 搜索 / 列表页里会混进「大家都在搜」、首页、登录跳转等 UI 噪声；
 * 这些 URL 虽然能公开访问，但不是一条内容，落在候选里没有意义。
 * 这里按平台只放行条目页路径，其余在落库前过滤，不写入候选。
 */

const ITEM_PATH_RULES: Partial<Record<RadarPlatform, readonly RegExp[]>> = {
  xiaohongshu: [
    /^\/explore\/[A-Za-z0-9_-]+\/?$/,
    /^\/discovery\/item\/[A-Za-z0-9_-]+\/?$/,
  ],
  douyin: [/^\/video\/[A-Za-z0-9_-]+\/?$/, /^\/note\/[A-Za-z0-9_-]+\/?$/],
  bilibili: [
    /^\/video\/BV[0-9A-Za-z]+\/?$/,
    /^\/cheese\/play\/[0-9A-Za-z]+\/?$/,
  ],
};

const PLATFORM_HOST: Partial<Record<RadarPlatform, string>> = {
  xiaohongshu: "xiaohongshu.com",
  douyin: "douyin.com",
  bilibili: "bilibili.com",
};

/**
 * 只接受对应平台的条目页：主机名是平台自己的域，路径命中条目规则。
 * 公众号 / 视频号没有采集入口，任何 URL 都不放行。
 */
export function isRadarItemUrl(platform: RadarPlatform, raw: string): boolean {
  const rules = ITEM_PATH_RULES[platform];
  const host = PLATFORM_HOST[platform];
  if (!rules || !host) return false;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;

  const hostname = url.hostname.toLowerCase();
  if (hostname !== host && !hostname.endsWith(`.${host}`)) return false;
  return rules.some((rule) => rule.test(url.pathname));
}
