import { and, desc, eq, gte, lt } from "drizzle-orm";

import { localDateKey, localDayRange } from "@/lib/commerce";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { loginStatusSnapshots } from "@/server/db/schema";
import { createXianyuAuth, jwtExpiryMs, xianyuAutoLoginConfigured } from "@/shared/contracts/xianyu-auth";

import {
  createOpsNotifiersFromEnv,
  notifyAll,
  type FetchLike,
  type OpsAlertEvent,
  type OpsNotifier,
} from "./ops-health";
import { defaultAlertHistoryFile } from "./ops-status";

/**
 * 运营登录状态（ADR-109）。
 *
 * 只做只读探活：本机发布桥接打开发布页看是否跳登录、闲鱼工具 token 有效期、
 * RAGFlow / LightRAG 的只读健康接口。拿不到就记 `unknown` 与原因，不猜、
 * 不自动扫码、不刷新 token、不存 Cookie / 密码 / token / 二维码。
 *
 * 快照只增不删；页面读每个平台最新一条。
 */

export const LOGIN_STATUS_PLATFORMS = [
  "douyin",
  "xiaohongshu",
  "wechat_channels",
  "wechat_mp",
  "xianyu",
  "deepseek",
  "ragflow",
  "lightrag",
] as const;

export type LoginStatusPlatform = (typeof LOGIN_STATUS_PLATFORMS)[number];
export type LoginStatusValue = "ok" | "missing" | "unknown";
export type LoginStatusSource = "ops-loop" | "manual" | "pre-publish";

/** 平台账号类：状态用「已登录 / 未登录」；服务类用「可用 / 未配置」。 */
export type LoginStatusKind = "account" | "service";

export interface LoginStatusPlatformMeta {
  label: string;
  kind: LoginStatusKind;
  /** 检测方式，展示在页面「检测方式」列。 */
  method: string;
  /** 去登录 / 恢复的入口说明；不自动扫码。 */
  hint: string;
}

export const LOGIN_STATUS_PLATFORM_META: Record<
  LoginStatusPlatform,
  LoginStatusPlatformMeta
> = {
  douyin: {
    label: "抖音",
    kind: "account",
    method: "本机桥接 · ego 只读打开创作中心，看是否跳登录",
    hint: "运行 npm run media:login，在 ego lite 的 media-publish-douyin Space 扫码后重试；不会自动扫码。",
  },
  xiaohongshu: {
    label: "小红书",
    kind: "account",
    method: "本机桥接 · ego 只读打开发布页，看是否跳登录 / 弹登录框",
    hint: "运行 npm run media:login，在 ego lite 的 media-publish-xiaohongshu Space 扫码后重试；不会自动扫码。",
  },
  wechat_channels: {
    label: "视频号",
    kind: "account",
    method: "本机桥接 · ego 只读打开视频号助手，看是否跳扫码页",
    hint: "运行 npm run media:login，在 ego lite 的 media-publish-wechat_mp Space 扫码登录视频号助手；不会自动扫码。",
  },
  wechat_mp: {
    label: "公众号",
    kind: "account",
    method: "本机桥接 · 公众号后台 token 或官方 API 凭据",
    hint: "页面模式：运行 npm run media:login，在 ego lite 的 media-publish-wechat_mp Space 扫码登录公众号后台。官方接口模式：在 .env.local 配 WECHAT_MP_APPID / WECHAT_MP_APPSECRET。",
  },
  xianyu: {
    label: "闲鱼",
    kind: "account",
    method: "本机工具 token 有效期（只读，不自动续期）",
    hint: "在本机闲鱼工具里重新扫码登录，再运行 npm run xianyu:auth 写入登录态；不会自动扫码。",
  },
  deepseek: {
    label: "DeepSeek 平台",
    kind: "account",
    method: "本机桥接 · ego 只读打开 platform.deepseek.com 用量页，检查登录令牌",
    hint: "在 ego lite 的 media-publish-wechat_mp Space 打开 platform.deepseek.com 登录一次；用量与花费采集只读，不会自动登录或绕验证码。",
  },
  ragflow: {
    label: "RAGFlow",
    kind: "service",
    method: "只读探活 GET /v1/system/version",
    hint: "确认 .env.local 的 RAGFLOW_BASE_URL 与 RAGFLOW_API_KEY，且服务已启动。",
  },
  lightrag: {
    label: "LightRAG",
    kind: "service",
    method: "只读探活 GET /health",
    hint: "确认 .env.local 的 LIGHTRAG_BASE_URL 与 LIGHTRAG_API_KEY，且服务已启动。",
  },
};

