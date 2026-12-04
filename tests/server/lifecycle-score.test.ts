import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AI_DIMENSIONS, VALUE_DIMENSION_KEYS } from "../../src/domain/value";
import type { BusinessObject } from "../../src/domain/objects";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { lifecycleJobs } from "../../src/server/db/schema";
import { SqliteObjectRepository } from "../../src/server/repositories/sqlite-object-repository";
import type { AiChatFn } from "../../src/server/services/asset-ai";
import { lifecycleQueueNote } from "../../src/lib/lifecycle-score";
import {
  LIFECYCLE_SCORE_MAX_ATTEMPTS,
  readLifecycleQueueStatus,
  runLifecycleScorePass,
  runLifecycleScoreTick,
} from "../../src/server/services/lifecycle-service";
import { actor } from "../helpers/actor";

/**
 * 自动 / 半自动评分只调用现有六维打分。
 * 已发布作品保持原状；待复核不会被自动通过。
 */

function chat(plan: { score?: number; value?: number; scoreError?: boolean }): AiChatFn {
  return async (request) => {
    if (request.system.includes("5 维价值评估")) {
      const value = plan.value ?? 4;
      return JSON.stringify({
        dimensions: VALUE_DIMENSION_KEYS.map((key) => ({ key, score: value, reason: "理由" })),
      });
    }
    if (plan.scoreError) throw new Error("模型连接失败");
    const score = plan.score ?? 80;
    return JSON.stringify({
      dimensions: AI_DIMENSIONS.map((dimension) => ({
        key: dimension.key,
        score,
        reason: "理由",
      })),
    });
  };
}

let handle: DatabaseHandle;
let repo: SqliteObjectRepository;

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterAll(() => {
  handle.close();
});

beforeEach(() => {
  handle.sqlite.exec(`
    DELETE FROM lifecycle_jobs;
    DELETE FROM sync_jobs;
    DELETE FROM library_events;
    DELETE FROM content_refs;
    DELETE FROM audit_events;
    DELETE FROM objects;
  `);
  repo = new SqliteObjectRepository(handle.db);
});

function externalAsset(ownerSub = "u1", title = "待评分"): Promise<BusinessObject> {
  return repo.create({
    type: "asset",
    title,
    library: "external",
    ownerSub,
    source: "ai_extracted",
    sourceType: "ai_extract",
    aiStatus: "unscored",
  });
}

async function publishedWork(): Promise<BusinessObject> {
  const work = await repo.create({
    type: "work",
    title: "已发布作品",
    library: "external",
    category: "course",
    ownerSub: "u1",
  });
  await repo.changeStatus({ objectId: work.id, to: "finished" });
  return repo.changeStatus({ objectId: work.id, to: "published" });
}

function jobFor(objectId: string) {
  return handle.db.select().from(lifecycleJobs).where(eq(lifecycleJobs.objectId, objectId)).get();
}

