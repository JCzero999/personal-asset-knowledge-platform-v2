import type { AppDatabase } from "./db/client";
import { runLifecycleScoreTick } from "./services/lifecycle-service";

/**
 * 进程内生命周期 worker（ADR-049）。
 *
 * 与 sync / import worker 同一套外壳：unref 定时器、重叠执行跳过、
 * 异常只记日志。不要求 RAGFlow——评分用的是已绑定的大模型；没绑定时
 * 任务按退避失败，三次后停在 failed，不会拖垮别的路由。
 *
 * `LIFECYCLE_SCORE_ENABLED=false` 关闭。手动 `POST /api/lifecycle/score`
 * 不看这个开关。
 */

const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_FIRST_DELAY_MS = 15_000;

/** 不看 RAGFlow。只有显式 `LIFECYCLE_SCORE_ENABLED=false` 才不启动。 */
export function lifecycleWorkerShouldStart(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.LIFECYCLE_SCORE_ENABLED !== "false";
}

interface WorkerGlobal {
  __pakpLifecycleTimer?: ReturnType<typeof setInterval>;
  __pakpLifecycleFirstCheck?: ReturnType<typeof setTimeout>;
  __pakpLifecycleRunning?: boolean;
}

const holder = globalThis as unknown as WorkerGlobal;

function positiveMs(raw: string | undefined, fallback: number, min: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

async function tick(db: AppDatabase): Promise<void> {
  const result = await runLifecycleScoreTick(db);

  if (result.outcome === "failed") {
    console.warn("[lifecycle] 评分失败，已按退避重试或停在失败", {
      objectId: result.objectId,
      error: result.error,
    });
    return;
  }

  if (result.outcome === "scored") {
    console.info("[lifecycle] 已评分", {
      objectId: result.objectId,
      aiStatus: result.aiStatus,
      enqueued: result.enqueued,
    });
  }
}

function checkOnce(): void {
  if (holder.__pakpLifecycleRunning) return;
  holder.__pakpLifecycleRunning = true;

  void (async () => {
    try {
      const { getDb } = await import("./db/client");
      await tick(getDb());
    } catch (error) {
      console.error(
        "[lifecycle] 本轮异常",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      holder.__pakpLifecycleRunning = false;
    }
  })();
}

export function startLifecycleWorker(): void {
  if (holder.__pakpLifecycleTimer || holder.__pakpLifecycleFirstCheck) return;
  if (!lifecycleWorkerShouldStart(process.env)) return;

  const intervalMs = positiveMs(
    process.env.LIFECYCLE_SCORE_INTERVAL_MS,
    DEFAULT_INTERVAL_MS,
    5_000,
  );
  const firstDelayMs = positiveMs(
    process.env.LIFECYCLE_SCORE_FIRST_DELAY_MS,
    DEFAULT_FIRST_DELAY_MS,
    0,
  );

  const firstCheck = setTimeout(() => {
    holder.__pakpLifecycleFirstCheck = undefined;
    checkOnce();

    if (holder.__pakpLifecycleTimer) return;

    const timer = setInterval(checkOnce, intervalMs);
    timer.unref?.();
    holder.__pakpLifecycleTimer = timer;
  }, firstDelayMs);

  firstCheck.unref?.();
  holder.__pakpLifecycleFirstCheck = firstCheck;
}
