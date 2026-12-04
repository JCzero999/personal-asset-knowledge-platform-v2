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