export const LOGIN_ACCOUNT_PLATFORMS: readonly LoginStatusPlatform[] = [
  "douyin",
  "xiaohongshu",
  "wechat_channels",
  "wechat_mp",
  "xianyu",
  "deepseek",
];

export interface LoginStatusResult {
  platform: LoginStatusPlatform;
  status: LoginStatusValue;
  detail: string | null;
  checkedAt: string;
}

export interface LoginStatusView {
  platform: LoginStatusPlatform;
  status: LoginStatusValue;
  detail: string | null;
  /** 从没检测过时为 null。 */
  checkedAt: string | null;
  label: string;
  kind: LoginStatusKind;
  method: string;
  hint: string;
  /** 状态中文：账号类是已登录 / 未登录；服务类是可用 / 未配置。 */
  statusText: string;
  source: LoginStatusSource | null;
}

export function loginStatusText(
  platform: LoginStatusPlatform,
  status: LoginStatusValue,
): string {
  const kind = LOGIN_STATUS_PLATFORM_META[platform].kind;
  if (status === "unknown") return "未知";
  if (kind === "service") return status === "ok" ? "可用" : "未配置 / 不可用";
  return status === "ok" ? "已登录" : "未登录";
}

const MAX_DETAIL = 300;

function clampDetail(detail: string | null | undefined): string | null {
  const text = (detail ?? "").trim();
  return text ? text.slice(0, MAX_DETAIL) : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export interface LoginProbeOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  now?: Date;
  /** 单次探活超时；桥接要开浏览器，给得比普通接口长。 */
  bridgeTimeoutMs?: number;
  /** 测试注入：显式覆盖桥接地址 / token；`null` 表示按未配置处理。 */
  bridgeBaseUrl?: string | null;
  bridgeToken?: string | null;
  /** 测试注入：传 `null` 表示完全不读本机登录态文件。 */
  xianyuTokenFile?: string | null;
  /** 只检测指定平台；不传时八个都查（发布前预检用单项，避免多开浏览器）。 */
  platforms?: readonly LoginStatusPlatform[];
}

export type LoginProbe = (options?: LoginProbeOptions) => Promise<LoginStatusResult[]>;

// 桥接已把所有 ego 调用串行化（ADR-131），登录检测可能排在一次发布之后；
// 超时覆盖「排队 + 检测本身」，避免排队时被平台侧提前判成请求失败。
const DEFAULT_BRIDGE_TIMEOUT_MS = 600_000;
const SERVICE_TIMEOUT_MS = 5_000;

function bridgeConfig(options: LoginProbeOptions): { base: string; token: string } | null {
  const env = options.env ?? process.env;
  const base =
    options.bridgeBaseUrl === undefined
      ? env.MEDIA_BRIDGE_BASE_URL?.trim() ?? ""
      : options.bridgeBaseUrl?.trim() ?? "";
  const token =
    options.bridgeToken === undefined
      ? env.MEDIA_BRIDGE_TOKEN?.trim() ?? ""
      : options.bridgeToken?.trim() ?? "";
  return base && token ? { base: base.replace(/\/+$/, ""), token } : null;
}

/**
 * 一次桥接请求同时问四个图文 / 视频平台；桥接只打开页面看登录跳转，
 * 不扫码、不填表、不点发布。桥接不可达 / 返回异常时整组记 unknown。
 */
