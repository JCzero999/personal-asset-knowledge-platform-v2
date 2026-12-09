import { eq } from "drizzle-orm";

import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { users } from "@/server/db/schema";
import {
  runDemandAutoReview,
  type AutoReviewResult,
} from "@/shared/contracts/demand-auto-review";

import {
  autoScheduleEpisodes,
  type AutoScheduleResult,
} from "./auto-schedule";
import {
  dispatchDueEpisodes,
  type MediaBridge,
  type PublishOutcome,
} from "./publish-service";
import {
  runDailyLoginSnapshot,
  type DailyLoginSnapshotResult,
  type LoginProbe,
} from "./login-status";

/**
 * 自媒体运营的一轮循环（ADR-068 / ADR-069）。
 *
 * 只做两件事：
 * 1. 需求规则自动通过——把待审核里命中规则的题目放行；
 * 2. 到期的期交给本机桥接发布（仅 auto 模式）。
 *
 * 浏览器/接口的脏活不在平台里；这里只调度模块逻辑，失败不拖垮整轮。
 */

export const MEDIA_LOOP_SYSTEM_SUB = "system:media-loop";

/**
 * 仅用于纯日志等不需要权限判断的场景。审核与发布不得以这个身份执行：
 * 系统身份读不到主人账号下的设置，会让自动审核和到期发布静默失效。
 */
export function systemMediaActor(): ActorContext {
  return {
    sub: MEDIA_LOOP_SYSTEM_SUB,
    userId: null,
    permissions: ["settings:write", "system:read"],
  };
}

/**
 * 运营循环启动时把环境变量里的主人 sub 解析成 actor。
 *
 * sub 必须真实存在于 users 表且为 active；否则抛错，让调用方在启动时就
 * 停下整个循环，而不是把假身份写进审计或静默空跑。
 */
export function resolveOwnerActor(db: AppDatabase, ownerSub: string): ActorContext {
  const sub = ownerSub.trim();
  if (!sub) throw new Error("运营循环没有配置主人 sub（OPS_OWNER_SUB）");

  const row = db.select({ state: users.state }).from(users).where(eq(users.sub, sub)).get();
  if (!row) {
    throw new Error(`运营循环主人 sub ${sub} 不在 users 表，停止 tick`);
  }
  if (row.state !== "active") {
    throw new Error(`运营循环主人 sub ${sub} 已停用，停止 tick`);
  }

  return {
    sub,
    userId: sub,
    permissions: ["settings:write", "system:read"],
  };
}

export interface MediaTickResult {
  autoReview: AutoReviewResult;
  /** 本轮自动排期的结果（ADR-081）。 */
  scheduling: AutoScheduleResult;
  dispatched: number;
  outcomes: PublishOutcome[];
  /** 每日登录状态检测（ADR-109）；没传探针时为 null。 */
  login: DailyLoginSnapshotResult | null;
  errors: string[];
}

export async function runMediaTick(
  db: AppDatabase,
  options: {
    actor: ActorContext;
    now?: Date;
    bridge?: MediaBridge | null;
    /** 运营循环注入真实只读探针；单测不传，避免开浏览器 / 连服务。 */
    loginProbe?: LoginProbe;
  },
): Promise<MediaTickResult> {
  const { actor } = options;
  const now = options.now ?? new Date();
  const errors: string[] = [];

  let autoReview: AutoReviewResult = {
    enabled: false,
    approved: 0,
    skipped: 0,
    reason: null,
    approvedIds: [],
  };
  try {
    autoReview = runDemandAutoReview(db, actor, { now });
  } catch (error) {
    errors.push(`自动审核失败：${error instanceof Error ? error.message : String(error)}`);
  }

  let dispatched = 0;
  let outcomes: PublishOutcome[] = [];
  let scheduling: AutoScheduleResult = {
    enabled: false,
    scheduled: [],
    candidates: 0,
    reason: null,
  };

  // 先排期、再调度到期发布：否则「ready 且没有 publishAt」的期会被 auto
  // 当成立即到期，绕过自动排期直接发走。
  try {
    scheduling = autoScheduleEpisodes(db, actor, { now });
  } catch (error) {
    errors.push(`自动排期失败：${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    const result = await dispatchDueEpisodes(db, actor, {
      bridge: options.bridge,
      now,
    });
    dispatched = result.dispatched;
    outcomes = result.outcomes;
  } catch (error) {
    errors.push(`发布调度失败：${error instanceof Error ? error.message : String(error)}`);
  }

  // 每日一次只读登录检测并记快照（ADR-109）。失败不拖垮本轮；
  // 没有传探针时完全跳过，单测与本机未配置桥接都不会产生请求。
  let login: DailyLoginSnapshotResult | null = null;
  if (options.loginProbe) {
    try {
      login = await runDailyLoginSnapshot(db, actor.sub, {
        probe: options.loginProbe,
        now,
      });
    } catch (error) {
      errors.push(`登录状态检测失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { autoReview, scheduling, dispatched, outcomes, login, errors };
}
