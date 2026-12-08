import {
  cleanText,
  decodeHtmlEntities,
  extractDivById,
  htmlToText,
  normalizeContentAuthor,
  parseCnDateTime,
  unixToIso,
} from "./normalize";
import { capChars, snippet, type NormalizedContentDraft } from "./types";

/**
 * 公众号单篇文章解析（ADR-107）。
 *
 * 只读用户主动粘贴的公开文章页。公众号 robots.txt 是 `Disallow: /`，
 * 所以不做自动搜索 / 每日抓取；这里只是把一次用户发起的读取归一成条目。
 * 遇到验证码、环境异常、删除提示就停，不绕、不重试。
 */

export type WeChatParseResult =
  | { ok: true; item: NormalizedContentDraft }
  | { ok: false; reason: string };

const BLOCKED_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /环境异常|完成验证|去验证/,
    reason: "站点对非浏览器客户端返回验证页；按规则停止，未伪装浏览器 UA",
  },
  { pattern: /该内容已被发布者删除|此内容因违规无法查看/, reason: "文章已被删除或不可见" },
  { pattern: /请在微信客户端打开链接/, reason: "页面要求微信客户端打开，已停止" },
  { pattern: /访问过于频繁|请求过于频繁/, reason: "站点提示访问过于频繁，已停止" },
];

function attr(html: string, pattern: RegExp): string | null {
  const match = pattern.exec(html);
  return match ? decodeHtmlEntities(match[1]).trim() : null;
}

function innerText(html: string, id: string): string | null {
  const marker = html.search(new RegExp(`id=["']${id}["']`, "i"));
  if (marker < 0) return null;
  const openEnd = html.indexOf(">", marker);
  if (openEnd < 0) return null;
  const close = html.indexOf("</", openEnd + 1);
  if (close < 0) return null;
  const text = htmlToText(html.slice(openEnd + 1, close));
  return text || null;
}

function extractTitle(html: string): string | null {
  return (
    attr(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) ??
    attr(html, /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i) ??
    innerText(html, "activity-name") ??
    attr(html, /var\s+msg_title\s*=\s*'([^']*)'/) ??
    attr(html, /var\s+msg_title\s*=\s*"([^"]*)"/)
  );
}

function extractAuthor(html: string): string | null {
  const nickname =
    attr(html, /var\s+nickname\s*=\s*htmlDecode\("([^"]*)"\)/) ??
    attr(html, /var\s+nickname\s*=\s*htmlDecode\('([^']*)'\)/) ??
    innerText(html, "js_name");
  return normalizeContentAuthor(nickname);
}

function extractPublishedAt(html: string): string | null {
  const ct = attr(html, /var\s+ct\s*=\s*"(\d{9,12})"/);
  if (ct) {
    const iso = unixToIso(ct);
    if (iso) return iso;
  }
  const createTime = attr(html, /var\s+createTime\s*=\s*['"]([^'"]+)['"]/);
  return parseCnDateTime(createTime);
}

export function parseWeChatArticle(html: string, url: string): WeChatParseResult {
  const title = cleanText(extractTitle(html) ?? "").slice(0, 300);
  const bodyHtml = extractDivById(html, "js_content");
  const bodyText = capChars(htmlToText(bodyHtml ?? ""), 100_000);

  // 正常文章页的脚本里也可能出现「环境异常」这类错误文案，所以先看正文；
  // 只有拿不到正文时才把整页当成验证 / 删除页判断。
  if (!bodyText) {
    for (const blocked of BLOCKED_PATTERNS) {
      if (blocked.pattern.test(html.slice(0, 200_000))) {
        return { ok: false, reason: blocked.reason };
      }
    }
  }

  if (!title) return { ok: false, reason: "没有读到文章标题，页面可能已失效或需要登录" };
  if (!bodyText) {
    return { ok: false, reason: "没有读到文章正文，页面可能已失效或需要验证" };
  }

  return {
    ok: true,
    item: {
      platform: "wechat_mp",
      url,
      urlKey: url,
      title,
      author: extractAuthor(html),
      publishedAt: extractPublishedAt(html),
      summary: snippet(bodyText, 160),
      bodyText,
      category: null,
      tags: [],
      raw: {
        source: "mp.weixin.qq.com",
        title,
        hasContent: true,
        contentChars: Array.from(bodyText).length,
      },
    },
  };
}

/** 公众号关键词搜索在 v1 固定不可用；原因写清楚，不偷偷改成网页爬虫。 */
export function wechatSearchSkippedReason(): string {
  return "公众号没有公开搜索接口；站点 robots.txt 不允许自动抓取，v1 只接受手动粘贴的单篇链接";
}
