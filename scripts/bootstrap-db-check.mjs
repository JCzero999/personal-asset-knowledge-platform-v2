#!/usr/bin/env node
/**
 * bootstrap 的数据库自检（只读）。
 *
 * 应用第一次访问时会自动建库并执行 drizzle 迁移；本脚本不迁移、不写库，
 * 只确认迁移条数与关键表是否已经就绪，供 `scripts/bootstrap.ps1` 汇总。
 *
 * 用法：
 *   node scripts/bootstrap-db-check.mjs
 *   node scripts/bootstrap-db-check.mjs --expect-ready   # 缺库 / 缺迁移时退出码 2
 *   node scripts/bootstrap-db-check.mjs --json
 *
 * 退出码：0 = 就绪；1 = 库存在但迁移或表结构不完整；2 = 库文件不存在（仅
 * `--expect-ready` 时）。
 *
 * 路径优先级与 Next 运行时一致：进程环境变量 DATABASE_PATH 优先，其次
 * `.env.local`，最后 `data/app.db`。相对路径按仓库根目录解析。
 */

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECT_READY = process.argv.includes("--expect-ready");
const JSON_OUTPUT = process.argv.includes("--json");

const REQUIRED_TABLES = [
  "audit_events",
  "categories",
  "content_refs",
  "generated_packs",
  "ingest_items",
  "lifecycle_jobs",
  "object_tags",
  "objects",
  "settings",
  "sync_jobs",
  "tags",
  "user_roles",
  "users",
];

function readEnvFile(file) {
  const map = new Map();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    map.set(match[1], value);
  }
  return map;
}

function resolveDbFile() {
  const fromProcess = process.env.DATABASE_PATH?.trim();
  if (fromProcess) {
    return path.isAbsolute(fromProcess)
      ? fromProcess
      : path.resolve(ROOT, fromProcess);
  }
  const fromFile = readEnvFile(path.join(ROOT, ".env.local")).get("DATABASE_PATH")?.trim();
  if (fromFile) {
    return path.isAbsolute(fromFile) ? fromFile : path.resolve(ROOT, fromFile);
  }
  return path.join(ROOT, "data", "app.db");
}

const DB_FILE = resolveDbFile();
const JOURNAL_FILE = path.join(ROOT, "drizzle", "meta", "_journal.json");

function readJournalEntries() {
  try {
    const journal = JSON.parse(readFileSync(JOURNAL_FILE, "utf8"));
    return Array.isArray(journal.entries) ? journal.entries : [];
  } catch {
    return [];
  }
}

function emit(result) {
  if (JSON_OUTPUT) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  for (const line of result.lines) console.log(line);
}

function done(result, code) {
  emit(result);
  process.exit(code);
}

const journalEntries = readJournalEntries();
const latestTag = journalEntries.at(-1)?.tag ?? "未知";

if (!existsSync(DB_FILE)) {
  done(
    {
      ok: false,
      state: "missing",
      file: DB_FILE,
      migrationsApplied: 0,
      migrationsExpected: journalEntries.length,
      latestTag,
      missingTables: REQUIRED_TABLES,
      lines: [
        `[db] 文件：${DB_FILE}`,
        `[db] 状态：尚未建库（应用第一次访问时会自动创建并迁移）`,
        `[db] 迁移：0 / ${journalEntries.length} 条，最新 ${latestTag}`,
        `[db] RESULT=MISSING`,
      ],
    },
    EXPECT_READY ? 2 : 0,
  );
}

let Database;
try {
  Database = createRequire(import.meta.url)("better-sqlite3");
} catch {
  done(
    {
      ok: false,
      state: "no-driver",
      file: DB_FILE,
      migrationsApplied: 0,
      migrationsExpected: journalEntries.length,
      latestTag,
      missingTables: REQUIRED_TABLES,
      lines: [
        `[db] 文件：${DB_FILE}`,
        "[db] 无法加载 better-sqlite3；先运行 npm ci / npm install",
        "[db] RESULT=NO_DRIVER",
      ],
    },
    1,
  );
}

let db;
try {
  db = new Database(DB_FILE, { readonly: true, fileMustExist: true });
} catch (error) {
  done(
    {
      ok: false,
      state: "unreadable",
      file: DB_FILE,
      migrationsApplied: 0,
      migrationsExpected: journalEntries.length,
      latestTag,
      missingTables: REQUIRED_TABLES,
      lines: [
        `[db] 文件：${DB_FILE}`,
        `[db] 打不开：${error instanceof Error ? error.message : String(error)}`,
        "[db] RESULT=UNREADABLE",
      ],
    },
    1,
  );
}

try {
  const applied = Number(
    db.prepare("select count(*) as count from __drizzle_migrations").get()?.count ?? 0,
  );
  const tableRows = db
    .prepare("select name from sqlite_master where type = 'table'")
    .all();
  const tables = new Set(tableRows.map((row) => String(row.name)));
  const missingTables = REQUIRED_TABLES.filter((name) => !tables.has(name));
  let integrity = "unknown";
  try {
    integrity = String(db.pragma("quick_check", { simple: true }));
  } catch {
    integrity = "unavailable";
  }

  const migrationOk = applied === journalEntries.length;
  const ok = migrationOk && missingTables.length === 0 && integrity === "ok";
  const lines = [
    `[db] 文件：${DB_FILE}`,
    `[db] 迁移：${applied} / ${journalEntries.length} 条，最新 ${latestTag}`,
    `[db] 关键表：${REQUIRED_TABLES.length - missingTables.length} / ${REQUIRED_TABLES.length}`,
    `[db] quick_check：${integrity}`,
  ];
  if (!migrationOk) {
    lines.push(
      applied < journalEntries.length
        ? "[db] 迁移落后：重启应用或运营循环会自动迁移，迁移前会备份整库"
        : "[db] 数据库比代码新：不要回滚迁移，更新代码",
    );
  }
  if (missingTables.length > 0) {
    lines.push(`[db] 缺少表：${missingTables.join("、")}`);
  }
  lines.push(`[db] RESULT=${ok ? "OK" : "INCOMPLETE"}`);

  done(
    {
      ok,
      state: ok ? "ready" : "incomplete",
      file: DB_FILE,
      migrationsApplied: applied,
      migrationsExpected: journalEntries.length,
      latestTag,
      missingTables,
      integrity,
      lines,
    },
    ok ? 0 : 1,
  );
} finally {
  try {
    db.close();
  } catch {
    // 只读自检，关闭失败不影响结论。
  }
}
