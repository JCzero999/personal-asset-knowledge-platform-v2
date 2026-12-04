import { and, asc, desc, eq, inArray, isNull, lte, notExists, or, sql } from "drizzle-orm";

import { isDomainError } from "@/domain/errors";
import type {
  LifecycleQueueStatus,
  LifecycleScorePassResult,
  LifecycleScoreStep,
} from "./lifecycle-score";
import { permissionsForRoles, ROLE_PERMISSIONS, type ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { lifecycleJobs, objects } from "@/server/db/schema";
import { SqliteObjectRepository } from "@/server/repositories/sqlite-object-repository";
import { scoreExternalAsset, type AssetServiceDeps } from "./asset-service";
import { findUserBySub, rolesForUser } from "@/server/services/user-service";

/**
 * 内容生命周期的最小自动评分（ADR-049）。
 *
 * 队列只做一件事：把「外库 + 未打分」的资产交给已经存在的
 * `scoreExternalAsset`。六维权重、75 / 60 阈值、五维等级、实践结算
 * 都不在这里。`needs_review` 仍要人工复核；已发布作品不会被自动实践。
 *
 * 认领方式与 `sync_jobs` 相同：一条 UPDATE … WHERE id IN (SELECT …)
 * 把 pending 改成 running，两个进程不会拿走同一条。失败指数退避，
 * 三次后停在 failed，避免模型一直失败时反复烧调用。
 */

/** 单条任务最多问模型的次数（含首次）。 */
export const LIFECYCLE_SCORE_MAX_ATTEMPTS = 3;

/** 手动入口一轮最多评分几条。其余留在队列里给后台或下一次点击。 */
export const LIFECYCLE_SCORE_MANUAL_LIMIT = 5;

/** 每一轮最多新入队多少条，避免一次 INSERT 扫完整库。 */
const DISCOVER_LIMIT = 20;

/** running 超过这个时间视为崩溃残留，允许重新认领。 */
const STALE_RUNNING_MS = 10 * 60 * 1000;

const IDLE_STEP: LifecycleScoreStep = {
  claimed: false,
  jobId: null,
  objectId: null,
  outcome: "idle",
  aiStatus: null,
  error: null,
};

function actorForOwner(db: AppDatabase, sub: string): ActorContext {
  const user = findUserBySub(db, sub);

  if (!user) {
    return { sub, userId: null, permissions: [...ROLE_PERMISSIONS.owner] };
  }

  return {
    sub,
    userId: user.id,
    permissions: permissionsForRoles(rolesForUser(db, user.id)),
  };
}

/** 指数退避：第 1 次失败等 1 分钟，逐次翻倍，最长 30 分钟。 */
function backoffAfter(now: string, attempts: number): string {
  const minutes = Math.min(2 ** Math.max(attempts - 1, 0), 30);
  return new Date(Date.parse(now) + minutes * 60_000).toISOString();
}

function isoBefore(now: string, ms: number): string {
  return new Date(Date.parse(now) - ms).toISOString();
}

function emptyOutcomes(): LifecycleScorePassResult["outcomes"] {
  return { auto_pass: 0, needs_review: 0, low_value: 0 };
}

/**
 * 把还没有活跃或失败任务的未打分外库资产放进队列。
 * 已失败的不在这里复活——那要等手动入口显式重排，避免后台空转。
 */
export function enqueueUnscoredAssets(
  db: AppDatabase,
  options: { ownerSub?: string; now?: string; limit?: number } = {},
): number {
  const now = options.now ?? new Date().toISOString();
  const limit = options.limit ?? DISCOVER_LIMIT;
  const blocking = db
    .select({ id: lifecycleJobs.id })
    .from(lifecycleJobs)
    .where(
      and(
        eq(lifecycleJobs.objectId, objects.id),
        eq(lifecycleJobs.action, "score"),
        inArray(lifecycleJobs.state, ["pending", "running", "failed"]),
      ),
    );

  const conditions = [
    eq(objects.type, "asset"),
    eq(objects.library, "external"),
    eq(objects.aiStatus, "unscored"),
    isNull(objects.deletedAt),
    isNull(objects.archivedAt),
    notExists(blocking),
  ];

  if (options.ownerSub) {
    conditions.push(eq(objects.ownerSub, options.ownerSub));
  }

  const rows = db
    .select({ id: objects.id, ownerSub: objects.ownerSub })
    .from(objects)
    .where(and(...conditions))
    .orderBy(asc(objects.createdAt), asc(objects.id))
    .limit(limit)
    .all();

  let inserted = 0;

  for (const row of rows) {
    try {
      db.insert(lifecycleJobs)
        .values({
          id: ulid(),
          ownerSub: row.ownerSub,
          objectId: row.id,
          action: "score",
          state: "pending",
          attempts: 0,
          lastError: null,
          availableAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      inserted += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed/i.test(message)) continue;
      throw error;
    }
  }

  return inserted;
}

/**
 * 只读查看该用户的评分队列。不入队、不认领、不重排。
 * 归属只认传入的 `ownerSub`（调用方应传会话里的 sub）。
 */
export function readLifecycleQueueStatus(
  db: AppDatabase,
  ownerSub: string,
  options: { env?: Record<string, string | undefined> } = {},
): LifecycleQueueStatus {
  const env = options.env ?? process.env;
  const rows = db
    .select({
      state: lifecycleJobs.state,
      count: sql<number>`count(*)`,
    })
    .from(lifecycleJobs)
    .where(and(eq(lifecycleJobs.ownerSub, ownerSub), eq(lifecycleJobs.action, "score")))
    .groupBy(lifecycleJobs.state)
    .all();

  const counts = { pending: 0, running: 0, failed: 0 };
  for (const row of rows) {
    if (row.state === "pending" || row.state === "running" || row.state === "failed") {
      counts[row.state] = Number(row.count);
    }
  }

  const latest = db
    .select({
      objectId: lifecycleJobs.objectId,
      message: lifecycleJobs.lastError,
      attempts: lifecycleJobs.attempts,
      updatedAt: lifecycleJobs.updatedAt,
      title: objects.title,
    })
    .from(lifecycleJobs)
    .leftJoin(objects, eq(objects.id, lifecycleJobs.objectId))
    .where(
      and(
        eq(lifecycleJobs.ownerSub, ownerSub),
        eq(lifecycleJobs.action, "score"),
        eq(lifecycleJobs.state, "failed"),
      ),
    )
    .orderBy(desc(lifecycleJobs.updatedAt), desc(lifecycleJobs.id))
    .limit(1)
    .get();

  return {
    workerEnabled: env.LIFECYCLE_SCORE_ENABLED !== "false",
    pending: counts.pending,
    running: counts.running,
    failed: counts.failed,
    stopped: counts.failed > 0,
    latestFailure: latest
      ? {
          objectId: latest.objectId,
          title: latest.title ?? null,
          message: latest.message?.trim() || "评分失败，没有留下原因",
          attempts: latest.attempts,
          updatedAt: latest.updatedAt,
        }
      : null,
  };
}

/** 把该用户已失败的评分任务放回队首，次数清零。 */
export function requeueFailedScores(
  db: AppDatabase,
  ownerSub: string,
  now: string = new Date().toISOString(),
): number {
  const result = db
    .update(lifecycleJobs)
    .set({
      state: "pending",
      attempts: 0,
      lastError: null,
      availableAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(lifecycleJobs.ownerSub, ownerSub),
        eq(lifecycleJobs.action, "score"),
        eq(lifecycleJobs.state, "failed"),
      ),
    )
    .run();

  return result.changes;
}

function countPending(db: AppDatabase, ownerSub?: string): number {
  const conditions = [
    eq(lifecycleJobs.action, "score"),
    eq(lifecycleJobs.state, "pending"),
  ];

  if (ownerSub) conditions.push(eq(lifecycleJobs.ownerSub, ownerSub));

  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(lifecycleJobs)
    .where(and(...conditions))
    .get();

  return row?.count ?? 0;
}

function claimOne(
  db: AppDatabase,
  now: string,
  ownerSub?: string,
): { id: string; objectId: string; ownerSub: string; attempts: number } | null {
  const due = or(
    and(eq(lifecycleJobs.state, "pending"), lte(lifecycleJobs.availableAt, now)),
    and(eq(lifecycleJobs.state, "running"), lte(lifecycleJobs.updatedAt, isoBefore(now, STALE_RUNNING_MS))),
  );
  const claimable = ownerSub ? and(due, eq(lifecycleJobs.ownerSub, ownerSub)) : due;
  const dueIds = db
    .select({ id: lifecycleJobs.id })
    .from(lifecycleJobs)
    .where(claimable)
    .orderBy(asc(lifecycleJobs.availableAt), asc(lifecycleJobs.createdAt))
    .limit(1);

  const row = db
    .update(lifecycleJobs)
    .set({
      state: "running",
      attempts: sql`${lifecycleJobs.attempts} + 1`,
      updatedAt: now,
    })
    .where(inArray(lifecycleJobs.id, dueIds))
    .returning()
    .get();

  if (!row) return null;

  return {
    id: row.id,
    objectId: row.objectId,
    ownerSub: row.ownerSub,
    attempts: row.attempts,
  };
}

function finishJob(
  db: AppDatabase,
  id: string,
  now: string,
  state: "done" | "pending" | "failed",
  lastError: string | null,
  availableAt?: string,
): void {
  db.update(lifecycleJobs)
    .set({
      state,
      lastError,
      ...(availableAt ? { availableAt } : {}),
      updatedAt: now,
    })
    .where(eq(lifecycleJobs.id, id))
    .run();
}

/**
 * 认领并处理一条评分任务。没有到期任务时返回 idle，不写库。
 */
export async function runLifecycleScoreOnce(
  db: AppDatabase,
  deps: AssetServiceDeps = {},
  options: { now?: string; ownerSub?: string } = {},
): Promise<LifecycleScoreStep> {
  const now = options.now ?? new Date().toISOString();
  const job = claimOne(db, now, options.ownerSub);

  if (!job) return IDLE_STEP;

  const asset = await new SqliteObjectRepository(db).findById(job.objectId);
  const notScorable =
    !asset
    || asset.ownerSub !== job.ownerSub
    || asset.type !== "asset"
    || asset.library !== "external"
    || asset.aiStatus !== "unscored"
    || asset.archivedAt !== null;

  if (notScorable) {
    finishJob(db, job.id, now, "done", null);
    return {
      claimed: true,
      jobId: job.id,
      objectId: job.objectId,
      outcome: "skipped",
      aiStatus: asset?.aiStatus ?? null,
      error: null,
    };
  }

  try {
    const scored = await scoreExternalAsset(db, actorForOwner(db, job.ownerSub), job.objectId, deps);
    finishJob(db, job.id, now, "done", null);
    return {
      claimed: true,
      jobId: job.id,
      objectId: job.objectId,
      outcome: "scored",
      aiStatus: scored.aiStatus,
      error: null,
    };
  } catch (error) {
    if (isDomainError(error) && (error.code === "CONFLICT" || error.code === "NOT_FOUND")) {
      finishJob(db, job.id, now, "done", null);
      return {
        claimed: true,
        jobId: job.id,
        objectId: job.objectId,
        outcome: "skipped",
        aiStatus: null,
        error: null,
      };
    }

    const message = error instanceof Error ? error.message : String(error);
    const exhausted = job.attempts >= LIFECYCLE_SCORE_MAX_ATTEMPTS;
    finishJob(
      db,
      job.id,
      now,
      exhausted ? "failed" : "pending",
      message.slice(0, 500),
      exhausted ? undefined : backoffAfter(now, job.attempts),
    );

    return {
      claimed: true,
      jobId: job.id,
      objectId: job.objectId,
      outcome: "failed",
      aiStatus: null,
      error: message,
    };
  }
}

/**
 * 半自动入口：先把该用户失败任务放回队列，再入队未打分资产，然后最多评 5 条。
 * 不碰已发布作品，也不复核 `needs_review`。
 */
export async function runLifecycleScorePass(
  db: AppDatabase,
  actor: ActorContext,
  deps: AssetServiceDeps = {},
  options: { now?: string } = {},
): Promise<LifecycleScorePassResult> {
  const now = options.now ?? new Date().toISOString();
  const requeued = requeueFailedScores(db, actor.sub, now);
  const enqueued = enqueueUnscoredAssets(db, { ownerSub: actor.sub, now });
  const outcomes = emptyOutcomes();
  let scored = 0;
  let skipped = 0;
  let failed = 0;
  let processed = 0;

  for (let index = 0; index < LIFECYCLE_SCORE_MANUAL_LIMIT; index += 1) {
    const step = await runLifecycleScoreOnce(db, deps, { now, ownerSub: actor.sub });
    if (!step.claimed) break;
    processed += 1;

    if (step.outcome === "scored") {
      scored += 1;
      if (step.aiStatus === "auto_pass" || step.aiStatus === "needs_review" || step.aiStatus === "low_value") {
        outcomes[step.aiStatus] += 1;
      }
    } else if (step.outcome === "skipped") {
      skipped += 1;
    } else if (step.outcome === "failed") {
      failed += 1;
    }
  }

  return {
    enqueued,
    requeued,
    processed,
    scored,
    skipped,
    failed,
    remaining: countPending(db, actor.sub),
    outcomes,
  };
}

/**
 * 后台一轮：发现未入队的未打分资产，再评分恰好一条。
 * 定时器只是这函数的外壳。
 */
export async function runLifecycleScoreTick(
  db: AppDatabase,
  deps: AssetServiceDeps = {},
  options: { now?: string } = {},
): Promise<LifecycleScoreStep & { enqueued: number }> {
  const now = options.now ?? new Date().toISOString();
  const enqueued = enqueueUnscoredAssets(db, { now });
  const step = await runLifecycleScoreOnce(db, deps, { now });
  return { ...step, enqueued };
}
