import { createHash } from "node:crypto";

import type { IngestSource } from "@/lib/ingest";
import { stripIdentityText } from "@/lib/identity";

import type { IngestItemInput, RawIngestItem } from "./types";

/**
 * 内容获取的纯函数：链接规范化、标题 / 摘要收敛、去重键。
 *
 * 不做网络请求，方便单测覆盖坏链接、坏字段与重复判定。外部页面来的
 * 标题、摘要与作者一律当作不可信输入：去身份、压空白、限长，不猜正文。
 */

export const INGEST_TITLE_MAX = 300;
export const INGEST_SUMMARY_MAX = 4000;
export const INGEST_AUTHOR_MAX = 200;

const ZERO_WIDTH = /[\u200b-\u200f\u2060\ufeff]/g;

/** 展示用文本清洗：去零宽字符，压平空白，不改写用词。 */
export function cleanIngestText(raw: string): string {
  return raw.replace(ZERO_WIDTH, "").replace(/\s+/g, " ").trim();
}

/** 按 Unicode 码点截断，避免把 emoji 劈成半个。 */
export function capIngestChars(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

/** 标题：去身份、压空白，1–300 字；空标题直接丢弃。 */
export function normalizeIngestTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = stripIdentityText(cleanIngestText(raw));
  if (text.length < 1 || text.length > INGEST_TITLE_MAX) return null;
  return text;
}

/** 摘要：去身份并截到 4000 字；缺失返回空串。 */
export function normalizeIngestSummary(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return capIngestChars(stripIdentityText(cleanIngestText(raw)), INGEST_SUMMARY_MAX);
}

/** 公开作者显示名：去 @ 账号、邮箱与链接，最多 200 字。 */
export function normalizeIngestAuthor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = capIngestChars(stripIdentityText(cleanIngestText(raw)), INGEST_AUTHOR_MAX);
  return text || null;
}

/** 时间：只接受能被 Date 解析的值，统一存 UTC ISO。 */
export function normalizeIngestTime(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** 标题 / 同题去重哈希：NFKC + 小写 + 去空白与标点。 */
export function ingestTitleHash(title: string): string {
  const normalized = title.normalize("NFKC").toLowerCase();
  const stripped = normalized.replace(/[\s\p{P}\p{S}]+/gu, "");
  const value = stripped || normalized.replace(/\s+/g, " ").trim() || title;
  return createHash("sha256").update(value).digest("hex");
}

const TRACKING_PARAMS = new Set([
  "ref",
  "ref_src",
  "ref_url",
  "source",
  "spm",
  "share",
  "share_source",
  "share_medium",
  "fbclid",
  "gclid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "si",
]);

function isTrackingParam(name: string): boolean {
  const key = name.toLowerCase();
  return key.startsWith("utm_") || TRACKING_PARAMS.has(key);
}

export interface NormalizedIngestUrl {
  /** 去掉跟踪参数、锚点与默认端口后的展示链接。 */
  url: string;
  /** 去重键：在展示链接基础上再排序查询参数。 */
  key: string;
}

/**
 * 链接规范化（ADR-136）：
 * - 只接受 http / https，拒绝带用户名密码的链接；
 * - 去锚点、默认端口与常见跟踪参数；
 * - GitHub 仓库路径按小写归一（owner/repo 大小写不敏感），HF 论文路径
 *   保留原 id；
 * - 查询参数按名字排序后生成去重键，展示链接保留原顺序。
 */
export function normalizeIngestUrl(raw: unknown): NormalizedIngestUrl | null {
  if (typeof raw !== "string") return null;
  let input = raw.trim();
  if (!input) return null;
  if (!/^https?:\/\//i.test(input)) input = `https://${input}`;

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;

  url.hash = "";
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const isGithub = host === "github.com";
  let pathname = url.pathname || "/";

  if (isGithub) {
    pathname = pathname.toLowerCase();
  }

  // 去掉末尾多余的斜杠，但保留根路径。
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, "") || "/";

  const params: Array<[string, string]> = [];
  for (const [name, value] of url.searchParams.entries()) {
    if (!isTrackingParam(name)) params.push([name, value]);
  }
  params.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const keyParams = new URLSearchParams(params).toString();
  const port = url.port ? `:${url.port}` : "";
  const key = `${url.protocol}//${host}${port}${pathname}${keyParams ? `?${keyParams}` : ""}`;

  // 展示链接保留原始参数顺序（同样去掉跟踪参数与锚点）。
  const displayParams: Array<[string, string]> = [];
  for (const [name, value] of url.searchParams.entries()) {
    if (!isTrackingParam(name)) displayParams.push([name, value]);
  }
  const displayQuery = new URLSearchParams(displayParams).toString();
  const display = `${url.protocol}//${host}${port}${pathname}${displayQuery ? `?${displayQuery}` : ""}`;

  return { url: display.slice(0, 1000), key: key.slice(0, 1000) };
}

/** 公开互动数据：只留短的字符串 / 有限数字，最多 12 个键。 */
export function normalizeIngestSignals(
  raw: unknown,
): Record<string, string | number | null> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, string | number | null> = {};
  let count = 0;

  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 12) break;
    const name = capIngestChars(key, 40);
    if (!name) continue;
    if (typeof value === "number" && Number.isFinite(value)) {
      out[name] = Math.round(value);
      count += 1;
    } else if (typeof value === "string" && value.trim()) {
      out[name] = capIngestChars(cleanIngestText(value), 80);
      count += 1;
    } else if (value === null) {
      out[name] = null;
      count += 1;
    }
  }

  return out;
}

/** 把一个原始条目收敛成统一中间形状；标题或链接不合法就丢弃。 */
export function toIngestItemInput(
  source: IngestSource,
  raw: RawIngestItem,
  fetchedAt: string,
): IngestItemInput | null {
  const title = normalizeIngestTitle(raw.title);
  if (!title) return null;

  const normalizedUrl = normalizeIngestUrl(raw.url);
  if (!normalizedUrl) return null;

  const summary = normalizeIngestSummary(raw.summary);
  const bodyText = normalizeIngestSummary(raw.bodyText);

  return {
    source,
    url: normalizedUrl.url,
    urlKey: normalizedUrl.key,
    title,
    titleHash: ingestTitleHash(title),
    summary,
    bodyText: bodyText || summary,
    author: normalizeIngestAuthor(raw.author),
    publishedAt: normalizeIngestTime(raw.publishedAt),
    signals: normalizeIngestSignals(raw.signals),
    raw: raw.raw ?? {},
    fetchedAt,
  };
}
