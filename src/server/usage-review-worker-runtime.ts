import type { ActorContext } from "./authz";
import type { AppDatabase } from "./db/client";
import {
  localDateKey,
  parseUsageReviewHour,
  shouldRunDaily,
  USAGE_REVIEW_TRIGGER_MINUTE,
} from "./services/usage-review-schedule";
import {
  claimUsageReviewRun,
  readUsageReviewLastRun,
  releaseUsageReviewClaim,
} from "./services/usage-review-state";
import type { UsageReviewResult } from "./services/usage-service";

/**
 * 每日使用度复核（v2.1 §2「闲置 90 天自动降级」）。
 *
 * 进程内调度，不做独立的 cron/队列：
 * - 每 10 分钟轮询一次「今天跑过没有 + 到点没有」，到点后第一次检查即运行；
 * - 默认 03:10 之后，`USAGE_REVIEW_HOUR` 可改小时；`USAGE_REVIEW_ENABLED=false` 关闭；
 * - 启动后先等 45 秒再首检，不阻塞启动流程；启动时若已过点会由首检补跑；
 * - 多进程部署靠 `settings` 表里的本地日期原子去重，最多一个进程跑当天那次；
 * - 定时器 `unref()`，不会拖住进程退出；任何异常只记日志，不影响业务请求。
 */

/** 轮询间隔：10 分钟足够让「03:10 之后」的误差控制在 10 分钟内。 */
const DEFAULT_POLL_MS = 10 * 60 * 1_000;
const MIN_POLL_MS = 5_000;

/** 首检延迟：错开启动期的迁移、backfill 与授权自检。 */
const DEFAULT_FIRST_CHECK_DELAY_MS = 45_000;

/** 自动复核的写入身份：没有登录会话，审计里能一眼看出是调度器做的。 */
export const USAGE_REVIEW_SYSTEM_SUB = "system:usage-review";

export function systemUsageReviewActor(): ActorContext {
  return {
    sub: USAGE_REVIEW_SYSTEM_SUB,
    userId: null,
    permissions: ["settings:write"],
  };
}

export interface UsageReviewTickOptions {
  /** 需要可复现时注入；默认取当前时间。 */
  now?: Date;
  /** 触发小时；默认读 `USAGE_REVIEW_HOUR`。 */
  hour?: number;
  minute?: number;
}

/**
 * 跑一轮检查：不满足条件直接返回 null（不写库、不扫描）。
 *
 * 先判定、再原子抢占、最后执行；执行抛错时把标记复原，让下一轮能重试。
 * 导出给单测直接调用，定时器只是它的外壳。
 */
export async function runUsageReviewTick(
  db: AppDatabase,
  options: UsageReviewTickOptions = {},
): Promise<UsageReviewResult | null> {
  const now = options.now ?? new Date();
  const hour = options.hour ?? parseUsageReviewHour(process.env.USAGE_REVIEW_HOUR);
  const minute = options.minute ?? USAGE_REVIEW_TRIGGER_MINUTE;
  const lastRun = readUsageReviewLastRun(db);

  if (!shouldRunDaily(lastRun, now, hour, minute)) return null;

  const claim = {
    today: localDateKey(now),
    nowIso: now.toISOString(),
    actorSub: USAGE_REVIEW_SYSTEM_SUB,
  };

  if (!claimUsageReviewRun(db, claim)) return null;

  try {
    const { runUsageReview } = await import("./services/usage-service");
    const result = await runUsageReview(db, systemUsageReviewActor(), {
      now: claim.nowIso,
    });

    console.info(formatUsageReviewLog(result));
    return result;
  } catch (error) {
    releaseUsageReviewClaim(db, { ...claim, previous: lastRun });
    throw error;
  }
}

/** 固定一行的完成日志；升 / 降分列，便于扫日志时直接读数。 */
export function formatUsageReviewLog(result: UsageReviewResult): string {
  return [
    "[usage-review] 自动复核完成：",
    `扫描 ${result.scanned}，`,
    `调整 ${result.adjusted}（升级 ${result.upgraded} / 降级 ${result.downgraded}），`,
    `锁定跳过 ${result.skippedLocked}，`,
    `失败 ${result.failed.length}`,
  ].join("");
}

interface UsageReviewWorkerGlobal {
  __pakpUsageReviewTimer?: ReturnType<typeof setInterval>;
  __pakpUsageReviewFirstCheck?: ReturnType<typeof setTimeout>;
  __pakpUsageReviewRunning?: boolean;
}

const holder = globalThis as unknown as UsageReviewWorkerGlobal;

function positiveMs(raw: string | undefined, fallback: number, min: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

function checkOnce(): void {
  if (holder.__pakpUsageReviewRunning) return;
  holder.__pakpUsageReviewRunning = true;

  void (async () => {
    try {
      const { getDb } = await import("./db/client");
      await runUsageReviewTick(getDb());
    } catch (error) {
      console.error(
        "[usage-review] 本轮异常",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      holder.__pakpUsageReviewRunning = false;
    }
  })();
}

export function startUsageReviewWorker(): void {
  if (holder.__pakpUsageReviewTimer || holder.__pakpUsageReviewFirstCheck) return;
  if (process.env.USAGE_REVIEW_ENABLED === "false") return;

  const pollMs = positiveMs(process.env.USAGE_REVIEW_POLL_MS, DEFAULT_POLL_MS, MIN_POLL_MS);
  const firstDelayMs = positiveMs(
    process.env.USAGE_REVIEW_FIRST_DELAY_MS,
    DEFAULT_FIRST_CHECK_DELAY_MS,
    0,
  );

  // 首检单独用一个延时器：启动瞬间不碰数据库，也不和迁移抢锁。
  const firstCheck = setTimeout(() => {
    holder.__pakpUsageReviewFirstCheck = undefined;
    checkOnce();

    if (holder.__pakpUsageReviewTimer) return;

    const timer = setInterval(checkOnce, pollMs);
    timer.unref?.();
    holder.__pakpUsageReviewTimer = timer;
  }, firstDelayMs);

  firstCheck.unref?.();
  holder.__pakpUsageReviewFirstCheck = firstCheck;
}
