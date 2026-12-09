/**
 * 闲鱼本机工具登录态（ADR-098 / ADR-114）。
 *
 * token 不再只从 `.env.local` 读，而是：
 * 1. 优先读本地文件 `data/xianyu-auth.json`（30 秒内存缓存，data/ 已 gitignore）；
 * 2. 文件不存在时回落到 `XIANYU_BRIDGE_TOKEN` 环境变量（兜底，不自动续期）；
 * 3. 请求遇到 401 时用文件里的 refresh_token 调工具的 `/api/v1/auth/refresh`
 *    换新 token，写回文件后重试一次；并发刷新只跑一个 Promise（single-flight）；
 * 4. refresh 失败 / refresh token 过期 / 文件没有可用 access 时，用
 *    `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD` 调
 *    `/api/v1/auth/login` 换新 access + refresh，同样写回文件；并发登录也只跑一个，
 *    失败后进程内冷却 5 分钟，不反复尝试锁号。
 *
 * 这个文件只碰本地文件与 HTTP，不连数据库、不写日志；任何凭证都不进代码、
 * 文档、测试或审计。错误信息里也绝不包含密码。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** 本机登录态文件；`/data/` 已在 .gitignore 内。 */
export const XIANYU_TOKEN_FILE = "data/xianyu-auth.json";

/** 内存缓存时间：每个请求不必都读盘，30 秒够短，能及时看到别的进程写回的新 token。 */
export const XIANYU_TOKEN_CACHE_MS = 30_000;

/** ops-loop 每轮检查：剩余有效期低于 6 小时就续期。 */
export const XIANYU_TOKEN_REFRESH_THRESHOLD_MS = 6 * 60 * 60 * 1000;

const REFRESH_TIMEOUT_MS = 15_000;
const LOGIN_TIMEOUT_MS = 15_000;

/** 密码登录失败后的进程内冷却：期间不再发登录请求，避免反复试错锁号。 */
export const XIANYU_LOGIN_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;

export interface XianyuTokenState {
  accessToken: string;
  refreshToken: string | null;
  /** access token 的 JWT exp。 */
  expiresAt: string | null;
  /** refresh token 的 JWT exp；过久没续期时需要重新登录。 */
  refreshExpiresAt: string | null;
  refreshedAt: string;
}

export interface XianyuTokenInfo {
  token: string;
  source: "file" | "env";
  expiresAt: string | null;
  refreshToken: string | null;
}

export interface XianyuRefreshResult {
  token: string;
  expiresAt: string | null;
  refreshExpiresAt: string | null;
  refreshedAt: string;
}

export interface XianyuEnsureFreshResult {
  refreshed: boolean;
  reason: string | null;
  source: "file" | "env" | "none";
  expiresAt: string | null;
  remainingMs: number | null;
  /** 真正换到新 token 时的路径；未换 token 为 null。 */
  via?: "refresh" | "login" | null;
}

export interface XianyuLoginResult {
  token: string;
  expiresAt: string | null;
  refreshExpiresAt: string | null;
  refreshedAt: string;
}

export interface XianyuRecoverResult extends XianyuLoginResult {
  /** refresh 优先；refresh 不可用时走账号密码登录。 */
  via: "refresh" | "login";
}

export interface XianyuAuthOptions {
  env?: Record<string, string | undefined>;
  /** 传 null 表示本次完全不读本地文件（单测注入 env 时用）。 */
  tokenFile?: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
}

export interface XianyuAuth {
  getToken(): Promise<XianyuTokenInfo | null>;
  refresh(): Promise<XianyuRefreshResult>;
  /** 只走账号密码登录，换新 access + refresh 并写回文件。 */
  login(): Promise<XianyuLoginResult>;
  /** 恢复链：refresh 优先，不可用或失败时用账号密码登录。 */
  recover(): Promise<XianyuRecoverResult>;
  ensureFresh(minRemainingMs?: number): Promise<XianyuEnsureFreshResult>;
  /** 是否配置了自动登录所需的账号密码。 */
  autoLoginConfigured(): boolean;
  clearCache(): void;
  /** 创建时注入的 fetch，实现单测与调用方共用同一个网络替身。 */
  fetch: typeof fetch;
}

