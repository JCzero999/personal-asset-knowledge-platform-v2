import { createHash } from "node:crypto";

import { stripIdentityText } from "@/lib/identity";

/**
 * 内容抓取的纯函数：链接规范化、平台识别、标题哈希、HTML 转文本。
 *
 * 不做网络请求，方便单测覆盖归一化与坏页面降级。
 */

export interface NormalizedContentUrl {
  platform: "wechat_mp" | "bilibili" | null;
  url: string;
  kind: "wechat_article" | "bilibili_video" | "bilibili_article" | "other";
}

const ZERO_WIDTH = /[\u200b-\u200f\u2060\ufeff]/g;

/** 展示用的纯文本清洗：去掉零宽字符，压平多余空白，不改变正文用词。 */
export function cleanText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(ZERO_WIDTH, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 标题 / 去重哈希：NFKC + 小写 + 去空白与标点。 */
export function contentTitleHash(title: string): string {
  const normalized = title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
  return createHash("sha256").update(normalized).digest("hex");
}

/** 公开作者显示名：去掉 @ 账号、邮箱、链接，只留可读名字。 */
export function normalizeContentAuthor(raw: string | null | undefined): string | null {
  const text = stripIdentityText((raw ?? "").replace(ZERO_WIDTH, "")).slice(0, 100);
  return text || null;
}

/**
 * 把链接归一成去跟踪参数的规范形式。
 *
 * - 公众号：`/s/<id>` 或 `/s?__biz&mid&idx&sn`；
 * - B站：视频取 BV 号，专栏取 cv 号；
 * - 其它平台：只保留 origin + pathname，去掉查询串与锚点。
 */
export function normalizeContentUrl(raw: string): NormalizedContentUrl | null {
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

  const host = url.hostname.toLowerCase().replace(/^www\./, "");

  if (host === "mp.weixin.qq.com") {
    const short = url.pathname.match(/^\/s\/([A-Za-z0-9_-]+)\/?$/);
    if (short) {
      return {
        platform: "wechat_mp",
        url: `https://mp.weixin.qq.com/s/${short[1]}`,
        kind: "wechat_article",
      };
    }
    if (url.pathname === "/s" || url.pathname === "/s/") {
      const biz = url.searchParams.get("__biz");
      const mid = url.searchParams.get("mid");
      const idx = url.searchParams.get("idx");
      const sn = url.searchParams.get("sn");
      if (biz && mid && idx && sn) {
        const params = new URLSearchParams({ __biz: biz, mid, idx, sn });
        return {
          platform: "wechat_mp",
          url: `https://mp.weixin.qq.com/s?${params.toString()}`,
          kind: "wechat_article",
        };
      }
    }
    return null;
  }

  if (host === "bilibili.com" || host.endsWith(".bilibili.com")) {
    const video = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/);
    if (video) {
      return {
        platform: "bilibili",
        url: `https://www.bilibili.com/video/${video[1]}`,
        kind: "bilibili_video",
      };
    }
    const article = url.pathname.match(/^\/read\/cv(\d+)\/?$/);
    if (article) {
      return {
        platform: "bilibili",
        url: `https://www.bilibili.com/read/cv${article[1]}`,
        kind: "bilibili_article",
      };
    }
    return null;
  }

  const canonical = `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  return { platform: null, url: canonical || url.origin, kind: "other" };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  middot: "·",
  copy: "©",
  reg: "®",
};

export function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&(#x?[0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]*);/g, (match, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? match;
  });
}

/** 把一段 HTML 转成可读纯文本；只用于正文与简介，不保留任何标签。 */
export function htmlToText(raw: string): string {
  let text = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|section|div|li|blockquote|h[1-6]|tr|article|header|footer)>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  text = decodeHtmlEntities(text);
  return cleanText(text);
}

/**
 * 取 `id="<id>"` 的那个 div 的内部 HTML。
 *
 * 公众号正文 `#js_content` 里嵌套 div 很常见，用简单的开合计数找到匹配的
 * `</div>`，不引入 DOM 解析依赖。
 */
export function extractDivById(html: string, id: string): string | null {
  const marker = html.search(new RegExp(`id=["']${id}["']`, "i"));
  if (marker < 0) return null;

  const openTag = html.lastIndexOf("<div", marker);
  if (openTag < 0) return null;
  const openEnd = html.indexOf(">", marker);
  if (openEnd < 0) return null;

  let depth = 1;
  let pos = openEnd + 1;
  while (pos < html.length) {
    const nextOpen = html.indexOf("<div", pos);
    const nextClose = html.indexOf("</div", pos);
    if (nextClose < 0) return null;
    if (nextOpen >= 0 && nextOpen < nextClose) {
      depth += 1;
      pos = nextOpen + 4;
      continue;
    }
    depth -= 1;
    if (depth === 0) return html.slice(openEnd + 1, nextClose);
    pos = nextClose + 5;
  }
  return null;
}

/** unix 秒 → ISO；非法值返回 null。 */
export function unixToIso(value: unknown): string | null {
  const seconds = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** 公众号页面里的「2026-12-08 07:56」（北京时间）→ ISO。 */
export function parseCnDateTime(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return null;
  const seconds = match[3] ?? "00";
  const date = new Date(`${match[1]}T${match[2]}:${seconds}+08:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** 失败原因统一截断，避免把整段页面塞进运行记录。 */
export function captureReason(message: unknown): string {
  const text = stripIdentityText(String(message ?? "").replace(/Bearer\s+\S+/gi, "Bearer ***"));
  return (text || "抓取没有返回可读原因").slice(0, 300);
}