async function probeBridgePlatforms(
  options: LoginProbeOptions,
  platforms: readonly LoginStatusPlatform[],
  nowIso: string,
): Promise<Map<LoginStatusPlatform, LoginStatusResult>> {
  const results = new Map<LoginStatusPlatform, LoginStatusResult>();
  const config = bridgeConfig(options);
  if (!config) {
    for (const platform of platforms) {
      results.set(platform, {
        platform,
        status: "unknown",
        detail: "没有配置本机发布桥接（MEDIA_BRIDGE_BASE_URL / MEDIA_BRIDGE_TOKEN），无法判断登录态",
        checkedAt: nowIso,
      });
    }
    return results;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let payload: Record<string, unknown> | null = null;
  let failure: string | null = null;
  try {
    const response = await fetchImpl(`${config.base}/login-status`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ platforms }),
      signal: AbortSignal.timeout(options.bridgeTimeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      failure = `本机桥接鉴权失败（HTTP ${response.status}）`;
    } else if (!response.ok) {
      failure = `本机桥接返回 HTTP ${response.status}`;
    } else {
      payload = record(await response.json().catch(() => null));
    }
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    failure = aborted ? "本机桥接探活超时" : "本机桥接不可达";
  }

  const list = record(payload?.platforms);
  for (const platform of platforms) {
    if (failure) {
      results.set(platform, {
        platform,
        status: "unknown",
        detail: failure,
        checkedAt: nowIso,
      });
      continue;
    }
    const item = record(list[platform]);
    const loggedIn = item.loggedIn;
    if (loggedIn === true) {
      results.set(platform, {
        platform,
        status: "ok",
        detail: clampDetail(typeof item.detail === "string" ? item.detail : "页面可正常打开"),
        checkedAt: nowIso,
      });
    } else if (loggedIn === false) {
      results.set(platform, {
        platform,
        status: "missing",
        detail: clampDetail(
          typeof item.detail === "string" ? item.detail : "打开发布页跳到了登录页",
        ),
        checkedAt: nowIso,
      });
    } else {
      results.set(platform, {
        platform,
        status: "unknown",
        detail: clampDetail(
          typeof item.detail === "string" && item.detail
            ? item.detail
            : "桥接没有给出明确登录态",
        ),
        checkedAt: nowIso,
      });
    }
  }
  return results;
}

/** 闲鱼只读工具 token，不触发续期；有效期读不到就不猜。自动登录凭据只报可用性。 */
async function probeXianyu(
  options: LoginProbeOptions,
  now: Date,
): Promise<LoginStatusResult> {
  const env = options.env ?? process.env;
  const nowIso = now.toISOString();
  const autoLogin = xianyuAutoLoginConfigured(env);
  const autoLoginText = autoLogin
    ? "自动登录可用（已配置本机账号密码，检测本身不触发登录）"
    : "自动登录不可用（未配置 XIANYU_ADMIN_PASSWORD）";
  const auth = createXianyuAuth({
    env,
    tokenFile: options.xianyuTokenFile,
    fetchImpl: (options.fetchImpl ?? fetch) as typeof fetch,
    now: () => now.getTime(),
    cacheTtlMs: 0,
  });
  const info = await auth.getToken();
  if (!info) {
    return {
      platform: "xianyu",
      status: "missing",
      detail: `没有本机闲鱼工具登录态（data/xianyu-auth.json 或 XIANYU_BRIDGE_TOKEN）；${autoLoginText}`,
      checkedAt: nowIso,
    };
  }

  const expiresAt = info.expiresAt ? Date.parse(info.expiresAt) : jwtExpiryMs(info.token);
  if (expiresAt === null || Number.isNaN(expiresAt)) {
    return {
      platform: "xianyu",
      status: "unknown",
      detail: `本机工具 token 存在，但读不到有效期，未验证；${autoLoginText}`,
      checkedAt: nowIso,
    };
  }
  if (expiresAt <= now.getTime()) {
    return {
      platform: "xianyu",
      status: info.refreshToken ? "unknown" : "missing",
      detail: info.refreshToken
        ? `本机工具 token 已过期，仍有 refresh_token；${autoLoginText}`
        : `本机工具 token 已过期，需要重新登录；${autoLoginText}`,
      checkedAt: nowIso,
    };
  }
  const hours = Math.max(1, Math.round((expiresAt - now.getTime()) / 3_600_000));
  return {
    platform: "xianyu",
    status: "ok",
    detail: `本机工具 token 有效，约剩 ${hours} 小时；${autoLoginText}`,
    checkedAt: nowIso,
  };
}