export type XianyuFetchResult =
  | {
      ok: true;
      response: Response;
      source: "file" | "env";
      refreshed: boolean;
      /** 401 后真正恢复登录态的方式；没有恢复为 null。 */
      via?: "refresh" | "login" | null;
    }
  | {
      ok: false;
      kind: "missing-config" | "network";
      error: string;
      source: "file" | "env" | "none";
    };

/** 解析 JWT 的 exp（毫秒）；解析不了返回 null，不抛错。 */
export function jwtExpiryMs(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      exp?: unknown;
    };
    return typeof parsed.exp === "number" && Number.isFinite(parsed.exp)
      ? parsed.exp * 1000
      : null;
  } catch {
    return null;
  }
}

function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

function readTokenState(file: string | null): XianyuTokenState | null {
  if (!file) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<XianyuTokenState>;
    if (typeof parsed.accessToken !== "string" || !parsed.accessToken.trim()) return null;
    return {
      accessToken: parsed.accessToken.trim(),
      refreshToken:
        typeof parsed.refreshToken === "string" && parsed.refreshToken.trim()
          ? parsed.refreshToken.trim()
          : null,
      expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : null,
      refreshExpiresAt:
        typeof parsed.refreshExpiresAt === "string" ? parsed.refreshExpiresAt : null,
      refreshedAt:
        typeof parsed.refreshedAt === "string" ? parsed.refreshedAt : new Date().toISOString(),
    };
  } catch {
    // 文件缺失、半截写入或格式不对都当作没有；回落 env，不中断请求。
    return null;
  }
}

function writeTokenState(file: string, state: XianyuTokenState): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(temp, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows 上 chmod 可能不生效；文件仍在 gitignore 内，不阻断续期。
  }
}

/** 登录响应换成本地文件状态；供一次性初始化脚本复用。 */
export function buildXianyuTokenState(
  accessToken: string,
  refreshToken: string,
  nowMs: number = Date.now(),
): XianyuTokenState {
  const accessExpiry = jwtExpiryMs(accessToken);
  const refreshExpiry = jwtExpiryMs(refreshToken);
  return {
    accessToken,
    refreshToken,
    expiresAt: isoOrNull(accessExpiry),
    refreshExpiresAt: isoOrNull(refreshExpiry),
    refreshedAt: new Date(nowMs).toISOString(),
  };
}

export function writeXianyuTokenState(state: XianyuTokenState, tokenFile = XIANYU_TOKEN_FILE): void {
  writeTokenState(tokenFile, state);
}

function baseUrlOf(env: Record<string, string | undefined>): string {
  return (env.XIANYU_BRIDGE_BASE_URL ?? "").trim().replace(/\/+$/, "");
}

export interface XianyuCredentials {
  username: string;
  password: string;
}

/**
 * 自动登录凭据只从环境读取（`.env.local`，已 gitignore）；
 * 用户名缺省 admin，密码为空视为未配置。
 */
export function xianyuCredentials(
  env: Record<string, string | undefined> = process.env,
): XianyuCredentials | null {
  const username = (env.XIANYU_ADMIN_USERNAME ?? "").trim() || "admin";
  const password = env.XIANYU_ADMIN_PASSWORD ?? "";
  return password ? { username, password } : null;
}

export function xianyuAutoLoginConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return xianyuCredentials(env) !== null;
}

/** 过期时间字符串是否已经过去；解析不了按未知（false）。 */
function isExpired(iso: string | null, now: number): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms <= now;
}

/**
 * 本机工具的鉴权失败有两种形状：
 * - HTTP 401（部分代理 / 路由）；
 * - HTTP 200 + `{ success:false, code:401, message:"Could not validate credentials" }`
 *   （工具自己的统一业务响应，实测走的是这条）。
 * 用 clone 读 body，不消费调用方要用的 Response。
 */
async function isUnauthorizedResponse(response: Response): Promise<boolean> {
  if (response.status === 401) return true;
  if (!response.ok) return false;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) return false;
  try {
    const payload = (await response.clone().json()) as { code?: unknown };
    const code = typeof payload.code === "string" ? Number(payload.code) : payload.code;
    return code === 401;
  } catch {
    return false;
  }
}

