import type { AppDatabase } from "@/server/db/client";
import {
  isScopePaused,
  readPlatformPause,
} from "@/server/services/platform-pause-service";

import { runDemandCollectTick } from "@/modules/demand/logic/tick";

/**
 * 需求主题每日采集。进程内调度，形态与使用度复核相同：
 * 不阻塞启动，定时器 unref，异常只记日志。
 * DEMAND_COLLECT_ENABLED=false 时不挂载。缺渠道密钥时任务记跳过，不让进程退出。
 */

const DEFAULT_POLL_MS = 10 * 60 * 1_000;
const MIN_POLL_MS = 5_000;
const DEFAULT_FIRST_CHECK_DELAY_MS = 60_000;

interface DemandWorkerGlobal {
  __pakpDemandCollectTimer?: ReturnType<typeof setInterval>;
  __pakpDemandCollectFirstCheck?: ReturnType<typeof setTimeout>;
  __pakpDemandCollectRunning?: boolean;
}

const holder = globalThis as unknown as DemandWorkerGlobal;

function positiveMs(raw: string | undefined, fallback: number, min: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

function checkOnce(): void {
  if (holder.__pakpDemandCollectRunning) return;
  holder.__pakpDemandCollectRunning = true;

  void (async () => {
    try {
      const { getDb } = await import("@/server/db/client");
      const db = getDb();
      // 选题雷达 / 内容采集范围暂停（ADR-125）：抖音 / X 都算对外平台访问，整轮跳过。
      if (isScopePaused(readPlatformPause(db), "radar")) {
        console.log("[demand-collect] radar scope paused，跳过本轮");
        return;
      }
      await runDemandCollectTick(db);
    } catch (error) {
      console.error(
        "[demand-collect] 本轮异常",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      holder.__pakpDemandCollectRunning = false;
    }
  })();
}

export function startDemandCollectWorker(): void {
  if (holder.__pakpDemandCollectTimer || holder.__pakpDemandCollectFirstCheck) return;
  if (process.env.DEMAND_COLLECT_ENABLED === "false") return;

  const pollMs = positiveMs(process.env.DEMAND_COLLECT_POLL_MS, DEFAULT_POLL_MS, MIN_POLL_MS);
  const firstDelayMs = positiveMs(
    process.env.DEMAND_COLLECT_FIRST_DELAY_MS,
    DEFAULT_FIRST_CHECK_DELAY_MS,
    0,
  );

  const firstCheck = setTimeout(() => {
    holder.__pakpDemandCollectFirstCheck = undefined;
    checkOnce();
    if (holder.__pakpDemandCollectTimer) return;
    const timer = setInterval(checkOnce, pollMs);
    timer.unref?.();
    holder.__pakpDemandCollectTimer = timer;
  }, firstDelayMs);

  firstCheck.unref?.();
  holder.__pakpDemandCollectFirstCheck = firstCheck;
}

export type { AppDatabase };