describe("lifecycle score", () => {
  it("半自动评分沿用 75 分自动入库，第二次不再打", async () => {
    const asset = await externalAsset();
    const deps = { chat: chat({ score: 80, value: 4 }), model: "test-model" };

    const first = await runLifecycleScorePass(handle.db, actor("u1"), deps, {
      now: "2026-12-04T00:00:00.000Z",
    });

    expect(first.scored).toBe(1);
    expect(first.outcomes.auto_pass).toBe(1);
    const scored = await repo.findById(asset.id);
    expect(scored?.library).toBe("internal");
    expect(scored?.aiStatus).toBe("auto_pass");
    expect(scored?.valueLevel).toBe("A");
    expect(scored?.aiScore).toBe(80);

    const second = await runLifecycleScorePass(handle.db, actor("u1"), deps, {
      now: "2026-12-04T00:05:00.000Z",
    });
    expect(second.scored).toBe(0);
    expect(second.processed).toBe(0);
    expect((await repo.findById(asset.id))?.revision).toBe(scored?.revision);
  });

  it("60–74 停在待复核，作品不会被实践", async () => {
    const asset = await externalAsset();
    const work = await publishedWork();
    const before = await repo.findById(work.id);

    const result = await runLifecycleScoreTick(
      handle.db,
      { chat: chat({ score: 70 }), model: "test-model" },
      { now: "2026-12-04T00:00:00.000Z" },
    );

    expect(result.outcome).toBe("scored");
    const scored = await repo.findById(asset.id);
    expect(scored?.aiStatus).toBe("needs_review");
    expect(scored?.library).toBe("external");
    expect(scored?.valueLevel).toBeNull();

    const after = await repo.findById(work.id);
    expect(after).toMatchObject({
      status: "published",
      practicedAt: null,
      settledAssetId: null,
      revision: before?.revision,
    });

    const again = await runLifecycleScoreTick(handle.db, { chat: chat({ score: 70 }), model: "test-model" }, {
      now: "2026-12-04T00:10:00.000Z",
    });
    expect(again.outcome).toBe("idle");
    expect((await repo.findById(asset.id))?.aiStatus).toBe("needs_review");
  });

  it("模型失败退避三次后停住，手动重排后可以再评", async () => {
    const asset = await externalAsset();
    const failing = { chat: chat({ scoreError: true }), model: "test-model" };
    let now = Date.parse("2026-12-04T00:00:00.000Z");

    for (let attempt = 1; attempt <= LIFECYCLE_SCORE_MAX_ATTEMPTS; attempt += 1) {
      const step = await runLifecycleScoreTick(handle.db, failing, { now: new Date(now).toISOString() });
      expect(step.outcome).toBe("failed");
      now += attempt * 60_000 + 1_000;
    }

    const failed = jobFor(asset.id);
    expect(failed?.state).toBe("failed");
    expect(failed?.attempts).toBe(LIFECYCLE_SCORE_MAX_ATTEMPTS);
    expect((await repo.findById(asset.id))?.aiStatus).toBe("unscored");

    const stuck = await runLifecycleScoreTick(handle.db, failing, { now: new Date(now + 86_400_000).toISOString() });
    expect(stuck.outcome).toBe("idle");

    const recovered = await runLifecycleScorePass(
      handle.db,
      actor("u1"),
      { chat: chat({ score: 50 }), model: "test-model" },
      { now: "2026-12-05T00:00:00.000Z" },
    );
    expect(recovered.requeued).toBe(1);
    expect(recovered.outcomes.low_value).toBe(1);
    expect((await repo.findById(asset.id))?.library).toBe("external");
    expect((await repo.findById(asset.id))?.aiStatus).toBe("low_value");
  });

  it("只评当前用户的未打分外库资产", async () => {
    const mine = await externalAsset("u1", "我的");
    const theirs = await externalAsset("u2", "别人的");

    const result = await runLifecycleScorePass(
      handle.db,
      actor("u1"),
      { chat: chat({ score: 40 }), model: "test-model" },
      { now: "2026-12-04T00:00:00.000Z" },
    );

    expect(result.scored).toBe(1);
    expect((await repo.findById(mine.id))?.aiStatus).toBe("low_value");
    expect((await repo.findById(theirs.id))?.aiStatus).toBe("unscored");
    expect(jobFor(theirs.id)).toBeUndefined();
  });

  it("失败停住后只读快照可见，且不改队列、不看见别人的任务", async () => {
    const asset = await externalAsset();
    const now = "2026-12-04T00:00:00.000Z";
    await runLifecycleScoreTick(
      handle.db,
      { chat: chat({ scoreError: true }), model: "test-model" },
      { now },
    );
    const stuck = jobFor(asset.id);
    expect(stuck?.state).toBe("pending");

    for (let attempt = 1; attempt < LIFECYCLE_SCORE_MAX_ATTEMPTS; attempt += 1) {
      await runLifecycleScoreTick(
        handle.db,
        { chat: chat({ scoreError: true }), model: "test-model" },
        { now: new Date(Date.parse(now) + attempt * 120_000).toISOString() },
      );
    }

    const failed = jobFor(asset.id);
    expect(failed?.state).toBe("failed");
    const snapshot = JSON.stringify(failed);

    const status = readLifecycleQueueStatus(handle.db, "u1", {
      env: { LIFECYCLE_SCORE_ENABLED: "false" },
    });
    expect(status.workerEnabled).toBe(false);
    expect(status.stopped).toBe(true);
    expect(status.failed).toBe(1);
    expect(status.latestFailure).toMatchObject({
      objectId: asset.id,
      title: "待评分",
      attempts: LIFECYCLE_SCORE_MAX_ATTEMPTS,
    });
    expect(status.latestFailure?.message).toContain("模型连接失败");
    expect(lifecycleQueueNote(status)).toContain("评分已停止");
    expect(JSON.stringify(jobFor(asset.id))).toBe(snapshot);
    expect(readLifecycleQueueStatus(handle.db, "u2").failed).toBe(0);
    expect(readLifecycleQueueStatus(handle.db, "u2").stopped).toBe(false);

    expect(
      lifecycleQueueNote({
        workerEnabled: true,
        pending: 2,
        running: 1,
        failed: 0,
        stopped: false,
        latestFailure: null,
      }),
    ).toContain("待处理 2");
    expect(
      lifecycleQueueNote({
        workerEnabled: true,
        pending: 0,
        running: 0,
        failed: 0,
        stopped: false,
        latestFailure: null,
      }),
    ).toBeNull();
  });
});
