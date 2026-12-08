/**
 * 内容抓取的 HTTP 客户端（ADR-107）。
 *
 * 只做匿名 GET：不带 Cookie、不带登录态、不跟随到非 http(s)；重定向交给
 * fetch 跟随。测试注入假客户端，不碰真实网络。
 */

export const CAPTURE_USER_AGENT =
  "PAKP-ContentCapture/1.0 (personal local use; low frequency; attribution kept)";

export interface CaptureHttpResponse {
  status: number;
  /** 跟随重定向后的最终地址，用于 b23.tv 这类短链。 */
  url: string;
  body: string;
  contentType: string | null;
}

export interface CaptureHttpClient {
  get(
    url: string,
    options?: { accept?: string; timeoutMs?: number },
  ): Promise<CaptureHttpResponse>;
}

export class FetchCaptureHttpClient implements CaptureHttpClient {
  constructor(private readonly defaultTimeoutMs = 25_000) {}

  async get(
    url: string,
    options: { accept?: string; timeoutMs?: number } = {},
  ): Promise<CaptureHttpResponse> {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? this.defaultTimeoutMs),
      headers: {
        accept: options.accept ?? "text/html,application/xhtml+xml",
        "accept-language": "zh-CN,zh;q=0.9",
        "user-agent": CAPTURE_USER_AGENT,
      },
    });
    const body = await response.text();
    return {
      status: response.status,
      url: response.url || url,
      body,
      contentType: response.headers.get("content-type"),
    };
  }
}

/** 只允许 http(s) 的最终地址，避免跟随到 file: 之类的协议。 */
export function isHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
