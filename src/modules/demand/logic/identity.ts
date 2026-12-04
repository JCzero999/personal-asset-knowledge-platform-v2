/**
 * 入库前去掉评论者身份。
 *
 * 只保留题目文字。账号、邮箱、网址和 uid 一类标记都拿掉。
 * 原始接口响应不经过这里存库——采集器只读允许的字段。
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_IN_TEXT = /https?:\/\/[^\s<>"'）)]+/gi;
const MENTION = /@[A-Za-z0-9_]{1,32}|@[\u4e00-\u9fffA-Za-z0-9_]{1,32}/g;
const UID = /(?:uid|user_id|userid|sec_uid|open_id|author_id|screen_name)\s*[:=：]\s*[A-Za-z0-9_-]+/gi;

const IDENTITY_QUERY = /^(uid|user_id|userid|sec_uid|author|author_id|open_id|screen_name|username|user)$/i;
const IDENTITY_PATH = /\/(user|users|u|author|authors|profile|people|member|members|space)(\/|$)/i;

export function stripIdentityText(raw: string): string {
  return raw
    .replace(EMAIL, " ")
    .replace(URL_IN_TEXT, " ")
    .replace(MENTION, " ")
    .replace(UID, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function scrubSecrets(message: string, secrets: readonly string[]): string {
  let text = stripIdentityText(message);
  for (const secret of secrets) {
    const clean = secret.trim();
    if (clean.length >= 6) text = text.split(clean).join("***");
  }
  if (!text) return "渠道没有返回可用结果";
  return text.slice(0, 160);
}

export type PublicUrlResult =
  | { ok: true; url: string }
  | { ok: false; reason: string };

/**
 * 只接受不带账号的 http(s) 地址。
 * X 上「用户名/status/编号」改写成不带用户名的公开地址。
 */
export function sanitizePublicUrl(raw: string): PublicUrlResult {
  const text = raw.trim();
  if (!text) return { ok: false, reason: "公开链接是空的" };

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "公开链接不是网址" };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "公开链接只能是 http 或 https" };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "公开链接里不能带账号" };
  }

  const host = url.hostname.toLowerCase();
  const status = url.pathname.match(
    /^\/(?:i\/web\/status|[A-Za-z0-9_]{1,30}\/status)\/(\d{5,25})\/?$/,
  );
  if (
    (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com")
    && status
  ) {
    return { ok: true, url: `https://x.com/i/web/status/${status[1]}` };
  }

  if (url.pathname.includes("@") || IDENTITY_PATH.test(url.pathname)) {
    return { ok: false, reason: "这条链接里带有账号信息，请换一条不带账号的公开地址，或留空" };
  }
  for (const key of url.searchParams.keys()) {
    if (IDENTITY_QUERY.test(key)) {
      return { ok: false, reason: "这条链接里带有账号信息，请换一条不带账号的公开地址，或留空" };
    }
  }

  url.hash = "";
  const result = url.toString();
  if (result.length > 500) return { ok: false, reason: "公开链接太长" };
  return { ok: true, url: result };
}
