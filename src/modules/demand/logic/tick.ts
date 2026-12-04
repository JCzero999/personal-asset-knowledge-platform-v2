import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { localDateKey } from "@/server/services/usage-review-schedule";
import type { DemandCollectReport } from "@/lib/demand-topic";

import type { ChannelEnvSource } from "./channels";
import { collectDemandTopics, formatDemandCollectLog } from "./collect";
import {
  demandCollectMinute,
  parseDemandCollectHour,
  shouldCollectDemand,
} from "./demand-schedule";
import {
  claimDemandCollectRun,
  readDemandCollectLastRun,
  releaseDemandCollectClaim,
} from "./demand-state";

/** 调度器写入身份。没有登录会话，审计里能看出是每天的任务。 */
export const DEMAND_COLLECT_SYSTEM_SUB = "system:demand-collect";

export function systemDemandActor(): ActorContext {
  return {
    sub: DEMAND_COLLECT_SYSTEM_SUB,
    userId: null,
    permissions: ["settings:write"],
  };
}

export interface DemandTickOptions {
  now?: Date;
  hour?: number;
  env?: ChannelEnvSource;
  fetchImpl?: typeof fetch;
}

/**
 * 到点才跑。没到点或今天已经跑过，返回 null，不访问外网。
 * 渠道缺密钥时仍记一次「跳过」，避免每 10 分钟重试。
 * 数据库失败会放开当天的标记，下一轮还能再试。
 */
export async function runDemandCollectTick(
  db: AppDatabase,
  options: DemandTickOptions = {},
): Promise<DemandCollectReport | null> {
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;
  const hour = options.hour ?? parseDemandCollectHour(env.DEMAND_COLLECT_HOUR);
  const lastRun = readDemandCollectLastRun(db);

  if (!shouldCollectDemand(lastRun, now, hour)) return null;

  const claim = {
    today: localDateKey(now),
    nowIso: now.toISOString(),
    actorSub: DEMAND_COLLECT_SYSTEM_SUB,
  };
  if (!claimDemandCollectRun(db, claim)) return null;

  try {
    const report = await collectDemandTopics(db, systemDemandActor(), {
      env,
      fetchImpl: options.fetchImpl,
      now,
      trigger: "schedule",
    });
    console.info(formatDemandCollectLog(report));
    return report;
  } catch (error) {
    releaseDemandCollectClaim(db, { ...claim, previous: lastRun });
    throw error;
  }
}

export { demandCollectMinute };
