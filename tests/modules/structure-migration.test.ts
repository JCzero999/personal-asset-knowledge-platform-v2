import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { openDatabase } from "../../src/server/db/client";

/**
 * 0036 迁移演练：在只应用到 0035 的旧库上加结构模板三表。
 *
 * 验证：旧行不丢、三表存在、指纹唯一与平台 CHECK 生效、重复打开不二次执行。
 */

const root = process.cwd();
const fullFolder = path.join(root, "drizzle");
const workDir = mkdtempSync(path.join(tmpdir(), "pakp-structure-migration-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function legacyMigrations(dir: string): string {
  mkdirSync(path.join(dir, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  // 0036 之前：0000–0035，共 36 条。
  const legacy = { ...journal, entries: journal.entries.slice(0, 36) };
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(legacy));
  for (const entry of legacy.entries) {
    copyFileSync(path.join(fullFolder, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

describe("0036 结构模板迁移", () => {
  it("旧库升级后三表存在，旧行保留，约束生效", () => {
    const file = path.join(workDir, "legacy.db");
    const legacyFolder = legacyMigrations(path.join(workDir, "legacy-migrations"));

    const legacy = openDatabase({ file, migrationsFolder: legacyFolder });
    legacy.sqlite
      .prepare(
        "insert into settings (key, value_encrypted, updated_at, updated_by) values (?, ?, ?, ?)",
      )
      .run("structure_templates_enabled", "1", "2026-12-09T00:00:00.000Z", "owner");

    const tablesBefore = legacy.sqlite
      .prepare("select name from sqlite_master where type = 'table' and name like 'structure_%'")
      .all();
    expect(tablesBefore).toHaveLength(0);
    legacy.close();

    const upgraded = openDatabase({ file, migrationsFolder: fullFolder });
    const tables = upgraded.sqlite
      .prepare("select name from sqlite_master where type = 'table' and name like 'structure_%'")
      .all() as { name: string }[];
    expect(tables.map((row) => row.name).sort()).toEqual([
      "structure_runs",
      "structure_samples",
      "structure_templates",
    ]);

    const kept = upgraded.sqlite
      .prepare("select value_encrypted from settings where key = ?")
      .get("structure_templates_enabled") as { value_encrypted: string } | undefined;
    expect(kept?.value_encrypted).toBe("1");

    const now = "2026-12-09T00:00:00.000Z";
    const insertSample = upgraded.sqlite.prepare(
      `insert into structure_samples
        (id, owner_sub, platform, title, url, structure, signals, fingerprint, source, batch_id, status, collected_at, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertSample.run(
      "s1",
      "owner",
      "wechat_mp",
      "简历初筛通过法",
      "https://mp.weixin.qq.com/s/abc",
      "{}",
      "{}",
      "fp-1",
      "search",
      "b1",
      "pending",
      now,
      now,
      now,
    );
    expect(() =>
      insertSample.run(
        "s2",
        "owner",
        "wechat_mp",
        "另一个标题",
        "https://mp.weixin.qq.com/s/def",
        "{}",
        "{}",
        "fp-1",
        "search",
        "b1",
        "pending",
        now,
        now,
        now,
      ),
    ).toThrow();

    expect(() =>
      upgraded.sqlite
        .prepare(
          `insert into structure_templates
            (id, owner_sub, platform, name, skeleton, tricks, source_summary, status, origin, sample_batch_id, created_at, updated_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "t1",
          "owner",
          "weibo",
          "不存在的平台",
          "{}",
          "[]",
          "{}",
          "draft",
          "manual",
          null,
          now,
          now,
        ),
    ).toThrow();

    upgraded.close();

    // 重复打开不再执行迁移，数据还在。
    const reopened = openDatabase({ file, migrationsFolder: fullFolder });
    const count = reopened.sqlite
      .prepare("select count(*) as n from structure_samples")
      .get() as { n: number };
    expect(count.n).toBe(1);
    reopened.close();
  });
});