async function probeService(
  platform: "ragflow" | "lightrag",
  options: LoginProbeOptions,
  now: Date,
): Promise<LoginStatusResult> {
  const env = options.env ?? process.env;
  const nowIso = now.toISOString();
  const isRagflow = platform === "ragflow";
  const base = (isRagflow ? env.RAGFLOW_BASE_URL : env.LIGHTRAG_BASE_URL)
    ?.trim()
    .replace(/\/+$/, "");
  if (!base) {
    return {
      platform,
      status: "missing",
      detail: isRagflow ? "未配置 RAGFLOW_BASE_URL" : "未配置 LIGHTRAG_BASE_URL",
      checkedAt: nowIso,
    };
  }
  const headers: Record<string, string> = {};
  if (isRagflow) {
    const key = env.RAGFLOW_API_KEY?.trim();
    if (key) headers.Authorization = `Bearer ${key}`;
  } else {
    const key = env.LIGHTRAG_API_KEY?.trim();
    if (key) headers["X-API-Key"] = key;
  }

  try {
    const response = await (options.fetchImpl ?? fetch)(
      isRagflow ? `${base}/v1/system/version` : `${base}/health`,
      { headers, signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS), cache: "no-store" },
    );
    if (response.ok) {
      return {
        platform,
        status: "ok",
        detail: `接口可达（HTTP ${response.status}）`,
        checkedAt: nowIso,
      };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        platform,
        status: "missing",
        detail: `鉴权失败（HTTP ${response.status}），检查 ${isRagflow ? "RAGFLOW" : "LIGHTRAG"}_API_KEY`,
        checkedAt: nowIso,
      };
    }
    return {
      platform,
      status: "unknown",
      detail: `接口返回 HTTP ${response.status}`,
      checkedAt: nowIso,
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      platform,
      status: "unknown",
      detail: aborted ? "接口请求超时" : "无法连接（服务可能没启动）",
      checkedAt: nowIso,
    };
  }
}

export interface XianyuPageSyncResult {
  ok: boolean;
  skipped: boolean;
  message: string;
  url?: string;
}

/**
 * 让 ego lite 里的闲鱼工具页面带上当前 token（ADR-114）。
 * 桥接只写 localStorage，不改工具代码、不输密码、不打印 token。
 */
async function syncXianyuToolPage(
  env: Record<string, string | undefined>,
  fetchImpl: FetchLike,
): Promise<XianyuPageSyncResult> {
  const base = (env.MEDIA_BRIDGE_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.MEDIA_BRIDGE_TOKEN ?? "").trim();
  if (!base || !token) {
    return {
      ok: false,
      skipped: true,
      message: "未配置本机发布桥接，工具页面未同步",
    };
  }
  try {
    const response = await fetchImpl(`${base}/xianyu/page-login`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(180_000),
    });
    if (response.status === 404) {
      return {
        ok: false,
        skipped: true,
        message: "本机桥接版本还没有提供工具页面登录接口（HTTP 404）",
      };
    }
    const payload = record(await response.json().catch(() => null));
    if (!response.ok) {
      return {
        ok: false,
        skipped: false,
        message: `本机桥接返回 HTTP ${response.status}`,
      };
    }
    return {
      ok: payload.ok === true,
      skipped: payload.skipped === true,
      message:
        typeof payload.message === "string" && payload.message
          ? payload.message
          : payload.ok === true
            ? "工具页面已带登录态"
            : "工具页面同步失败",
      url: typeof payload.url === "string" ? payload.url : undefined,
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      skipped: false,
      message: aborted ? "工具页面同步超时" : "本机桥接不可用",
    };
  }
}

