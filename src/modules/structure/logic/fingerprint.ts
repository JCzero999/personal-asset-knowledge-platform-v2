import { stripIdentityText } from "@/lib/identity";

/**
 * 结构样本指纹与字段归一化（ADR-091）。
 *
 * 同一篇内容可能从搜索页、粘贴或不同 query 参数重复进入；指纹用
 * 「归一化标题 + 去掉 query / hash 的规范化 URL」，保证同一篇只落一条。
 */

const TITLE_MAX = 200;
const URL_MAX = 500;

/** 标题：NFKC、连续空白压成一个、去首尾；太短返回空串。 */
export function normalizeStructureTitle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const text = stripIdentityText(raw)
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TITLE_MAX);
  return text.length >= 2 ? text : "";
}

/** 规范化 URL：只保留 origin + pathname，去 query / hash 与末尾斜杠。 */
export function canonicalStructureUrl(raw: string): string {
  try {
    const url = new URL(raw);
    const path = url.pathname.replace(/\/+$/, "");
    return `${url.origin.toLowerCase()}${path}`.slice(0, URL_MAX);
  } catch {
    return raw.trim().slice(0, URL_MAX);
  }
}

/** 指纹：标题归一化 + 规范化 URL，做 NFKC 后再去空白与标点。 */
export function structureFingerprint(title: string, url: string): string {
  const merged = `${title} ${canonicalStructureUrl(url)}`.normalize("NFKC").toLowerCase();
  const compact = merged.replace(/[\s\p{P}\p{S}]+/gu, "");
  return compact.slice(0, 180);
}

const STOPWORDS = /^(点击|查看|阅读|原文|广告|登录|注册|首页|更多)$/;

/** 列表页标题里常见的噪声尾巴；只用于样本标题，不猜正文。 */
export function cleanStructureTitle(raw: unknown): string {
  const title = normalizeStructureTitle(raw)
    .replace(/\s*[-|｜]\s*(小红书|抖音|哔哩哔哩|bilibili).*$/i, "")
    .replace(/^\s*【[^】]{1,20}】\s*/, "")
    .trim();
  if (!title || STOPWORDS.test(title)) return "";
  return title;
}
