import type { AiStatus } from "@/domain/objects";

/**
 * `POST /api/lifecycle/score` 的响应。放在 lib 里，页面不必引用服务端模块。
 */

export interface LifecycleScoreOutcomeCounts {
  auto_pass: number;
  needs_review: number;
  low_value: number;
}

export interface LifecycleScorePassResult {
  enqueued: number;
  requeued: number;
  processed: number;
  scored: number;
  skipped: number;
  failed: number;
  remaining: number;
  outcomes: LifecycleScoreOutcomeCounts;
}

export interface LifecycleScoreStep {
  claimed: boolean;
  jobId: string | null;
  objectId: string | null;
  outcome: "idle" | "scored" | "skipped" | "failed";
  aiStatus: AiStatus | null;
  error: string | null;
}

/** 当前用户评分队列的只读快照。不包含他人的任务。 */
export interface LifecycleQueueFailure {
  objectId: string;
  title: string | null;
  message: string;
  attempts: number;
  updatedAt: string;
}

export interface LifecycleQueueStatus {
  /** `LIFECYCLE_SCORE_ENABLED=false` 时为 false。关着时后台不取任务。 */
  workerEnabled: boolean;
  pending: number;
  running: number;
  failed: number;
  /** 失败次数用尽后停在 failed。后台不会自动把它们放回队列。 */
  stopped: boolean;
  latestFailure: LifecycleQueueFailure | null;
}

function clipFailure(message: string, max = 120): string {
  const text = message.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

/**
 * 按钮旁的一行状态。没有待处理、也没有停住的失败时返回 null，
 * 避免空队列把原来的按钮区撑出一句说明。
 */
export function lifecycleQueueNote(status: LifecycleQueueStatus | null | undefined): string | null {
  if (!status) return null;

  if (status.failed > 0) {
    const reason = status.latestFailure
      ? `最近一次：${clipFailure(status.latestFailure.message)}`
      : null;
    const head = `评分已停止：失败 ${status.failed} 条。点「评分未打分」会把失败任务放回队列。`;
    return reason ? `${head}${reason}` : head;
  }

  if (status.pending === 0 && status.running === 0) return null;

  if (!status.workerEnabled) {
    return `后台评分已关闭。队列里还有待处理 ${status.pending} 条、进行中 ${status.running} 条，只在点击「评分未打分」时推进。`;
  }

  return `评分队列：待处理 ${status.pending} · 进行中 ${status.running}。后台每次评一条。`;
}
