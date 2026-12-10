import { eq } from "drizzle-orm";

import { DomainError } from "../../domain/errors";
import type { AppDatabase } from "../db/client";
import { settings } from "../db/schema";

/**
 * 平台自动化暂停开关（ADR-124 / ADR-125）。
 *
 * 存在 `settings` 表的 `ops:platform-pause` 行里，值是明文 JSON，**故意不加密**：
 * 该开关要能被运营循环、媒体桥、看门狗等进程在没有 `SETTINGS_ENC_KEY` 的情况下
 * 直接读取；密钥轮换也不能让「暂停」失效。它不是密钥，不能放进加密配置。
 *
 * 结构：
 * - `active` 是全局总开关：一键停掉所有平台动作，应急用。
 * - `scopes` 按平台组分别暂停：`xianyu` / `media` / `metrics` / `radar` / `news` / `cost`。
 *   任一范围生效 = 全局总开关打开，或该范围的 `active=true`。
 *
 * 默认值（与 2026-12-10 主人的决定一致）：
 * - `xianyu` 永久暂停：闲鱼账号被永久限制后，闲鱼交付、上架、发货、私聊留言、
 *   token 刷新、闲鱼管家接口与闲鱼页面登录都不再自动执行。
 * - 其余范围默认运行；全局总开关默认关闭。
 *
 * fail-closed：开关行读不到、JSON 损坏、字段非法时，按「全部范围暂停」处理，
 * 不在不确定状态下继续对第三方平台账号执行自动动作。只有显式写入
 * `active=false` 才放行对应范围。
 */

export const PLATFORM_PAUSE_KEY = "ops:platform-pause";

export const PLATFORM_SCOPES = [
  "xianyu",
  "media",
  "metrics",
  "radar",
  "news",
  "cost",
] as const;

export type PlatformScope = (typeof PLATFORM_SCOPES)[number];

export interface PlatformScopePause {
  active: boolean;
  reason: string | null;
  since: string | null;
  by: string | null;
}

export interface PlatformPauseState {
  /** 全局总开关：打开后所有范围都视为暂停。 */
  active: boolean;
  reason: string | null;
  since: string | null;
  by: string | null;
  /** 各范围自己的开关；全局总开关关闭时按这里逐项判断。 */
  scopes: Record<PlatformScope, PlatformScopePause>;
}

export const SCOPE_LABELS: Record<PlatformScope, string> = {
  xianyu: "闲鱼",
  media: "自媒体发布与登录检测",
  metrics: "作品数据采集",
  radar: "选题雷达与内容采集",
  news: "AI 热点",
  cost: "费用采集",
};

export const XIANYU_PERMANENT_PAUSE_REASON =
  "闲鱼账号于 2026-12-10 被永久限制（处罚事件），闲鱼交付、上架、发货、私聊留言、token 刷新与页面登录永久停用";

export const XIANYU_DISABLED_MESSAGE =
  "闲鱼已永久停用：闲鱼账号处罚事件后，交付、上架、发货、私聊留言、token 刷新、闲鱼管家接口与闲鱼页面登录都不会执行。恢复需要主人明确同意，再由管理员运行 npm run ops:pause -- --off --scope xianyu --reason \"...\"。";

export const PLATFORM_PAUSED_MESSAGE =
  "平台自动化已暂停：账号保护期间，发布、登录检测、评论 / 指标采集、雷达抓取、闲鱼操作与费用采集都不会执行。恢复需要主人明确同意，再由管理员运行 npm run ops:pause -- --off --reason \"...\"。";

function scopeEntry(active: boolean, reason: string | null = null): PlatformScopePause {
  return { active, reason, since: null, by: null };
}

/** 默认状态：全局关，闲鱼永久暂停，其余范围运行。 */
export function defaultPlatformPause(): PlatformPauseState {
  return {
    active: false,
    reason: null,
    since: null,
    by: null,
    scopes: {
      xianyu: scopeEntry(true, XIANYU_PERMANENT_PAUSE_REASON),
      media: scopeEntry(false),
      metrics: scopeEntry(false),
      radar: scopeEntry(false),
      news: scopeEntry(false),
      cost: scopeEntry(false),
    },
  };
}

