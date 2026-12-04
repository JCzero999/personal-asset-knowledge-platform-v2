/**
 * 迁移演练（ADR-040）：在 **数据库副本** 上跑一遍 0015「导入未提炼」，用 ADR 验收口径
 * 核对 pending_extract / partial 的条数与不变量，再决定是否对真实库执行。
 * 整个过程不改源库；备份用 `VACUUM INTO`，WAL 里未 checkpoint 的写入也会落到备份文件。
 *
 * 用法：
 *   node scripts/rehearse-import-extract-migration.mjs                  # 演练 data/app.db
 *   node scripts/rehearse-import-extract-migration.mjs path/to/app.db    # 只演练指定库
 *
 * 产物：data/backups/<时间戳>/<库名>.db（备份）与同名 .report.json（报告）。
 * 演练副本放在系统临时目录，结束后删除；备份永远保留。
 */
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const migrationsFolder = path.resolve("drizzle");
const backupRoot = path.resolve("data", "backups", timestamp());
const sources = process.argv.length > 2 ? process.argv.slice(2) : ["data/app.db"];

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function count(sqlite, sql, params = []) {
  try {
    return sqlite.prepare(sql).get(...params)?.n ?? 0;
  } catch {
    return "n/a";
  }
}

function safeAll(sqlite, sql) {
  try {
    return sqlite.prepare(sql).all();
  } catch {
    return "n/a";
  }
}

/** `VACUUM INTO` 生成一致快照，且备份文件不带 WAL 旁文件。 */
function backup(source, target) {
  mkdirSync(path.dirname(target), { recursive: true });

  const reader = new Database(source, { readonly: true });
  try {
    reader.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    reader.close();
  }
}

function rehearsal(source) {
  const name = path.basename(source);
  const backupFile = path.join(backupRoot, name);
  backup(source, backupFile);

  const work = path.join(tmpdir(), `pakp-import-extract-rehearsal-${process.pid}-${name}`);
  copyFileSync(backupFile, work);

  const sqlite = new Database(work);
  const db = drizzle(sqlite);
  const failures = [];

  const before = {
    items: count(sqlite, "select count(*) as n from import_items"),
    jobs: count(sqlite, "select count(*) as n from import_jobs"),
    doneItems: count(sqlite, "select count(*) as n from import_items where stage = 'done'"),
    doneJobs: count(sqlite, "select count(*) as n from import_jobs where status = 'done'"),
    migrations: count(sqlite, "select count(*) as n from __drizzle_migrations"),
  };

  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = OFF");
  let migrated = false;

  try {
    migrate(db, { migrationsFolder });
    migrated = true;
    // 幂等：再跑一次不应改变任何数据。
    migrate(db, { migrationsFolder });
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }

  const after = {
    items: count(sqlite, "select count(*) as n from import_items"),
    jobs: count(sqlite, "select count(*) as n from import_jobs"),
    pendingExtractItems: count(
      sqlite,
      "select count(*) as n from import_items where stage = 'pending_extract'",
    ),
    partialJobs: count(sqlite, "select count(*) as n from import_jobs where status = 'partial'"),
    doneJobs: count(sqlite, "select count(*) as n from import_jobs where status = 'done'"),
    failedItems: count(sqlite, "select count(*) as n from import_items where stage = 'failed'"),
    sumPendingExtract: count(sqlite, "select coalesce(sum(pending_extract), 0) as n from import_jobs"),
    extractCalls: count(sqlite, "select coalesce(sum(extract_calls), 0) as n from import_jobs"),
    extractBase: count(
      sqlite,
      "select coalesce(sum(extract_budget_base), 0) as n from import_jobs",
    ),
    perJob: safeAll(
      sqlite,
      `select id, status, total, done, failed, skipped, pending_extract, model_calls
       from import_jobs order by created_at`,
    ),
    migrations: count(sqlite, "select count(*) as n from __drizzle_migrations"),
    foreignKeyCheck: sqlite.pragma("foreign_key_check").length,
    stageIndexes: safeAll(
      sqlite,
      `select name from sqlite_master where type = 'index' and tbl_name = 'import_items'
       and name not like 'sqlite_%' order by name`,
    ),
    jobIndexes: safeAll(
      sqlite,
      `select name from sqlite_master where type = 'index' and tbl_name = 'import_jobs'
       and name not like 'sqlite_%' order by name`,
    ),
    stageCheck: "n/a",
  };

  const check = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failures.push({ label, actual, expected });
  };

  // ---- ADR-040 验收查询 ---------------------------------------------------
  check("条目总数不变", after.items, before.items);
  check("作业总数不变", after.jobs, before.jobs);
  check("未提炼条目数", after.pendingExtractItems, 587);
  check("部分完成作业数", after.partialJobs, 8);
  check("作业未提炼合计等于条目数", after.sumPendingExtract, after.pendingExtractItems);
  // 0016：计数一律按条目重算，四个数之和必须等于 total（否则界面会出现
  // 「完成 + 未提炼 > 总数」这种自相矛盾的读数）。
  check(
    "作业四个计数之和等于总数",
    count(
      sqlite,
      `select count(*) as n from import_jobs
        where done + failed + skipped + pending_extract <> total`,
    ),
    0,
  );
  check(
    "作业完成计数等于实际 done 条目",
    count(sqlite, "select coalesce(sum(done), 0) as n from import_jobs"),
    count(sqlite, "select count(*) as n from import_items where stage = 'done'"),
  );
  check("提炼计数一律回填 0", after.extractCalls, 0);
  check("批次基线一律回填 0", after.extractBase, 0);
  check("上传失败条目保持 failed", after.failedItems, 1);
  // 迁移条数：跑到 journal 的全部条目（源库可能已停在某一版，不假设固定差几）。
  check(
    "迁移条数等于 journal",
    after.migrations,
    JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")).entries
      .length,
  );
  check("外键自检为空", after.foreignKeyCheck, 0);
  check("条目索引齐全", after.stageIndexes.map((row) => row.name), [
    "import_items_claim_idx",
    "import_items_hash_idx",
    "import_items_job_hash_uq",
    "import_items_job_idx",
    "import_items_stage_idx",
  ]);
  check("作业索引齐全", after.jobIndexes.map((row) => row.name), [
    "import_jobs_owner_idx",
    "import_jobs_status_idx",
  ]);
  check(
    "回填后没有 done 与 pending_extract 混用的作业",
    count(
      sqlite,
      `select count(*) as n from import_jobs where status = 'done' and pending_extract > 0`,
    ),
    0,
  );

  sqlite.close();
  rmSync(work, { force: true });
  for (const suffix of ["-wal", "-shm"]) rmSync(work + suffix, { force: true });

  const report = {
    source: path.resolve(source),
    backup: backupFile,
    backupSizeKb: Math.round(statSync(backupFile).size / 1024),
    migrated,
    before,
    after,
    failures,
    ok: failures.length === 0,
  };

  writeFileSync(
    path.join(backupRoot, `${name}.report.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  return report;
}

let failed = false;

for (const source of sources) {
  if (!existsSync(source)) {
    console.error(`跳过（不存在）：${source}`);
    continue;
  }

  const report = rehearsal(source);
  if (!report.ok) failed = true;

  console.log(JSON.stringify(report, null, 2));
}

process.exit(failed ? 2 : 0);
