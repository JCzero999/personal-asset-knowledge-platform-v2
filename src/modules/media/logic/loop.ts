import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import {
  runDemandAutoReview,
  type AutoReviewResult,
} from "@/shared/contracts/demand-auto-review";

import {
  dispatchDueEpisodes,
  type MediaBridge,
  type PublishOutcome,
} from "./publish-service";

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

export function systemMediaActor(): ActorContext {
  return {
    sub: MEDIA_LOOP_SYSTEM_SUB,
    userId: null,
    permissions: ["settings:write", "system:read"],
  };
}

export interface MediaTickResult {
  autoReview: AutoReviewResult;
  dispatched: number;
  outcomes: PublishOutcome[];
  errors: string[];
}

export async function runMediaTick(
  db: AppDatabase,
  options: { actor?: ActorContext; now?: Date; bridge?: MediaBridge | null } = {},
): Promise<MediaTickResult> {
  const actor = options.actor ?? systemMediaActor();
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

  return { autoReview, dispatched, outcomes, errors };
}