export interface XianyuReloginOutcome {
  ok: boolean;
  status: LoginStatusValue;
  detail: string;
  via: "refresh" | "login" | null;
  expiresAt: string | null;
  /** 新 token 真实请求 `/api/v1/items` 读到的商品数；没验证为 null。 */
  itemCount: number | null;
  pageSync: XianyuPageSyncResult | null;
}

/**
 * 「重新登录」：跑同一条恢复链（refresh → 账号密码），验证新 token，
 * 再让 ego lite 的工具页面带上这份 token。失败如实返回原因。
 */
export async function reloginXianyu(
  options: LoginProbeOptions & { syncPage?: boolean } = {},
): Promise<XianyuReloginOutcome> {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const fetchImpl = (options.fetchImpl ?? fetch) as typeof fetch;
  const auth = createXianyuAuth({
    env,
    tokenFile: options.xianyuTokenFile,
    fetchImpl,
    now: () => now.getTime(),
    cacheTtlMs: 0,
  });

  let recovered;
  try {
    recovered = await auth.recover();
  } catch (error) {
    return {
      ok: false,
      status: "missing",
      detail: `自动登录失败：${error instanceof Error ? error.message : String(error)}`,
      via: null,
      expiresAt: null,
      itemCount: null,
      pageSync: null,
    };
  }

  const base = (env.XIANYU_BRIDGE_BASE_URL ?? "").trim().replace(/\/+$/, "");
  let itemCount: number | null = null;
  let verifyNote = "";
  if (base) {
    try {
      const response = await fetchImpl(`${base}/api/v1/items?page=1&page_size=100`, {
        headers: { Authorization: `Bearer ${recovered.token}` },
        signal: AbortSignal.timeout(8_000),
      });
      const payload = record(await response.json().catch(() => null));
      const code = Number(payload.code);
      if (response.ok && code !== 401 && Array.isArray(payload.items)) {
        itemCount = payload.items.length;
        verifyNote = `；/api/v1/items 读到 ${itemCount} 条商品`;
      } else {
        return {
          ok: false,
          status: "unknown",
          detail: `已换到新 token（${recovered.via === "refresh" ? "refresh_token 刷新" : "账号密码登录"}），但 /api/v1/items 未通过验证（HTTP ${response.status}${code ? `，code ${code}` : ""}）`,
          via: recovered.via,
          expiresAt: recovered.expiresAt,
          itemCount: null,
          pageSync: null,
        };
      }
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      return {
        ok: false,
        status: "unknown",
        detail: `已换到新 token（${recovered.via === "refresh" ? "refresh_token 刷新" : "账号密码登录"}），但商品接口${aborted ? "超时" : "不可用"}，未验证`,
        via: recovered.via,
        expiresAt: recovered.expiresAt,
        itemCount: null,
        pageSync: null,
      };
    }
  }

  const shouldSyncPage =
    options.syncPage ??
    (options.env === undefined &&
      options.fetchImpl === undefined &&
      options.xianyuTokenFile === undefined);
  const pageSync = shouldSyncPage ? await syncXianyuToolPage(env, fetchImpl) : null;
  const pageNote = pageSync ? `；工具页面：${pageSync.message}` : "";
  const expiry = recovered.expiresAt ? Date.parse(recovered.expiresAt) : null;
  const hours =
    expiry === null || Number.isNaN(expiry)
      ? null
      : Math.max(1, Math.round((expiry - now.getTime()) / 3_600_000));

  return {
    ok: true,
    status: "ok",
    detail: `自动登录成功（${recovered.via === "refresh" ? "refresh_token 刷新" : "账号密码登录"}）${hours === null ? "" : `，token 有效期约 ${hours} 小时`}${verifyNote}${pageNote}`,
    via: recovered.via,
    expiresAt: recovered.expiresAt,
    itemCount,
    pageSync,
  };
}

