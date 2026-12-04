import type { AppDatabase } from "./db/client";

/**
 * 进程内导入 worker：每 5 秒认领并推进 1 个导入条目（ADR-032 第 8 条）。
 *
 * 与 `sync-worker-runtime` 同一套模式：定时器 `unref()`、独立开关
 * `IMPORT_WORKER_ENABLED=false`、没有 RAGFlow 配置时静默不启动。
 *
 * 只靠 `import_items.stage` 推进，进程重启后天然续跑；每轮只处理一条，
 * 单条慢不会拖住其它条目，也不会在请求里跑长任务。
 */

const DEFAULT_INTERVAL_MS = 5_000;

interface WorkerGlobal {
  __pakpImportTimer?: ReturnType<typeof setInterval>;
  __pakpImportRunning?: boolean;
}

const holder = globalThis as unknown as WorkerGlobal;

/** 与同步 worker 相同：缺 RAGFlow 或显式关闭时不启动。 */
export function importWorkerShouldStart(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.IMPORT_WORKER_ENABLED === "false") return false;
  return Boolean(env.RAGFLOW_BASE_URL?.trim() && env.RAGFLOW_API_KEY?.trim());
}

async function tick(db: AppDatabase): Promise<void> {
  if (holder.__pakpImportRunning) {
    return;
  }
  holder.__pakpImportRunning = true;

  try {
    const { advanceImportOnce } = await import("./services/import-service");
    const result = await advanceImportOnce(db);

    if (result.advanced && result.message) {
      console.info("[import] 推进条目", {
        itemId: result.itemId,
        stage: result.stage,
        message: result.message,
      });
    }
  } catch (error) {
    console.error(
      "[import] worker 本轮异常",
      error instanceof Error ? error.message : String(error),
    );
  } finally {
    holder.__pakpImportRunning = false;
  }
}

export function startImportWorker(): void {
  if (holder.__pakpImportTimer) {
    return;
  }
  if (!importWorkerShouldStart(process.env)) {
    return;
  }

  const configured = Number(process.env.IMPORT_WORKER_INTERVAL_MS);
  const intervalMs =
    Number.isFinite(configured) && configured >= 5_000 ? configured : DEFAULT_INTERVAL_MS;

  // 延迟加载数据库单例：worker 启动不应影响只读页面。
  const timer = setInterval(() => {
    void (async () => {
      try {
        const { getDb } = await import("./db/client");
        await tick(getDb());
      } catch (error) {
        console.error(
          "[import] worker 无法取得数据库连接",
          error instanceof Error ? error.message : String(error),
        );
      }
    })();
  }, intervalMs);

  timer.unref?.();
  holder.__pakpImportTimer = timer;
}