export function createXianyuAuth(options: XianyuAuthOptions = {}): XianyuAuth {
  const resolveEnv = () => options.env ?? process.env;
  const resolveFile = () =>
    options.tokenFile === undefined ? XIANYU_TOKEN_FILE : options.tokenFile;
  const nowMs = () => options.now?.() ?? Date.now();
  const cacheTtl = options.cacheTtlMs ?? XIANYU_TOKEN_CACHE_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  let cached: { at: number; info: XianyuTokenInfo } | null = null;
  let refreshInFlight: Promise<XianyuRefreshResult> | null = null;
  let loginInFlight: Promise<XianyuLoginResult> | null = null;
  let lastLoginFailure: { at: number; message: string } | null = null;

  function autoLoginConfigured(): boolean {
    return xianyuAutoLoginConfigured(resolveEnv());
  }

  async function getToken(): Promise<XianyuTokenInfo | null> {
    const current = nowMs();
    if (cached && current - cached.at < cacheTtl) return cached.info;

    const file = resolveFile();
    const state = readTokenState(file);
    if (state) {
      const info: XianyuTokenInfo = {
        token: state.accessToken,
        source: "file",
        expiresAt: state.expiresAt ?? isoOrNull(jwtExpiryMs(state.accessToken)),
        refreshToken: state.refreshToken,
      };
      cached = { at: current, info };
      return info;
    }

    const envToken = (resolveEnv().XIANYU_BRIDGE_TOKEN ?? "").trim();
    if (envToken) {
      const info: XianyuTokenInfo = {
        token: envToken,
        source: "env",
        expiresAt: isoOrNull(jwtExpiryMs(envToken)),
        refreshToken: null,
      };
      cached = { at: current, info };
      return info;
    }

    cached = null;
    return null;
  }

  async function refresh(): Promise<XianyuRefreshResult> {
    if (refreshInFlight) return refreshInFlight;

    const task = (async (): Promise<XianyuRefreshResult> => {
      const file = resolveFile();
      const state = readTokenState(file);
      if (!state?.refreshToken) {
        throw new Error("没有可用的 refresh_token，请重新初始化闲鱼登录态");
      }
      const base = baseUrlOf(resolveEnv());
      if (!base) throw new Error("未配置 XIANYU_BRIDGE_BASE_URL，无法刷新闲鱼登录态");

      let response: Response;
      try {
        response = await fetchImpl(`${base}/api/v1/auth/refresh`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${state.refreshToken}`,
            "Content-Type": "application/json",
          },
          body: "{}",
          signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
        });
      } catch (error) {
        throw new Error(
          `刷新闲鱼登录态失败：本机工具不可用（${error instanceof Error ? error.message : String(error)}）`,
        );
      }

      if (!response.ok) {
        throw new Error(`刷新闲鱼登录态失败：本机工具返回 ${response.status}`);
      }

      let payload: {
        success?: unknown;
        message?: unknown;
        token?: unknown;
        refresh_token?: unknown;
      };
      try {
        payload = (await response.json()) as typeof payload;
      } catch {
        throw new Error("刷新闲鱼登录态失败：本机工具返回的不是 JSON");
      }

      const nextToken = typeof payload.token === "string" ? payload.token.trim() : "";
      if (payload.success !== true || !nextToken) {
        const message =
          typeof payload.message === "string" && payload.message
            ? payload.message
            : "刷新接口未返回新 token";
        throw new Error(`刷新闲鱼登录态失败：${message}`);
      }

      const nextRefresh =
        typeof payload.refresh_token === "string" && payload.refresh_token.trim()
          ? payload.refresh_token.trim()
          : state.refreshToken;
      const refreshedAtMs = nowMs();
      const next: XianyuTokenState = {
        accessToken: nextToken,
        refreshToken: nextRefresh,
        expiresAt: isoOrNull(jwtExpiryMs(nextToken)),
        refreshExpiresAt: isoOrNull(jwtExpiryMs(nextRefresh)) ?? state.refreshExpiresAt,
        refreshedAt: new Date(refreshedAtMs).toISOString(),
      };
      if (file) writeTokenState(file, next);

      const info: XianyuTokenInfo = {
        token: next.accessToken,
        source: "file",
        expiresAt: next.expiresAt,
        refreshToken: next.refreshToken,
      };
      cached = { at: refreshedAtMs, info };
      return {
        token: next.accessToken,
        expiresAt: next.expiresAt,
        refreshExpiresAt: next.refreshExpiresAt,
        refreshedAt: next.refreshedAt,
      };
    })();

    refreshInFlight = task.finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  /**
   * 账号密码登录（兜底）。成功写回 token 文件并清掉失败冷却；
   * 失败只保留原因，5 分钟内不再尝试，避免反复登录锁号。
   */
  async function login(): Promise<XianyuLoginResult> {
    if (loginInFlight) return loginInFlight;

    const credentials = xianyuCredentials(resolveEnv());
    if (!credentials) {
      throw new Error("未配置 XIANYU_ADMIN_PASSWORD，无法自动登录闲鱼工具");
    }
    const base = baseUrlOf(resolveEnv());
    if (!base) throw new Error("未配置 XIANYU_BRIDGE_BASE_URL，无法自动登录闲鱼工具");

    const current = nowMs();
    if (
      lastLoginFailure &&
      current - lastLoginFailure.at < XIANYU_LOGIN_FAILURE_COOLDOWN_MS
    ) {
      const waitMinutes = Math.max(
        1,
        Math.ceil(
          (XIANYU_LOGIN_FAILURE_COOLDOWN_MS - (current - lastLoginFailure.at)) / 60_000,
        ),
      );
      throw new Error(
        `自动登录刚失败过，${waitMinutes} 分钟后再试：${lastLoginFailure.message}`,
      );
    }

    const task = (async (): Promise<XianyuLoginResult> => {
      let response: Response;
      try {
        response = await fetchImpl(`${base}/api/v1/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: credentials.username,
            password: credentials.password,
          }),
          signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
        });
      } catch (error) {
        throw new Error(
          `自动登录失败：本机工具不可用（${error instanceof Error ? error.message : String(error)}）`,
        );
      }

      if (!response.ok) {
        throw new Error(`自动登录失败：本机工具返回 ${response.status}`);
      }

      let payload: {
        success?: unknown;
        message?: unknown;
        token?: unknown;
        refresh_token?: unknown;
      };
      try {
        payload = (await response.json()) as typeof payload;
      } catch {
        throw new Error("自动登录失败：本机工具返回的不是 JSON");
      }

      const nextToken = typeof payload.token === "string" ? payload.token.trim() : "";
      if (payload.success !== true || !nextToken) {
        const message =
          typeof payload.message === "string" && payload.message
            ? payload.message
            : "登录接口未返回新 token";
        throw new Error(`自动登录失败：${message}`);
      }
      const nextRefresh =
        typeof payload.refresh_token === "string" ? payload.refresh_token.trim() : "";
      if (!nextRefresh) {
        throw new Error("自动登录失败：工具没有返回 refresh_token，无法继续自动续期");
      }

      const refreshedAtMs = nowMs();
      const next = buildXianyuTokenState(nextToken, nextRefresh, refreshedAtMs);
      const file = resolveFile();
      if (file) writeTokenState(file, next);

      const info: XianyuTokenInfo = {
        token: next.accessToken,
        source: "file",
        expiresAt: next.expiresAt,
        refreshToken: next.refreshToken,
      };
      cached = { at: refreshedAtMs, info };
      lastLoginFailure = null;
      return {
        token: next.accessToken,
        expiresAt: next.expiresAt,
        refreshExpiresAt: next.refreshExpiresAt,
        refreshedAt: next.refreshedAt,
      };
    })();

    loginInFlight = task.then(
      (result) => {
        loginInFlight = null;
        return result;
      },
      (error) => {
        loginInFlight = null;
        lastLoginFailure = {
          at: nowMs(),
          message: error instanceof Error ? error.message : String(error),
        };
        throw error;
      },
    );
    return loginInFlight;
  }

  /**
   * 恢复链：refresh 优先；refresh token 缺失 / 已过期 / 刷新失败时用账号密码登录。
   * 两边都失败时把两个原因一起抛出，方便页面显示到底卡在哪一步。
   */
  async function recover(): Promise<XianyuRecoverResult> {
    const state = readTokenState(resolveFile());
    const now = nowMs();
    const canRefresh =
      Boolean(state?.refreshToken) && !isExpired(state?.refreshExpiresAt ?? null, now);

    let refreshReason: string | null = null;
    if (canRefresh) {
      try {
        const result = await refresh();
        return { ...result, via: "refresh" };
      } catch (error) {
        refreshReason = error instanceof Error ? error.message : String(error);
      }
    } else if (state?.refreshToken) {
      refreshReason = "refresh_token 已过期";
    }

    try {
      const result = await login();
      return { ...result, via: "login" };
    } catch (error) {
      const loginReason = error instanceof Error ? error.message : String(error);
      throw new Error(
        refreshReason ? `${refreshReason}；${loginReason}` : loginReason,
      );
    }
  }

  async function ensureFresh(
    minRemainingMs: number = XIANYU_TOKEN_REFRESH_THRESHOLD_MS,
  ): Promise<XianyuEnsureFreshResult> {
    const info = await getToken();
    if (!info) {
      if (autoLoginConfigured()) {
        try {
          const result = await login();
          const nextExpiry = result.expiresAt ? Date.parse(result.expiresAt) : null;
          return {
            refreshed: true,
            reason: null,
            source: "file",
            expiresAt: result.expiresAt,
            remainingMs:
              nextExpiry === null || Number.isNaN(nextExpiry) ? null : nextExpiry - nowMs(),
            via: "login",
          };
        } catch (error) {
          return {
            refreshed: false,
            reason: error instanceof Error ? error.message : String(error),
            source: "none",
            expiresAt: null,
            remainingMs: null,
            via: null,
          };
        }
      }
      return {
        refreshed: false,
        reason: "未配置闲鱼登录态（data/xianyu-auth.json 与 XIANYU_BRIDGE_TOKEN 都不存在）",
        source: "none",
        expiresAt: null,
        remainingMs: null,
        via: null,
      };
    }

    const expiry = info.expiresAt ? Date.parse(info.expiresAt) : null;
    const remainingMs = expiry === null || Number.isNaN(expiry) ? null : expiry - nowMs();
    const freshEnough = remainingMs !== null && remainingMs >= minRemainingMs;

    if (info.source === "env" && freshEnough) {
      return {
        refreshed: false,
        reason: "当前 token 来自 XIANYU_BRIDGE_TOKEN，环境变量没有 refresh_token，无法自动续期",
        source: "env",
        expiresAt: info.expiresAt,
        remainingMs,
        via: null,
      };
    }
    if (info.source === "env" && !autoLoginConfigured()) {
      return {
        refreshed: false,
        reason: "当前 token 来自 XIANYU_BRIDGE_TOKEN，且未配置自动登录密码，无法自动续期",
        source: "env",
        expiresAt: info.expiresAt,
        remainingMs,
        via: null,
      };
    }

    if (info.source === "file" && freshEnough) {
      return {
        refreshed: false,
        reason: null,
        source: "file",
        expiresAt: info.expiresAt,
        remainingMs,
        via: null,
      };
    }

    // file 且快到期 / 已过期，或 env token 已过期：先 refresh，再密码登录。
    let refreshReason: string | null = null;
    if (info.source === "file") {
      try {
        const result = await refresh();
        const nextExpiry = result.expiresAt ? Date.parse(result.expiresAt) : null;
        return {
          refreshed: true,
          reason: null,
          source: "file",
          expiresAt: result.expiresAt,
          remainingMs:
            nextExpiry === null || Number.isNaN(nextExpiry) ? null : nextExpiry - nowMs(),
          via: "refresh",
        };
      } catch (error) {
        refreshReason = error instanceof Error ? error.message : String(error);
      }
    }

    try {
      const result = await login();
      const nextExpiry = result.expiresAt ? Date.parse(result.expiresAt) : null;
      return {
        refreshed: true,
        reason: null,
        source: "file",
        expiresAt: result.expiresAt,
        remainingMs:
          nextExpiry === null || Number.isNaN(nextExpiry) ? null : nextExpiry - nowMs(),
        via: "login",
      };
    } catch (error) {
      const loginReason = error instanceof Error ? error.message : String(error);
      return {
        refreshed: false,
        reason: refreshReason ? `${refreshReason}；${loginReason}` : loginReason,
        source: info.source,
        expiresAt: info.expiresAt,
        remainingMs,
        via: null,
      };
    }
  }

  return {
    getToken,
    refresh,
    login,
    recover,
    ensureFresh,
    autoLoginConfigured,
    clearCache: () => {
      cached = null;
    },
    fetch: fetchImpl,
  };
}