/** 八个平台并发探活，结果顺序固定，方便页面与测试直接比对。 */
export async function probeLoginStatuses(
  options: LoginProbeOptions = {},
): Promise<LoginStatusResult[]> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const selected = options.platforms?.length ? options.platforms : LOGIN_STATUS_PLATFORMS;
  const bridgePlatforms = selected.filter(
    (platform) =>
      LOGIN_STATUS_PLATFORM_META[platform].kind === "account" && platform !== "xianyu",
  );
  const [bridgeResults, xianyu, ragflow, lightrag] = await Promise.all([
    probeBridgePlatforms(options, bridgePlatforms, nowIso),
    selected.includes("xianyu")
      ? probeXianyu(options, now)
      : Promise.resolve(null),
    selected.includes("ragflow")
      ? probeService("ragflow", options, now)
      : Promise.resolve(null),
    selected.includes("lightrag")
      ? probeService("lightrag", options, now)
      : Promise.resolve(null),
  ]);

  const byPlatform = new Map<LoginStatusPlatform, LoginStatusResult>(bridgeResults);
  if (xianyu) byPlatform.set("xianyu", xianyu);
  if (ragflow) byPlatform.set("ragflow", ragflow);
  if (lightrag) byPlatform.set("lightrag", lightrag);

  return selected.map(
    (platform) =>
      byPlatform.get(platform) ?? {
        platform,
        status: "unknown" as const,
        detail: "没有拿到检测结果",
        checkedAt: nowIso,
      },
  );
}

export function createLoginProbe(defaults: LoginProbeOptions = {}): LoginProbe {
  return (options: LoginProbeOptions = {}) =>
    probeLoginStatuses({ ...defaults, ...options });
}

/** 只增不删地写入快照；detail 超长截断，不抛业务异常。 */
export function recordLoginSnapshots(
  db: AppDatabase,
  ownerSub: string,
  results: readonly LoginStatusResult[],
  source: LoginStatusSource,
): void {
  if (results.length === 0) return;
  db.insert(loginStatusSnapshots)
    .values(
      results.map((result) => ({
        id: ulid(),
        ownerSub,
        platform: result.platform,
        checkedAt: result.checkedAt,
        status: result.status,
        detail: clampDetail(result.detail),
        source,
      })),
    )
    .run();
}

function toView(
  platform: LoginStatusPlatform,
  snapshot: {
    status: string;
    detail: string | null;
    checkedAt: string;
    source: string;
  } | null,
): LoginStatusView {
  const meta = LOGIN_STATUS_PLATFORM_META[platform];
  const status = (snapshot?.status ?? "unknown") as LoginStatusValue;
  return {
    platform,
    label: meta.label,
    kind: meta.kind,
    method: meta.method,
    hint: meta.hint,
    status,
    statusText: loginStatusText(platform, status),
    detail: snapshot?.detail ?? "还没有检测过",
    checkedAt: snapshot?.checkedAt ?? null,
    source: (snapshot?.source as LoginStatusSource | undefined) ?? null,
  };
}

/** 每个平台最新一条快照；从没检测过的平台返回 unknown + 「还没有检测过」。 */
export function latestLoginStatuses(
  db: AppDatabase,
  ownerSub: string,
): LoginStatusView[] {
  return LOGIN_STATUS_PLATFORMS.map((platform) => {
    const row = db
      .select({
        status: loginStatusSnapshots.status,
        detail: loginStatusSnapshots.detail,
        checkedAt: loginStatusSnapshots.checkedAt,
        source: loginStatusSnapshots.source,
      })
      .from(loginStatusSnapshots)
      .where(
        and(
          eq(loginStatusSnapshots.ownerSub, ownerSub),
          eq(loginStatusSnapshots.platform, platform),
        ),
      )
      .orderBy(desc(loginStatusSnapshots.checkedAt))
      .limit(1)
      .get();
    return toView(platform, row ?? null);
  });
}

