import { eq } from "drizzle-orm";

import { DomainError } from "../../domain/errors";
import type { AppDatabase } from "../db/client";
import { settings } from "../db/schema";

/**
 * 平台自动化总暂停开关（ADR-124）。
 *
 * 存在 `settings` 表的 `ops:platform-pause` 行里，值是明文 JSON，**故意不加密**：
 * 该开关要能被运营循环、媒体桥、看门狗等进程在没有 `SETTINGS_ENC_KEY` 的情况下
 * 直接读取；密钥轮换也不能让「暂停」失效。它不是密钥，不能放进加密配置。
 *
 * 默认值 = 暂停。行缺失、JSON 损坏、读取失败时都按暂停处理（fail-closed），
 * 避免在任何不确定状态下继续对第三方平台账号执行自动动作。
 */

export const PLATFORM_PAUSE_KEY = "ops:platform-pause";

export interface PlatformPauseState {
  active: boolean;
  reason: string | null;
  since: string | null;
  by: string | null;
}

export const DEFAULT_PLATFORM_PAUSE: PlatformPauseState = {
  active: true,
  reason: "默认暂停：平台账号处罚事件后，对外自动化动作默认关闭",
  since: null,
  by: null,
};

export const PLATFORM_PAUSED_MESSAGE =
  "平台自动化已暂停：账号保护期间，发布、登录检测、评论 / 指标采集、雷达抓取、闲鱼操作与费用采集都不会执行。恢复需要主人明确同意，再由管理员运行 npm run ops:pause -- --off --reason \"...\"。";

/** 带当前原因的可展示文案；原因只来自开关行，不拼接任何账号信息。 */
export function platformPausedMessage(state: PlatformPauseState): string {
  const reason = state.reason?.trim();
  return reason ? `${PLATFORM_PAUSED_MESSAGE}（当前原因：${reason}）` : PLATFORM_PAUSED_MESSAGE;
}

function normalize(raw: unknown): PlatformPauseState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_PLATFORM_PAUSE };
  }
  const record = raw as Record<string, unknown>;
  if (record.active !== true && record.active !== false) {
    return { ...DEFAULT_PLATFORM_PAUSE };
  }
  return {
    active: record.active,
    reason:
      typeof record.reason === "string" && record.reason.trim()
        ? record.reason.trim()
        : null,
    since:
      typeof record.since === "string" && record.since.trim()
        ? record.since.trim()
        : null,
    by: typeof record.by === "string" && record.by.trim() ? record.by.trim() : null,
  };
}

/** 读取当前开关；没有行、坏 JSON、读不到表都返回「暂停」，绝不默认放行。 */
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
    return {
      ...DEFAULT_PLATFORM_PAUSE,
      reason: "读取暂停开关失败，按暂停处理",
    };
  }

  if (!value) return { ...DEFAULT_PLATFORM_PAUSE };

  try {
    return normalize(JSON.parse(value));
  } catch {
    return {
      ...DEFAULT_PLATFORM_PAUSE,
      reason: "暂停开关数据损坏，按暂停处理（运行 npm run ops:pause -- --on --reason ... 重新写入）",
    };
  }
}

/** 运营循环、看门狗与状态页共用的单一判断。 */
export function isPlatformAutomationPaused(db: AppDatabase): boolean {
  return readPlatformPause(db).active;
}

export interface SetPlatformPauseInput {
  active: boolean;
  reason: string;
  by: string;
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
  const state: PlatformPauseState = { active: input.active, reason, since, by };
  const value = JSON.stringify(state);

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

  return state;
}

/**
 * 平台动作入口守卫：暂停时抛 `PLATFORM_PAUSED`，由统一错误信封映射成 503。
 * 只应在真正会触达第三方平台账号的入口调用；本地整理与人工登记不受影响。
 */
export function assertPlatformAutomationAllowed(db: AppDatabase): void {
  const state = readPlatformPause(db);
  if (!state.active) return;
  throw new DomainError("PLATFORM_PAUSED", platformPausedMessage(state), {
    platformPaused: true,
    reason: state.reason,
    since: state.since,
    by: state.by,
  });
}
