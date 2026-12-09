import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { openDatabase } from "../../src/server/db/client";
import { SqliteObjectRepository } from "../../src/server/repositories/sqlite-object-repository";

/**
 * 0012 迁移演练（ADR-032）：在只应用到 0011 的旧库上写入存量数据，
 * 再用完整迁移升级，验证 objects 重建无损、source 允许 imported、
 * 导入两张表与约束/索引就位，重复打开不会二次执行。
 */

const root = process.cwd();
const fullFolder = path.join(root, "drizzle");
const workDir = mkdtempSync(path.join(tmpdir(), "pakp-import-migration-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** 复制 0000–<count-1> 与截断后的 journal，得到一个「count 号之前」的库。 */
function legacyMigrations(dir: string, count = 12): string {
  mkdirSync(path.join(dir, "meta"), { recursive: true });

  const journal = JSON.parse(
    readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  const legacy = { ...journal, entries: journal.entries.slice(0, count) };

  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(legacy));

  for (const entry of legacy.entries) {
    copyFileSync(path.join(fullFolder, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
  }

  return dir;
}

function insertWork(
  sqlite: ReturnType<typeof openDatabase>["sqlite"],
  id: string,
  source: string,
): void {
  const at = "2026-03-01T00:00:00.000Z";
  sqlite
    .prepare(
      `insert into objects
         (id, type, title, library, source, origin, category_code, status, priority,
          owner_sub, revision, created_at, updated_at)
       values (?, 'work', ?, 'external', ?, 'self', 'article', 'draft', 'medium', 'u1', 1, ?, ?)`,
    )
    .run(id, `作品 ${id}`, source, at, at);
}

describe("0012 导入作业迁移", () => {
  it("存量对象无损、source 接受 imported、导入表约束齐全、重复打开幂等", async () => {
    const file = path.join(workDir, "legacy.db");
    const legacy = openDatabase({
      file,
      migrationsFolder: legacyMigrations(path.join(workDir, "legacy-migrations")),
    });

    const repo = new SqliteObjectRepository(legacy.db);
    const work = await repo.create({
      type: "work",
      title: "存量作品",
      library: "external",
      category: "article",
      ownerSub: "u1",
    });
    const asset = await repo.create({
      type: "asset",
      title: "存量资产",
      library: "external",
      source: "handwritten",
      ownerSub: "u1",
    });

    // 迁移前：CHECK 里没有 imported。
    expect(() => insertWork(legacy.sqlite, "w-pre", "imported")).toThrow(
      /CHECK constraint failed/,
    );

    const legacyTables = legacy.sqlite
      .prepare("select name from sqlite_master where type = 'table' and name like 'import_%'")
      .all();
    expect(legacyTables).toEqual([]);

    legacy.close();

    const upgraded = openDatabase({ file });

    try {
      // 1) 存量数据完好，objects 重建后仍然可读。
      const keptWork = upgraded.sqlite
        .prepare("select id, title, source, category_code, status from objects where id = ?")
        .get(work.id);
      expect(keptWork).toEqual({
        id: work.id,
        title: "存量作品",
        source: "handwritten",
        category_code: "article",
        status: "draft",
      });
      expect(
        upgraded.sqlite.prepare("select count(*) as n from objects where type = 'asset'").get(),
      ).toEqual({ n: 1 });
      expect(
        upgraded.sqlite.prepare("select id from objects where id = ?").get(asset.id),
      ).toEqual({ id: asset.id });

      // 2) source 现在接受 imported。
      insertWork(upgraded.sqlite, "w-imported", "imported");
      expect(
        upgraded.sqlite.prepare("select source from objects where id = 'w-imported'").get(),
      ).toEqual({ source: "imported" });

      // 3) objects 的索引在重建后全部恢复。
      const indexNames = upgraded.sqlite
        .prepare(
          "select name from sqlite_master where type = 'index' and tbl_name = 'objects' and name not like 'sqlite_%'",
        )
        .all()
        .map((row) => (row as { name: string }).name);
      expect(indexNames).toEqual(
        expect.arrayContaining([
          "objects_category_code_idx",
          "objects_owner_scope_idx",
          "objects_type_status_idx",
          "objects_library_idx",
          "objects_updated_at_idx",
          "objects_ai_status_idx",
          "objects_value_level_idx",
          "objects_origin_work_uq",
        ]),
      );

      // 4) 导入两张表就位。
      const tables = upgraded.sqlite
        .prepare("select name from sqlite_master where type = 'table' and name like 'import_%'")
        .all()
        .map((row) => (row as { name: string }).name)
        .sort();
      expect(tables).toEqual(["import_items", "import_jobs"]);

      const jobColumns = upgraded.sqlite
        .prepare("select name from pragma_table_info('import_jobs')")
        .all()
        .map((row) => (row as { name: string }).name);
      expect(jobColumns).toEqual(
        expect.arrayContaining([
          "id",
          "owner_sub",
          "name",
          "status",
          "auto_extract",
          "total",
          "done",
          "failed",
          "skipped",
          "model_calls",
          "summary_json",
          "error",
          "created_at",
          "updated_at",
          "category_code",
        ]),
      );

      const itemColumns = upgraded.sqlite
        .prepare("select name from pragma_table_info('import_items')")
        .all()
        .map((row) => (row as { name: string }).name);
      expect(itemColumns).toEqual(
        expect.arrayContaining([
          "id",
          "job_id",
          "filename",
          "size_bytes",
          "mime",
          "content_hash",
          "object_id",
          "stage",
          "attempts",
          "resume_stage",
          "retry_at",
          "error",
          "ai_category",
          "ai_tags_json",
          "ai_confidence",
          "assets_created",
          "claimed_at",
          "claimed_by",
          "created_at",
          "updated_at",
        ]),
      );

      const at = "2026-03-01T00:00:00.000Z";
      upgraded.sqlite
        .prepare(
          `insert into import_jobs (id, owner_sub, name, status, created_at, updated_at)
           values ('job-1', 'u1', '迁移演练', 'queued', ?, ?)`,
        )
        .run(at, at);

      // 5) 状态 CHECK 生效。
      expect(() =>
        upgraded.sqlite
          .prepare(
            `insert into import_jobs (id, owner_sub, name, status, created_at, updated_at)
             values ('job-bad', 'u1', '坏状态', 'weird', ?, ?)`,
          )
          .run(at, at),
      ).toThrow(/CHECK constraint failed/);

      const insertItem = (id: string, stage: string, hash: string | null) =>
        upgraded.sqlite
          .prepare(
            `insert into import_items
               (id, job_id, filename, size_bytes, content_hash, stage, attempts, assets_created, created_at, updated_at)
             values (?, 'job-1', ?, 10, ?, ?, 0, 0, ?, ?)`,
          )
          .run(id, `${id}.txt`, hash, stage, at, at);

      // 6) 同作业同内容最多一条「非跳过」条目；重复上传记为 skipped 可以留痕。
      insertItem("item-1", "uploaded", "hash-a");
      expect(() => insertItem("item-2", "uploaded", "hash-a")).toThrow(
        /UNIQUE constraint failed/,
      );
      insertItem("item-3", "skipped", "hash-a");
      insertItem("item-4", "skipped", "hash-a");
      expect(
        upgraded.sqlite
          .prepare("select count(*) as n from import_items where content_hash = 'hash-a'")
          .get(),
      ).toEqual({ n: 3 });

      // 7) 外键：删作业级联删条目；引用对象删掉时条目置空。
      upgraded.sqlite.prepare("delete from import_jobs where id = 'job-1'").run();
      expect(upgraded.sqlite.prepare("select count(*) as n from import_items").get()).toEqual({
        n: 0,
      });

      // 8) 外键自检为空（objects 重建没有留下悬空引用）。
      expect(upgraded.sqlite.prepare("pragma foreign_key_check").all()).toEqual([]);

      const applied = upgraded.sqlite
        .prepare("select count(*) as n from __drizzle_migrations")
        .get() as { n: number };
      // 当前 journal 条数（0000–0052：0051 费用单一事实源、0052 发布页发散度）。再加迁移时这里要跟着变。
      // 当前 journal 条数（0000–0051）。再加迁移时这里要跟着变。
      expect(applied.n).toBe(53);
    } finally {
      upgraded.close();
    }

    // 9) 重复打开：不再执行迁移，数据原样保留。
    const reopened = openDatabase({ file });

    try {
      expect(
        reopened.sqlite.prepare("select count(*) as n from __drizzle_migrations").get(),
      ).toEqual({ n: 52 });
      expect(
        reopened.sqlite.prepare("select title from objects where id = ?").get(work.id),
      ).toEqual({ title: "存量作品" });
      expect(
        reopened.sqlite.prepare("select source from objects where id = 'w-imported'").get(),
      ).toEqual({ source: "imported" });
    } finally {
      reopened.close();
    }
  });
});

describe("0015 未提炼迁移", () => {
  it("三条固定停止文案回填 pending_extract、作业收敛 partial、索引与外键齐全", async () => {
    const file = path.join(workDir, "legacy-0015.db");
    const legacy = openDatabase({
      file,
      migrationsFolder: legacyMigrations(path.join(workDir, "legacy-migrations-0015"), 15),
    });

    const at = "2026-03-01T00:00:00.000Z";

    legacy.sqlite
      .prepare(
        `insert into import_jobs (id, owner_sub, name, status, auto_extract, total, done, failed,
           skipped, model_calls, created_at, updated_at)
         values ('job-old', 'u1', '历史作业', 'done', 0, 6, 5, 1, 0, 6, ?, ?)`,
      )
      .run(at, at);

    const insertItem = (id: string, stage: string, error: string | null, assets: number) =>
      legacy.sqlite
        .prepare(
          `insert into import_items
             (id, job_id, filename, size_bytes, stage, attempts, assets_created, error, created_at, updated_at)
           values (?, 'job-old', ?, 10, ?, 0, ?, ?, ?, ?)`,
        )
        .run(id, `${id}.md`, stage, assets, error, at, at);

    insertItem("i-auto-off", "done", "已按设置停在待提炼（未开启自动提炼）", 0);
    insertItem("i-no-model", "done", "待人工确认：尚未绑定大模型，未自动提炼", 0);
    insertItem(
      "i-budget",
      "done",
      "达到模型调用上限 200，已停止自动提炼；草稿保留在待提炼",
      0,
    );
    // 真提炼过的与命中重复的留在 done；拿不准的行不动。
    insertItem("i-extracted", "done", null, 2);
    insertItem("i-duplicate", "done", "该草稿已提炼过，跳过", 0);
    insertItem("i-failed", "failed", "上传失败：RAGFlow 502", 0);

    legacy.close();

    const upgraded = openDatabase({ file });

    try {
      const byId = (id: string) =>
        upgraded.sqlite
          .prepare("select stage, error from import_items where id = ?")
          .get(id) as { stage: string; error: string | null };

      expect(byId("i-auto-off").stage).toBe("pending_extract");
      expect(byId("i-no-model").stage).toBe("pending_extract");
      expect(byId("i-budget").stage).toBe("pending_extract");
      // 回填只改 stage，停止原因原样保留，便于事后追溯。
      expect(byId("i-auto-off").error).toBe("已按设置停在待提炼（未开启自动提炼）");
      expect(byId("i-extracted")).toEqual({ stage: "done", error: null });
      expect(byId("i-duplicate").stage).toBe("done");
      expect(byId("i-failed").stage).toBe("failed");

      // 作业侧重算与状态收敛；0016 把 done 等计数也按条目重算。
      const job = upgraded.sqlite
        .prepare("select status, total, done, failed, skipped, pending_extract, extract_calls, extract_budget_base, extract_started_at from import_jobs where id = 'job-old'")
        .get() as {
        status: string;
        total: number;
        done: number;
        failed: number;
        skipped: number;
        pending_extract: number;
        extract_calls: number;
        extract_budget_base: number;
        extract_started_at: string | null;
      };
      expect(job).toEqual({
        status: "partial",
        total: 6,
        done: 2,
        failed: 1,
        skipped: 0,
        pending_extract: 3,
        extract_calls: 0,
        extract_budget_base: 0,
        extract_started_at: null,
      });

      // 新状态的 CHECK 生效：partial 可写，未知状态仍被拒。
      expect(() =>
        upgraded.sqlite
          .prepare(
            `insert into import_jobs (id, owner_sub, name, status, created_at, updated_at)
             values ('job-partial', 'u1', '新作业', 'partial', ?, ?)`,
          )
          .run(at, at),
      ).not.toThrow();
      expect(() =>
        upgraded.sqlite
          .prepare(
            `insert into import_jobs (id, owner_sub, name, status, created_at, updated_at)
             values ('job-weird', 'u1', '坏状态', 'weird', ?, ?)`,
          )
          .run(at, at),
      ).toThrow(/CHECK constraint failed/);

      // 条目 stage 接受 pending_extract，resume_stage 不接受。
      expect(() =>
        upgraded.sqlite
          .prepare(
            `insert into import_items
               (id, job_id, filename, size_bytes, stage, attempts, assets_created, created_at, updated_at)
             values ('i-new', 'job-partial', 'new.md', 10, 'pending_extract', 0, 0, ?, ?)`,
          )
          .run(at, at),
      ).not.toThrow();
      expect(() =>
        upgraded.sqlite
          .prepare(
            `insert into import_items
               (id, job_id, filename, size_bytes, stage, resume_stage, attempts, assets_created, created_at, updated_at)
             values ('i-bad', 'job-partial', 'bad.md', 10, 'failed', 'pending_extract', 0, 0, ?, ?)`,
          )
          .run(at, at),
      ).toThrow(/CHECK constraint failed/);

      // 重建后索引逐字恢复（外键自检另见下条）。
      const itemIndexes = upgraded.sqlite
        .prepare(
          "select name from sqlite_master where type = 'index' and tbl_name = 'import_items' and name not like 'sqlite_%' order by name",
        )
        .all()
        .map((row) => (row as { name: string }).name);
      expect(itemIndexes).toEqual([
        "import_items_batch_idx",
        "import_items_claim_idx",
        "import_items_hash_idx",
        "import_items_job_hash_uq",
        "import_items_job_idx",
        "import_items_stage_idx",
      ]);

      const jobIndexes = upgraded.sqlite
        .prepare(
          "select name from sqlite_master where type = 'index' and tbl_name = 'import_jobs' and name not like 'sqlite_%' order by name",
        )
        .all()
        .map((row) => (row as { name: string }).name);
      expect(jobIndexes).toEqual(["import_jobs_owner_idx", "import_jobs_status_idx"]);

      // 外键：删作业级联删条目；条目引用对象删掉时置空。
      upgraded.sqlite.prepare("delete from import_jobs where id = 'job-partial'").run();
      expect(
        upgraded.sqlite.prepare("select count(*) as n from import_items where job_id = 'job-partial'").get(),
      ).toEqual({ n: 0 });
      expect(upgraded.sqlite.prepare("pragma foreign_key_check").all()).toEqual([]);

      expect(
        upgraded.sqlite.prepare("select count(*) as n from __drizzle_migrations").get(),
      ).toEqual({ n: 52 });
    } finally {
      upgraded.close();
    }

    // 重复打开不二次执行：回填不会被重复应用。`i-new` 已随作业级联删除。
    const reopened = openDatabase({ file });

    try {
      expect(
        reopened.sqlite.prepare("select count(*) as n from import_items where stage = 'pending_extract'").get(),
      ).toEqual({ n: 3 });
      expect(
        reopened.sqlite.prepare("select count(*) as n from __drizzle_migrations").get(),
      ).toEqual({ n: 52 });
    } finally {
      reopened.close();
    }
  });
});

describe("0017 批次进度标记", () => {
  it("只给迁移瞬间在途批次盖戳，历史批次保持空，重复打开幂等", () => {
    const file = path.join(workDir, "legacy-0017.db");
    const legacy = openDatabase({
      file,
      migrationsFolder: legacyMigrations(path.join(workDir, "legacy-migrations-0017"), 17),
    });

    const at = "2026-03-01T00:00:00.000Z";
    const startedAt = "2026-03-02T00:00:00.000Z";
    const after = "2026-03-02T01:00:00.000Z";

    const insertJob = (id: string, status: string, started: string | null) =>
      legacy.sqlite
        .prepare(
          `insert into import_jobs (id, owner_sub, name, status, created_at, updated_at, extract_started_at)
           values (?, 'u1', ?, ?, ?, ?, ?)`,
        )
        .run(id, `作业 ${id}`, status, at, at, started);

    const insertItem = (id: string, jobId: string, updatedAt: string, stage = "done") =>
      legacy.sqlite
        .prepare(
          `insert into import_items
             (id, job_id, filename, size_bytes, stage, attempts, assets_created, created_at, updated_at)
           values (?, ?, ?, 1, ?, 0, 0, ?, ?)`,
        )
        .run(id, jobId, `${id}.md`, stage, at, updatedAt);

    insertJob("job-running", "running", startedAt);
    insertItem("i-batch", "job-running", after);
    insertItem("i-before", "job-running", at);
    // 作业不在批次中：即便条目更新时间更晚，也不该盖戳。
    insertJob("job-idle", "partial", null);
    insertItem("i-idle", "job-idle", after, "pending_extract");

    legacy.close();

    const upgraded = openDatabase({ file });

    try {
      const stamp = (id: string) =>
        (
          upgraded.sqlite
            .prepare("select extract_batch_at from import_items where id = ?")
            .get(id) as { extract_batch_at: string | null }
        ).extract_batch_at;

      expect(stamp("i-batch")).toBe(startedAt);
      expect(stamp("i-before")).toBeNull();
      expect(stamp("i-idle")).toBeNull();

      expect(
        upgraded.sqlite
          .prepare(
            "select name from sqlite_master where type = 'index' and name = 'import_items_batch_idx'",
          )
          .get(),
      ).toEqual({ name: "import_items_batch_idx" });

      expect(
        upgraded.sqlite.prepare("select count(*) as n from __drizzle_migrations").get(),
      ).toEqual({ n: 52 });
    } finally {
      upgraded.close();
    }

    const reopened = openDatabase({ file });

    try {
      // 重复打开不重跑回填：`i-before` 不会被补戳。
      expect(
        reopened.sqlite
          .prepare("select count(*) as n from import_items where extract_batch_at is not null")
          .get(),
      ).toEqual({ n: 1 });
    } finally {
      reopened.close();
    }
  });
});