export interface LoginStatusSnapshotView {
  id: string;
  platform: LoginStatusPlatform;
  label: string;
  status: LoginStatusValue;
  statusText: string;
  detail: string | null;
  checkedAt: string;
  source: LoginStatusSource;
}

export function listRecentLoginSnapshots(
  db: AppDatabase,
  ownerSub: string,
  limit = 30,
): LoginStatusSnapshotView[] {
  return db
    .select({
      id: loginStatusSnapshots.id,
      platform: loginStatusSnapshots.platform,
      status: loginStatusSnapshots.status,
      detail: loginStatusSnapshots.detail,
      checkedAt: loginStatusSnapshots.checkedAt,
      source: loginStatusSnapshots.source,
    })
    .from(loginStatusSnapshots)
    .where(eq(loginStatusSnapshots.ownerSub, ownerSub))
    .orderBy(desc(loginStatusSnapshots.checkedAt))
    .limit(limit)
    .all()
    .map((row) => {
      const platform = row.platform as LoginStatusPlatform;
      const status = row.status as LoginStatusValue;
      return {
        id: row.id,
        platform,
        label: LOGIN_STATUS_PLATFORM_META[platform]?.label ?? platform,
        status,
        statusText: LOGIN_STATUS_PLATFORM_META[platform]
          ? loginStatusText(platform, status)
          : status,
        detail: row.detail,
        checkedAt: row.checkedAt,
        source: row.source as LoginStatusSource,
      };
    });
}

/** 发布前 / 页面刷新 / 每日循环共用的「检测并写一条快照」。 */
export async function checkPlatformLogins(
  db: AppDatabase,
  ownerSub: string,
  options: LoginProbeOptions & {
    source: LoginStatusSource;
    probe?: LoginProbe;
  },
): Promise<LoginStatusResult[]> {
  const probe = options.probe ?? probeLoginStatuses;
  const results = await probe(options);
  recordLoginSnapshots(db, ownerSub, results, options.source);
  return results;
}

export interface DailyLoginSnapshotResult {
  checked: boolean;
  reason: string | null;
  results: LoginStatusResult[];
}

/**
 * 运营循环每天只记一次：当天已有 `ops-loop` 快照就不再开浏览器。
 * 检测失败也写 unknown 快照，当天不反复重试；页面仍可手动刷新。
 */
export async function runDailyLoginSnapshot(
  db: AppDatabase,
  ownerSub: string,
  options: LoginProbeOptions & { probe?: LoginProbe; now?: Date },
): Promise<DailyLoginSnapshotResult> {
  const now = options.now ?? new Date();
  const range = localDayRange(localDateKey(now));
  const todaySnapshot = db
    .select({ id: loginStatusSnapshots.id })
    .from(loginStatusSnapshots)
    .where(
      and(
        eq(loginStatusSnapshots.ownerSub, ownerSub),
        eq(loginStatusSnapshots.source, "ops-loop"),
        gte(loginStatusSnapshots.checkedAt, range.start),
        lt(loginStatusSnapshots.checkedAt, range.end),
      ),
    )
    .limit(1)
    .get();
  if (todaySnapshot) {
    return { checked: false, reason: "今天已经检测过", results: [] };
  }

  const results = await checkPlatformLogins(db, ownerSub, {
    ...options,
    source: "ops-loop",
  });
  return { checked: true, reason: null, results };
}

/** 「立即刷新」冷却；同一进程内的并发请求合并成一次检测。 */
export const LOGIN_REFRESH_COOLDOWN_MS = 60_000;

const refreshInFlight = new Map<string, Promise<RefreshLoginStatusResult>>();