const defaultAuth = createXianyuAuth();

/** 全平台共用的运行时 token 读取器；每次调用时才读 env，避免启动顺序问题。 */
export function getXianyuToken(): Promise<XianyuTokenInfo | null> {
  return defaultAuth.getToken();
}

/** 主动续期：只在 refresh token 存在时可用。 */
export function refreshXianyuToken(): Promise<XianyuRefreshResult> {
  return defaultAuth.refresh();
}

/** 主动恢复：refresh 优先，失败 / 过期再用 .env.local 的账号密码登录。 */
export function recoverXianyuToken(): Promise<XianyuRecoverResult> {
  return defaultAuth.recover();
}

/** 只用账号密码换一次新 token（一次性初始化脚本与兜底共用）。 */
export function loginXianyu(): Promise<XianyuLoginResult> {
  return defaultAuth.login();
}

/** ops-loop 用的每日续期检查：剩余 < 6 小时就刷新。 */
export function ensureXianyuTokenFresh(
  minRemainingMs: number = XIANYU_TOKEN_REFRESH_THRESHOLD_MS,
): Promise<XianyuEnsureFreshResult> {
  return defaultAuth.ensureFresh(minRemainingMs);
}

/**
 * 带登录态地请求本机闲鱼工具：
 * 1. 每次请求读运行时 token（文件优先、env 兜底）；
 * 2. 401 且 token 来自文件时刷新一次并重试，最多重试一次；
 * 3. 任何失败都返回明确原因，调用方自己决定降级方式。
 */