/** 兼容旧调用方的常量快照；每次读取请用 `defaultPlatformPause()` 避免共享引用。 */
export const DEFAULT_PLATFORM_PAUSE: PlatformPauseState = defaultPlatformPause();

/** 读取失败 / 数据损坏时的保守状态：所有范围都暂停。 */
export function failClosedPlatformPause(reason: string): PlatformPauseState {
  const scopes = Object.fromEntries(
    PLATFORM_SCOPES.map((scope) => [scope, scopeEntry(true, reason)]),
  ) as Record<PlatformScope, PlatformScopePause>;
  return { active: true, reason, since: null, by: null, scopes };
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeScopeEntry(scope: PlatformScope, raw: unknown): PlatformScopePause {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaultPlatformPause().scopes[scope];
  }
  const record = raw as Record<string, unknown>;
  if (record.active !== true && record.active !== false) {
    return scopeEntry(true, `${SCOPE_LABELS[scope]}范围开关数据损坏，按暂停处理`);
  }
  return {
    active: record.active,
    reason: textOrNull(record.reason),
    since: textOrNull(record.since),
    by: textOrNull(record.by),
  };
}

/**
 * 旧版只有 `{active, reason, since, by}` 一行。2026-12-10 的事故处置把它写成
 * `active=true`；新的主人决定是把这次应急暂停收窄到只停闲鱼，其他渠道恢复。
 * 因此旧行在读取时映射为「全局关、闲鱼暂停、其余运行」，不静默继承为全平台暂停。
 */
function normalizeLegacy(raw: Record<string, unknown>): PlatformPauseState {
  const state = defaultPlatformPause();
  const reason = textOrNull(raw.reason) ?? XIANYU_PERMANENT_PAUSE_REASON;
  state.scopes.xianyu = {
    active: true,
    reason,
    since: textOrNull(raw.since),
    by: textOrNull(raw.by),
  };
  return state;
}

function normalize(raw: unknown): PlatformPauseState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return failClosedPlatformPause("暂停开关数据损坏，按全部范围暂停处理");
  }
  const record = raw as Record<string, unknown>;

  // 旧版单开关：收窄到闲鱼。
  if (!record.scopes || typeof record.scopes !== "object" || Array.isArray(record.scopes)) {
    return normalizeLegacy(record);
  }

  if (record.active !== true && record.active !== false) {
    return failClosedPlatformPause("暂停开关缺少全局状态，按全部范围暂停处理");
  }

  const scopesRecord = record.scopes as Record<string, unknown>;
  const scopes = Object.fromEntries(
    PLATFORM_SCOPES.map((scope) => [scope, normalizeScopeEntry(scope, scopesRecord[scope])]),
  ) as Record<PlatformScope, PlatformScopePause>;

  return {
    active: record.active,
    reason: textOrNull(record.reason),
    since: textOrNull(record.since),
    by: textOrNull(record.by),
    scopes,
  };
}

/** 读取当前开关；没有行时用默认值（闲鱼暂停、其余运行）。 */
export function readPlatformPause(db: AppDatabase): PlatformPauseState {
  let value: string | undefined;
  try {
    const row = db
      .select({ value: settings.valueEncrypted })
      .from(settings)
      .where(eq(settings.key, PLATFORM_PAUSE_KEY))
      .get();
    value = row?.value;
  } catch {
    return failClosedPlatformPause("读取暂停开关失败，按全部范围暂停处理");
  }

  if (!value) return defaultPlatformPause();

  try {
    return normalize(JSON.parse(value));
  } catch {
    return failClosedPlatformPause(
      "暂停开关数据损坏，按全部范围暂停处理（运行 npm run ops:pause -- --status 检查）",
    );
  }
}

/** 全局总开关是否打开；只用于判断「整体停摆」的场景（如看门狗）。 */
export function isPlatformAutomationPaused(db: AppDatabase): boolean {
  return readPlatformPause(db).active;
}

/** 某个范围是否应暂停：全局总开关打开或该范围自己的开关打开。 */
export function isScopePaused(state: PlatformPauseState, scope: PlatformScope): boolean {
  return state.active || state.scopes[scope].active;
}