export interface RefreshLoginStatusResult {
  results: LoginStatusResult[];
  checkedAt: string;
  cooldown: boolean;
  retryAfterMs: number;
}

/**
 * 页面「立即刷新」：60 秒冷却 + 并发合并。冷却内返回最新快照，不再开浏览器。
 * 冷却按库里最近一条 `manual` 快照判断，多进程 / 重启后仍然有效。
 */
export async function refreshLoginStatuses(
  db: AppDatabase,
  ownerSub: string,
  options: LoginProbeOptions & { probe?: LoginProbe } = {},
): Promise<RefreshLoginStatusResult> {
  const inFlight = refreshInFlight.get(ownerSub);
  if (inFlight) return inFlight;

  const task = (async (): Promise<RefreshLoginStatusResult> => {
    const now = options.now ?? new Date();
    const latest = db
      .select({ checkedAt: loginStatusSnapshots.checkedAt })
      .from(loginStatusSnapshots)
      .where(
        and(
          eq(loginStatusSnapshots.ownerSub, ownerSub),
          eq(loginStatusSnapshots.source, "manual"),
        ),
      )
      .orderBy(desc(loginStatusSnapshots.checkedAt))
      .limit(1)
      .get();
    const lastMs = latest ? Date.parse(latest.checkedAt) : Number.NaN;
    const elapsed = Number.isFinite(lastMs) ? now.getTime() - lastMs : Infinity;
    if (elapsed < LOGIN_REFRESH_COOLDOWN_MS) {
      return {
        results: [],
        checkedAt: latest?.checkedAt ?? now.toISOString(),
        cooldown: true,
        retryAfterMs: Math.max(0, LOGIN_REFRESH_COOLDOWN_MS - elapsed),
      };
    }

    const results = await checkPlatformLogins(db, ownerSub, {
      ...options,
      now,
      source: "manual",
    });
    return {
      results,
      checkedAt: now.toISOString(),
      cooldown: false,
      retryAfterMs: 0,
    };
  })().finally(() => {
    refreshInFlight.delete(ownerSub);
  });

  refreshInFlight.set(ownerSub, task);
  return task;
}

export interface LoginBlockedPlatform {
  platform: LoginStatusPlatform;
  label: string;
  detail: string | null;
}

/** 发布前拦截通知：走现有 OpsNotifier 链（文件 + 本机弹窗 + 可选 webhook）。 */
export function buildLoginBlockedEvent(
  blocked: readonly LoginBlockedPlatform[],
  now: Date = new Date(),
): OpsAlertEvent {
  const labels = blocked.map((item) => item.label).join("、");
  const reasons = blocked
    .map((item) => (item.detail ? `${item.label}：${item.detail}` : item.label))
    .join("；");
  return {
    id: `login-blocked-${now.getTime()}`,
    at: now.toISOString(),
    kind: "down",
    check: "login",
    title: "发布前发现平台未登录，已跳过",
    message: `${labels} 未登录，本次没有执行该平台发布。${reasons}`,
    nextStep:
      "去登录后重新点发布：运行 npm run media:login（ego lite 里对应平台的 media-publish-xiaohongshu / media-publish-douyin / media-publish-wechat_mp Space 扫码），闲鱼用 npm run xianyu:auth；不会自动扫码。",
  };
}

export async function notifyLoginBlocked(
  blocked: readonly LoginBlockedPlatform[],
  options: {
    notifiers?: OpsNotifier[];
    env?: Record<string, string | undefined>;
    historyFile?: string;
    now?: Date;
    platform?: NodeJS.Platform;
  } = {},
): Promise<string[]> {
  if (blocked.length === 0) return [];
  const notifiers =
    options.notifiers ??
    createOpsNotifiersFromEnv({
      historyFile: options.historyFile ?? defaultAlertHistoryFile(),
      env: options.env,
      platform: options.platform,
    });
  return notifyAll(notifiers, buildLoginBlockedEvent(blocked, options.now));
}
