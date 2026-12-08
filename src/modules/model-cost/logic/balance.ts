/**
 * DeepSeek 余额接口（ADR-093）。
 *
 * 只读 `GET https://api.deepseek.com/user/balance`，Bearer 鉴权。
 * 官方返回形如：
 *   { "is_available": true,
 *     "balance_infos": [{ "currency": "CNY", "total_balance": "110.00",
 *                         "granted_balance": "10.00", "topped_up_balance": "100.00" }] }
 *
 * 金额是元字符串，这里统一换算成「分」整数，避免浮点误差。
 * 任何失败只返回可读原因，不把 API Key、Authorization 或完整响应写进日志。
 */

export const DEEPSEEK_BALANCE_URL = "https://api.deepseek.com/user/balance";

export type BalanceFetchStatus = "ok" | "skipped" | "failed" | "unavailable";

export interface ParsedDeepSeekBalance {
  currency: string;
  totalFen: number;
  grantedFen: number | null;
  toppedUpFen: number | null;
  isAvailable: boolean | null;
  /** 脱敏摘要：只有币种与金额字段，不含密钥。 */
  summary: string;
}

export type BalanceParseResult =
  | { ok: true; balance: ParsedDeepSeekBalance }
  | { ok: false; reason: string };

export interface BalanceFetchResult {
  status: BalanceFetchStatus;
  balance?: ParsedDeepSeekBalance;
  reason?: string;
}

export interface BalanceFetchDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** 「110」「110.5」「110.50」→ 11000 / 11050；带 ¥ / ￥、千分位也接受。 */
export function yuanStringToFen(raw: unknown): number | null {
  let text: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    text = String(raw);
  } else if (typeof raw === "string") {
    text = raw;
  } else {
    return null;
  }

  const cleaned = text.replace(/[,\s]/g, "").replace(/^[¥￥]/, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const negative = cleaned.startsWith("-");
  const [yuan, cents = ""] = (negative ? cleaned.slice(1) : cleaned).split(".");
  const fen = Number(yuan) * 100 + Number(cents.padEnd(2, "0"));
  if (!Number.isSafeInteger(fen)) return null;
  return negative ? -fen : fen;
}

function toOptionalFen(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  return yuanStringToFen(raw);
}

function readCurrency(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "CNY";
  return raw.trim().toUpperCase().slice(0, 8);
}

/**
 * 解析余额响应。CNY 优先；没有 CNY 时取第一条 `balance_infos`。
 * 结构不对、金额不是合法数字、数组为空都算失败，不猜 0。
 */
export function parseDeepSeekBalance(payload: unknown): BalanceParseResult {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return { ok: false, reason: "余额接口返回的不是对象" };
  }

  const record = payload as Record<string, unknown>;
  const infos = record.balance_infos;
  if (!Array.isArray(infos) || infos.length === 0) {
    return { ok: false, reason: "余额接口没有返回 balance_infos" };
  }

  const items = infos.filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
  if (items.length === 0) {
    return { ok: false, reason: "余额接口的 balance_infos 不是对象数组" };
  }

  const chosen =
    items.find((item) => readCurrency(item.currency) === "CNY") ?? items[0];
  const currency = readCurrency(chosen.currency);
  const totalFen = toOptionalFen(chosen.total_balance);
  if (totalFen === null) {
    return { ok: false, reason: "余额接口没有返回可读的 total_balance" };
  }

  const isAvailable =
    typeof record.is_available === "boolean" ? record.is_available : null;
  const summary = JSON.stringify({
    is_available: isAvailable,
    balance_infos: items.map((item) => ({
      currency: readCurrency(item.currency),
      total_balance: typeof item.total_balance === "string" ? item.total_balance : null,
      granted_balance:
        typeof item.granted_balance === "string" ? item.granted_balance : null,
      topped_up_balance:
        typeof item.topped_up_balance === "string" ? item.topped_up_balance : null,
    })),
  }).slice(0, 2000);

  return {
    ok: true,
    balance: {
      currency,
      totalFen,
      grantedFen: toOptionalFen(chosen.granted_balance),
      toppedUpFen: toOptionalFen(chosen.topped_up_balance),
      isAvailable,
      summary,
    },
  };
}

function describeFetchError(error: unknown): { status: BalanceFetchStatus; reason: string } {
  if (!(error instanceof Error)) {
    return { status: "unavailable", reason: "无法连接 DeepSeek 余额接口" };
  }

  if (error.name === "TimeoutError" || error.name === "AbortError") {
    return { status: "unavailable", reason: "DeepSeek 余额接口请求超时" };
  }

  const cause = (error as Error & { cause?: { code?: string } }).cause;
  switch (cause?.code) {
    case "ECONNREFUSED":
      return { status: "unavailable", reason: "连不上 DeepSeek 余额接口（连接被拒绝）" };
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return { status: "unavailable", reason: "无法解析 api.deepseek.com（检查网络）" };
    case "CERT_HAS_EXPIRED":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
      return { status: "unavailable", reason: "DeepSeek 证书校验失败" };
    default:
      return {
        status: "unavailable",
        reason: `DeepSeek 余额接口网络失败：${error.message.slice(0, 160)}`,
      };
  }
}

/**
 * 调一次余额接口。网络 / 超时记 unavailable；HTTP 错误、非 JSON、结构不对记
 * failed。两者都不写假数，只把原因交给调用方记运行记录。
 */
export async function fetchDeepSeekBalance(
  apiKey: string,
  deps: BalanceFetchDeps = {},
): Promise<BalanceFetchResult> {
  const key = apiKey.trim();
  if (!key) return { status: "skipped", reason: "没有配置 DeepSeek API Key" };

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 10_000;

  let response: Response;
  try {
    response = await fetchImpl(DEEPSEEK_BALANCE_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return describeFetchError(error);
  }

  if (!response.ok) {
    const hint =
      response.status === 401 || response.status === 403
        ? "DeepSeek 余额接口鉴权失败（API Key 无效或权限不足）"
        : `DeepSeek 余额接口返回 HTTP ${response.status}`;
    return { status: "failed", reason: hint };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { status: "failed", reason: "DeepSeek 余额接口返回的不是 JSON" };
  }

  const parsed = parseDeepSeekBalance(payload);
  if (!parsed.ok) return { status: "failed", reason: parsed.reason };
  return { status: "ok", balance: parsed.balance };
}
