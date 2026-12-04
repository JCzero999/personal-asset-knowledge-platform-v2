import { existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import Database from "better-sqlite3";
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { importItems, importJobs } from "../../src/server/db/schema";
import {
  actorForOwner,
  listImportJobs,
  queueExtractAll,
  type ImportJobView,
} from "../../src/server/services/import-service";

/**
 * 批量提炼进度在真实库快照上的验收（ADR-041 后续）。
 *
 * `data/app.db` 只做 `VACUUM INTO` 只读复制，所有入队 / 推进模拟都在临时副本上，
 * 不连模型、不烧额度。默认跳过，显式开启：
 *
 *   IMPORT_SNAPSHOT_VERIFY=1 node node_modules/vitest/vitest.mjs run \
 *     tests/server/import-extract-batch-live.test.ts
 *
 * 「推进几条」用直接改 stage 模拟 worker 的写入（真跑管线会消耗模型额度），
 * 本文件验的是进度口径，不是提炼质量。
 */

const realDb = path.resolve("data/app.db");
const enabled = process.env.IMPORT_SNAPSHOT_VERIFY === "1" && existsSync(realDb);
const snapshot = path.join(os.tmpdir(), `pakp-batch-progress-${process.pid}-${Date.now()}.db`);

let handle: DatabaseHandle | null = null;

afterAll(() => {
  handle?.close();
  rmSync(snapshot, { force: true });
});

function batchOf(job: ImportJobView) {
  return job.extractBatch;
}

describe.skipIf(!enabled)("真实库快照 · 批次进度", () => {
  it("入队 587 条后数字会动，额度停下时 remaining 不撒谎", () => {
    // 只读复制：源库以 readonly 打开，VACUUM INTO 生成独立副本。
    const source = new Database(realDb, { readonly: true });
    source.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
    source.close();

    handle = openDatabase({ file: snapshot });
    const db = handle.db;

    const owners = db
      .selectDistinct({ ownerSub: importJobs.ownerSub })
      .from(importJobs)
      .all()
      .map((row) => row.ownerSub);
    expect(owners.length).toBeGreaterThan(0);

    const views = () => owners.flatMap((sub) => listImportJobs(db, actorForOwner(db, sub)));
    const fresh = views();

    // 1) 从未入队：所有作业的 extractBatch 都是 null。
    console.log(
      "[snapshot] before",
      fresh.map((job) => ({ name: job.name, pending: job.pendingExtract, batch: batchOf(job) })),
    );
    expect(fresh.every((job) => job.extractBatch === null)).toBe(true);

    // 2) 一键入队全部未提炼条目。
    const queued = owners
      .map((sub) => queueExtractAll(db, actorForOwner(db, sub)))
      .reduce((sum, result) => sum + result.queued, 0);
    console.log("[snapshot] queued", queued);
    expect(queued).toBe(587);

    const started = views().filter((job) => job.extractBatch);
    const total = started.reduce((sum, job) => sum + job.extractBatch!.total, 0);
    console.log(
      "[snapshot] started",
      started.map((job) => ({ name: job.name, batch: job.extractBatch })),
    );
    expect(total).toBe(587);
    expect(
      started.every(
        (job) =>
          job.extractBatch!.done === 0 &&
          job.extractBatch!.failed === 0 &&
          job.extractBatch!.remaining === job.extractBatch!.total,
      ),
    ).toBe(true);

    // 3) 模拟 worker 推进：拿条目最多的作业，跑完 3 条、失败 1 条。
    const bySize = [...started].sort((a, b) => b.extractBatch!.total - a.extractBatch!.total);
    const first = bySize[0];
    const stamped = db
      .select({ id: importItems.id })
      .from(importItems)
      .where(eq(importItems.extractBatchAt, first.extractBatch!.startedAt!))
      .all();
    expect(stamped.length).toBe(first.extractBatch!.total);

    const mark = (id: string, stage: "done" | "failed") =>
      db
        .update(importItems)
        .set({ stage, updatedAt: new Date().toISOString() })
        .where(eq(importItems.id, id))
        .run();

    for (const item of stamped.slice(0, 3)) mark(item.id, "done");
    mark(stamped[3].id, "failed");

    const after = views().find((job) => job.id === first.id)!;
    console.log("[snapshot] after 3 done + 1 failed", after.extractBatch);
    expect(after.extractBatch).toMatchObject({
      total: first.extractBatch!.total,
      done: 3,
      failed: 1,
      remaining: first.extractBatch!.total - 4,
    });

    // 4) 额度停下：换一个同样不少于 5 条的作业，把 4 条归位到未提炼。
    expect(bySize.length).toBeGreaterThan(1);
    const second = bySize[1];
    const secondStamped = db
      .select({ id: importItems.id })
      .from(importItems)
      .where(eq(importItems.extractBatchAt, second.extractBatch!.startedAt!))
      .all();

    for (const item of secondStamped.slice(0, 4)) {
      db.update(importItems)
        .set({
          stage: "pending_extract",
          error: "达到模型调用上限，已停止自动提炼；草稿保留在待提炼",
          updatedAt: new Date().toISOString(),
        })
        .where(eq(importItems.id, item.id))
        .run();
    }
    db.update(importJobs)
      .set({ status: "partial", pendingExtract: 4 })
      .where(eq(importJobs.id, second.id))
      .run();

    const stopped = views().find((job) => job.id === second.id)!;
    console.log("[snapshot] budget stop", stopped.extractBatch);
    expect(stopped.extractBatch).toMatchObject({
      total: second.extractBatch!.total,
      done: 0,
      failed: 0,
      remaining: second.extractBatch!.total,
    });

    // 5) 真实库没被碰过：仍是 8 个 partial / 587 条未提炼、没有任何批次。
    const verify = new Database(realDb, { readonly: true });
    try {
      const jobs = verify
        .prepare("select count(*) as n from import_jobs where status = 'partial'")
        .get() as { n: number };
      const pending = verify
        .prepare("select count(*) as n from import_items where stage = 'pending_extract'")
        .get() as { n: number };
      const running = verify
        .prepare("select count(*) as n from import_jobs where extract_started_at is not null")
        .get() as { n: number };
      console.log("[snapshot] real db untouched", { jobs, pending, running });
      expect(jobs.n).toBe(8);
      expect(pending.n).toBe(587);
      expect(running.n).toBe(0);
    } finally {
      verify.close();
    }
  });
});
