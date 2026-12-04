import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { importItems, importJobs } from "../../src/server/db/schema";
import { ulid } from "../../src/server/db/id";
import {
  createImportJob,
  listImportJobs,
  queueExtractBatch,
  type ImportJobView,
} from "../../src/server/services/import-service";
import { actor } from "../helpers/actor";

/**
 * 「本批提炼」进度（`extractBatch`）：只算最近一次入队放回队列的条目。
 *
 * 归属看 `import_items.extract_batch_at`，不看 `updated_at`——后者会被重试、
 * 归位、租约改写；额度停下时没跑完的条目必须继续留在 remaining 里。
 */

const EARLIER = "2026-03-01T08:00:00.000Z";

let handle: DatabaseHandle;

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterAll(() => {
  handle.close();
});

beforeEach(() => {
  handle.sqlite.exec(`
    DELETE FROM import_items;
    DELETE FROM import_jobs;
    DELETE FROM audit_events;
    DELETE FROM objects;
  `);
});

function owner(sub = "u1") {
  return actor(sub);
}

/** 建作业并直接摆好条目：本文件只关心进度口径，不走上传 / 解析链路。 */
function jobWith(
  stages: string[],
  options: { status?: string; startedAt?: string | null; updatedAt?: string } = {},
): { jobId: string; itemIds: string[] } {
  const jobId = createImportJob(handle.db, owner(), { name: "批次进度" }).id;

  const itemIds = stages.map((stage) => {
    const id = ulid();
    handle.db
      .insert(importItems)
      .values({
        id,
        jobId,
        filename: `${id}.txt`,
        stage,
        createdAt: EARLIER,
        updatedAt: options.updatedAt ?? EARLIER,
      })
      .run();
    return id;
  });

  handle.db
    .update(importJobs)
    .set({
      status: options.status ?? "partial",
      total: stages.length,
      pendingExtract: stages.filter((stage) => stage === "pending_extract").length,
      extractStartedAt: options.startedAt === undefined ? null : options.startedAt,
      updatedAt: EARLIER,
    })
    .where(eq(importJobs.id, jobId))
    .run();

  return { jobId, itemIds };
}

function view(jobId: string): ImportJobView {
  const job = listImportJobs(handle.db, owner()).find((entry) => entry.id === jobId);
  if (!job) throw new Error("作业不在列表里");
  return job;
}

/** 模拟 worker 推进 / 归位：只改 stage 与 updated_at。 */
function setStage(itemId: string, stage: string, error: string | null = null): void {
  handle.db
    .update(importItems)
    .set({ stage, error, updatedAt: new Date().toISOString() })
    .where(eq(importItems.id, itemId))
    .run();
}

describe("extractBatch", () => {
  it("从未入队过：返回 null", () => {
    const { jobId } = jobWith(["pending_extract", "pending_extract"]);

    expect(view(jobId).extractBatch).toBeNull();
  });

  it("入队后给出本批总数，完成数为 0", () => {
    const { jobId } = jobWith([
      "pending_extract",
      "pending_extract",
      "pending_extract",
      "failed",
    ]);

    const result = queueExtractBatch(handle.db, owner(), jobId);

    // 失败条目不会被「提炼这批」重新入队，本批只含 3 条未提炼。
    expect(result.queued).toBe(3);
    expect(result.job.extractBatch).toEqual({
      total: 3,
      done: 0,
      failed: 0,
      remaining: 3,
      startedAt: expect.any(String),
    });
    // 轮询那一侧看到的是同一个数。
    expect(view(jobId).extractBatch).toEqual(result.job.extractBatch);
  });

  it("跑完 3 条后 done 增加、remaining 减少；updated_at 被改写不影响归属", () => {
    const { jobId, itemIds } = jobWith(Array.from({ length: 5 }, () => "pending_extract"));
    queueExtractBatch(handle.db, owner(), jobId);

    for (const id of itemIds.slice(0, 3)) setStage(id, "done");
    setStage(itemIds[3], "failed", "解析失败：格式不支持");

    expect(view(jobId).extractBatch).toMatchObject({
      total: 5,
      done: 3,
      failed: 1,
      remaining: 1,
    });
  });

  it("额度停下时 remaining 保持真实值，不归零", () => {
    const { jobId, itemIds } = jobWith(Array.from({ length: 5 }, () => "pending_extract"));
    queueExtractBatch(handle.db, owner(), jobId);

    // 2 条跑完，3 条因额度停下归位到未提炼；作业回到 partial。
    for (const id of itemIds.slice(0, 2)) setStage(id, "done");
    for (const id of itemIds.slice(2)) setStage(id, "pending_extract", "达到模型调用上限 10 次，已停止自动提炼；草稿保留在待提炼");
    handle.db
      .update(importJobs)
      .set({ status: "partial", pendingExtract: 3 })
      .where(eq(importJobs.id, jobId))
      .run();

    expect(view(jobId).extractBatch).toMatchObject({
      total: 5,
      done: 2,
      failed: 0,
      remaining: 3,
    });
  });

  it("上一批完成的条目不重复计入新一批", () => {
    const { jobId, itemIds } = jobWith(["pending_extract", "pending_extract"]);
    queueExtractBatch(handle.db, owner(), jobId);
    for (const id of itemIds) setStage(id, "done");

    // 新放进 3 条未提炼，再触发一批（作业回到 partial）。
    for (let index = 0; index < 3; index += 1) {
      handle.db
        .insert(importItems)
        .values({
          id: ulid(),
          jobId,
          filename: `new-${index}.txt`,
          stage: "pending_extract",
          createdAt: EARLIER,
          updatedAt: EARLIER,
        })
        .run();
    }
    handle.db
      .update(importJobs)
      .set({ status: "partial", total: 5, done: 2, pendingExtract: 3 })
      .where(eq(importJobs.id, jobId))
      .run();

    const result = queueExtractBatch(handle.db, owner(), jobId);

    expect(result.queued).toBe(3);
    expect(result.job.extractBatch).toMatchObject({ total: 3, done: 0, remaining: 3 });
  });

  it("批次之外被重试的条目（updated_at 更新）不算进本批", () => {
    const { jobId } = jobWith(["pending_extract", "pending_extract", "failed"], {
      updatedAt: new Date().toISOString(),
    });
    queueExtractBatch(handle.db, owner(), jobId);

    // 老失败条目在入队后被单独重试，updated_at 比批次起点还新，但没有批次标记。
    const stale = handle.db
      .select()
      .from(importItems)
      .where(eq(importItems.stage, "failed"))
      .get()!;
    setStage(stale.id, "ready");

    expect(view(jobId).extractBatch).toMatchObject({ total: 2, done: 0, failed: 0, remaining: 2 });
  });

  it("入队后没有条目真正进队时返回 null，而不是 0 / 0", () => {
    const { jobId } = jobWith([]);
    handle.db
      .update(importJobs)
      .set({ status: "partial", extractStartedAt: EARLIER, updatedAt: EARLIER })
      .where(eq(importJobs.id, jobId))
      .run();

    expect(view(jobId).extractBatch).toBeNull();
  });
});
