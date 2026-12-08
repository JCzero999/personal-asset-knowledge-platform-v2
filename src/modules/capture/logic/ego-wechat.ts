import { captureReason, normalizeContentUrl, parseCnDateTime } from "./normalize";
import { capChars, snippet, type NormalizedContentDraft } from "./types";

/**
 * 公众号单篇读取走本机 ego 浏览器（ADR-108）。
 *
 * 只处理用户主动粘贴的一条 mp.weixin.qq.com 文章链接：由本机桥接在真实
 * 浏览器空间里正常打开，等渲染完成后读标题、作者、发布时间与正文纯文本。
 * 不做自动搜索、不做每日抓取、不伪装 UA、不绕验证码；桥接不可用时如实跳过。
 *
 * 桥接是可选依赖：连不上只记 skipped + 原因，不影响页面或运营循环。
 */

export interface WeChatEgoArticle {
  url: string;
  title: string;
  author: string | null;
  /** 页面脚本里的 `var ct` 换算出的 ISO；没有就是 null。 */
  publishedAt: string | null;
  /** 页面可见的发布时间 / `createTime` 原文，交给调用方按北京时间解析。 */
  publishedText: string | null;
  bodyText: string;
}

export interface WeChatEgoResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  item?: WeChatEgoArticle;
}

export interface WeChatEgoClient {
  fetchArticle(url: string): Promise<WeChatEgoResult>;
}

/** 连不上本机桥接：依赖不可用，记 skipped，不当成代码失败。 */
export class WeChatEgoUnavailableError extends Error {}

export class HttpWeChatEgoClient implements WeChatEgoClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 300_000,
  ) {}

  async fetchArticle(url: string): Promise<WeChatEgoResult> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, "")}/capture/wechat`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new WeChatEgoUnavailableError(
        `连不上本机桥接：${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const payload = (await response.json().catch(() => null)) as
      | (WeChatEgoResult & { message?: string })
      | null;
    if (!payload) {
      throw new WeChatEgoUnavailableError(`本机桥接返回 ${response.status}，没有可读结果`);
    }
    if (typeof payload.ok !== "boolean") {
      return {
        ok: false,
        skipped: true,
        reason: captureReason(payload.message ?? `本机桥接返回 ${response.status}`),
      };
    }
    return payload;
  }
}

export function weChatEgoFromEnv(
  env: Record<string, string | undefined> = process.env,
): WeChatEgoClient | null {
  const base = env.MEDIA_BRIDGE_BASE_URL?.trim();
  const token = env.MEDIA_BRIDGE_TOKEN?.trim();
  if (!base || !token) return null;
  return new HttpWeChatEgoClient(base, token);
}

/**
 * ego 读回的文章 → 统一素材形状。只接受公众号文章页；标题或正文缺失就
 * 返回 null，由适配器记失败原因，不写半条假数据。
 */
export function weChatDraftFromEgo(
  article: WeChatEgoArticle,
  requestedUrl: string,
): NormalizedContentDraft | null {
  const normalized = normalizeContentUrl(article.url || requestedUrl);
  if (!normalized || normalized.kind !== "wechat_article") return null;

  const title = article.title.replace(/\s+/g, " ").trim().slice(0, 300);
  const bodyText = capChars(article.bodyText.trim(), 100_000);
  if (!title || !bodyText) return null;

  const author = (article.author ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || null;
  const publishedAt = article.publishedAt ?? parseCnDateTime(article.publishedText);

  return {
    platform: "wechat_mp",
    url: normalized.url,
    urlKey: normalized.url,
    title,
    author,
    publishedAt,
    summary: snippet(bodyText, 160),
    bodyText,
    category: null,
    tags: [],
    raw: {
      via: "ego",
      source: "mp.weixin.qq.com",
      title,
      hasContent: true,
      contentChars: Array.from(bodyText).length,
    },
  };
}