export async function xianyuFetch(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    timeoutMs?: number;
    headers?: Record<string, string>;
    env?: Record<string, string | undefined>;
    tokenFile?: string | null;
    fetchImpl?: typeof fetch;
    auth?: XianyuAuth;
  } = {},
): Promise<XianyuFetchResult> {
  const env = options.env ?? process.env;
  const base = baseUrlOf(env);
  if (!base) {
    return {
      ok: false,
      kind: "missing-config",
      error: "未配置 XIANYU_BRIDGE_BASE_URL / XIANYU_BRIDGE_TOKEN",
      source: "none",
    };
  }

  const auth =
    options.auth ??
    createXianyuAuth({
      env,
      tokenFile: options.tokenFile,
      fetchImpl: options.fetchImpl,
    });
  const info = await auth.getToken();
  if (!info) {
    return {
      ok: false,
      kind: "missing-config",
      error: "未配置 XIANYU_BRIDGE_BASE_URL / XIANYU_BRIDGE_TOKEN",
      source: "none",
    };
  }

  const doFetch = (token: string) =>
    (options.fetchImpl ?? auth.fetch)(`${base}${path}`, {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...options.headers,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
    });

  let response: Response;
  try {
    response = await doFetch(info.token);
  } catch (error) {
    return {
      ok: false,
      kind: "network",
      error: `本机工具不可用：${error instanceof Error ? error.message : String(error)}`,
      source: info.source,
    };
  }

  if (await isUnauthorizedResponse(response)) {
    // token 来自文件，或没有文件但配了自动登录凭据，才值得走恢复链。
    const canRecover = info.source === "file" || auth.autoLoginConfigured();
    if (canRecover) {
      try {
        const next = await auth.recover();
        response = await doFetch(next.token);
        return { ok: true, response, source: "file", refreshed: true, via: next.via };
      } catch {
        // refresh 与密码登录都失败就保留原始响应，让调用方按「未授权」降级。
      }
    }
  }

  return { ok: true, response, source: info.source, refreshed: false, via: null };
}