export function isPlatformScopePaused(db: AppDatabase, scope: PlatformScope): boolean {
  return isScopePaused(readPlatformPause(db), scope);
}

/** 带原因的可展示文案；原因只来自开关行，不拼接任何账号信息。 */
export function platformPausedMessage(state: PlatformPauseState): string {
  const reason = state.reason?.trim();
  return reason ? `${PLATFORM_PAUSED_MESSAGE}（当前原因：${reason}）` : PLATFORM_PAUSED_MESSAGE;
}

/** 单个范围的提示；闲鱼用独立的「已永久停用」文案。 */
export function scopePausedMessage(
  state: PlatformPauseState,
  scope: PlatformScope,
): string {
  const entry = state.scopes[scope];
  const reason = (state.active ? state.reason : entry.reason)?.trim();
  const base =
    scope === "xianyu"
      ? XIANYU_DISABLED_MESSAGE
      : `平台自动化已暂停（范围：${SCOPE_LABELS[scope]}）：该范围的对外动作不会执行。恢复需要主人明确同意，再由管理员运行 npm run ops:pause -- --off --scope ${scope} --reason \"...\"。`;
  return reason && scope !== "xianyu" ? `${base}（当前原因：${reason}）` : base;
}

export interface SetPlatformPauseInput {
  active: boolean;
  reason: string;
  by: string;
  /** 不传 = 操作全局总开关；传了 = 只改这个范围。 */
  scope?: PlatformScope;
  now?: Date;
}

/** 写入开关。`since` 记录本次切换时间，`by` 记录操作者（只写名字，不写账号凭据）。 */
export function setPlatformPause(
  db: AppDatabase,
  input: SetPlatformPauseInput,
): PlatformPauseState {
  const reason = input.reason.trim();
  if (!reason) throw new Error("必须写明暂停 / 恢复原因");
  const by = input.by.trim() || "local-operator";
  const since = (input.now ?? new Date()).toISOString();
  const current = readPlatformPause(db);

  const next: PlatformPauseState = {
    active: input.scope ? current.active : input.active,
    reason: input.scope ? current.reason : reason,
    since: input.scope ? current.since : since,
    by: input.scope ? current.by : by,
    scopes: { ...current.scopes },
  };

  if (input.scope) {
    next.scopes[input.scope] = { active: input.active, reason, since, by };
  }

  const value = JSON.stringify(next);

  db.insert(settings)
    .values({
      key: PLATFORM_PAUSE_KEY,
      valueEncrypted: value,
      updatedAt: since,
      updatedBy: by,
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: { valueEncrypted: value, updatedAt: since, updatedBy: by },
    })
    .run();

  return next;
}

function pausedDetails(
  state: PlatformPauseState,
  scope: PlatformScope | null,
): Record<string, unknown> {
  const entry = scope ? state.scopes[scope] : null;
  return {
    platformPaused: true,
    scope,
    reason: scope ? entry?.reason ?? null : state.reason,
    since: scope ? entry?.since ?? null : state.since,
    by: scope ? entry?.by ?? null : state.by,
    global: state.active,
    scopes: PLATFORM_SCOPES.filter((item) => isScopePaused(state, item)),
  };
}

/**
 * 平台动作入口守卫：指定范围暂停时抛 `PLATFORM_PAUSED`，由统一错误信封映射成 503。
 * 只应在真正会触达第三方平台账号的入口调用；本地整理与人工登记不受影响。
 */
export function assertPlatformScopeAllowed(
  db: AppDatabase,
  scope: PlatformScope,
): void {
  const state = readPlatformPause(db);
  if (!isScopePaused(state, scope)) return;
  throw new DomainError("PLATFORM_PAUSED", scopePausedMessage(state, scope), {
    ...pausedDetails(state, scope),
  });
}

/** 只检查全局总开关；范围入口请用 `assertPlatformScopeAllowed`。 */
export function assertPlatformAutomationAllowed(db: AppDatabase): void {
  const state = readPlatformPause(db);
  if (!state.active) return;
  throw new DomainError("PLATFORM_PAUSED", platformPausedMessage(state), {
    ...pausedDetails(state, null),
  });
}
