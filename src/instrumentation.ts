/** Next 启动钩子：只在 Node 运行时挂载 outbox worker，Edge 与构建阶段不执行。 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  const { registerPlatform } = await import("./core/register");
  registerPlatform();

  const { startSyncWorker } = await import("./server/sync-worker-runtime");
  startSyncWorker();

  // 批量导入 worker（ADR-032）：独立开关 IMPORT_WORKER_ENABLED。
  const { startImportWorker } = await import("./server/import-worker-runtime");
  startImportWorker();

  // 每日使用度复核（v2.1 §2）：默认 03:10 之后跑一次，
  // 用 settings 表里的本地日期去重，多进程只会有一个真正执行。
  const { startUsageReviewWorker } = await import("./server/usage-review-worker-runtime");
  startUsageReviewWorker();

  // 需求主题每日收集（ADR-054）。缺密钥只记跳过，不碰个人账号。
  const { startDemandCollectWorker } = await import("./server/demand-collect-worker-runtime");
  startDemandCollectWorker();

  // 未打分外库资产的自动评分（ADR-049）。不要求 RAGFlow；
  // 实践结算与人工复核仍只走原来的接口。
  const { startLifecycleWorker } = await import("./server/lifecycle-worker-runtime");
  startLifecycleWorker();

  // 授权自检（ADR-019）：目录漂移时大声失败，而不是带着判定空洞运行。
  try {
    const { getDb } = await import("./server/db/client");
    const { assertAuthzCatalog, countActiveOwners } = await import(
      "./server/services/user-service"
    );
    const { resolveAuthMode } = await import("./server/roles");
    const db = getDb();
    assertAuthzCatalog(db);

    const mode = resolveAuthMode();
    if (mode === "mock") {
      console.warn("[auth] AUTH_MODE=mock：固定身份直接是 owner，绝不能用于生产部署");
    } else if (mode === "logto" && countActiveOwners(db) === 0) {
      console.warn(
        "[auth] 库里没有 active owner：ADMIN_SUBS 将作为首次引导生效；若它为空，请运行 npm run admin:grant -- <sub> owner",
      );
    } else if (mode === "disabled") {
      console.warn("[auth] AUTH_MODE=disabled：没有任何身份可以登录");
    }
  } catch (error) {
    console.error("[auth] 启动自检失败", error);
  }
}
