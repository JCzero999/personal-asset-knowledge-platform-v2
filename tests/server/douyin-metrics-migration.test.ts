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
 * 0038 迁移演练：在只应用到 0037 的旧库上写一条小红书采集记录，
 * 再用完整迁移升级，验证：
 *   - 旧记录原样保留（计数、原因、时间都不丢）；
 *   - platform 的 CHECK 扩成 ('xiaohongshu', 'douyin')，抖音可写入；
 *   - 未知平台仍被拒绝；
 *   - 重复打开不会二次执行迁移。
 */

const root = process.cwd();
const fullFolder = path.join(root, "drizzle");
const workDir = mkdtempSync(path.join(tmpdir(), "pakp-douyin-metrics-migration-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function legacyMigrations(dir: string): string {
  mkdirSync(path.join(dir, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  // 0038 之前：0000–0037，共 38 条。
  const legacy = { ...journal, entries: journal.entries.slice(0, 38) };
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(legacy));
  for (const entry of legacy.entries) {
    copyFileSync(path.join(fullFolder, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-02T08:00:00.000Z";

describe("0038 抖音作品数据采集迁移", () => {
  it("保留旧采集记录，平台约束扩到抖音，未知平台仍拒绝", () => {
    const file = path.join(workDir, "legacy.db");
    const legacyFolder = legacyMigrations(path.join(workDir, "legacy-migrations"));

    const legacy = openDatabase({ file, migrationsFolder: legacyFolder });
    legacy.sqlite
      .prepare(
        `insert into media_episodes
           (id, owner_sub, source_kind, title, topic_text, body_markdown, status, created_at, updated_at)
         values ('ep1', 'owner-migrate', 'free', '旧期', '旧主题', '# 旧正文', 'published', ?, ?)`,
      )
      .run(T1, T2);
    legacy.sqlite
      .prepare(
        `insert into media_copies
           (id, episode_id, platform, title, body, status, external_url, published_at, created_at, updated_at)
         values ('copy1', 'ep1', 'xiaohongshu', '旧作品', '旧正文', 'published',
                 'https://www.xiaohongshu.com/explore/old', ?, ?, ?)`,
      )
      .run(T1, T1, T2);
    legacy.sqlite
      .prepare(
        `insert into media_copies
           (id, episode_id, platform, title, body, status, published_at, created_at, updated_at)
         values ('copy2', 'ep1', 'douyin', '旧抖音作品', '旧正文', 'published', ?, ?, ?)`,
      )
      .run(T1, T1, T2);
    legacy.sqlite
      .prepare(
        `insert into media_metric_collect_runs
           (id, owner_sub, copy_id, platform, status, views, likes, comments, collects,
            shares, reason, started_at, finished_at)
         values ('run1', 'owner-migrate', 'copy1', 'xiaohongshu', 'ok',
                 100, 10, 2, 3, 1, '旧原因', ?, ?)`,
      )
      .run(T1, T2);
    legacy.close();

    const upgraded = openDatabase({ file });
    try {
      expect(
        upgraded.sqlite
          .prepare(
            "select platform, status, views, likes, comments, collects, shares, reason from media_metric_collect_runs where id = 'run1'",
          )
          .get(),
      ).toEqual({
        platform: "xiaohongshu",
        status: "ok",
        views: 100,
        likes: 10,
        comments: 2,
        collects: 3,
        shares: 1,
        reason: "旧原因",
      });

      // 新平台可写入。
      upgraded.sqlite
        .prepare(
          `insert into media_metric_collect_runs
             (id, owner_sub, copy_id, platform, status, views, likes, comments, collects,
              shares, reason, started_at, finished_at)
           values ('run2', 'owner-migrate', 'copy2', 'douyin', 'ok',
                   7, 0, 0, 0, 0, '抖音创作中心', ?, ?)`,
        )
        .run(T1, T2);
      expect(
        upgraded.sqlite
          .prepare("select count(*) as n from media_metric_collect_runs")
          .get(),
      ).toEqual({ n: 2 });

      // 未知平台仍被拒绝。
      expect(() =>
        upgraded.sqlite
          .prepare(
            `insert into media_metric_collect_runs
               (id, owner_sub, copy_id, platform, status, started_at, finished_at)
             values ('run3', 'owner-migrate', 'copy1', 'wechat_mp', 'ok', ?, ?)`,
          )
          .run(T1, T2),
      ).toThrow();

      expect(
        upgraded.sqlite
          .prepare("select count(*) as n from __drizzle_migrations")
          .get(),
      ).toEqual({ n: 51 });
    } finally {
      upgraded.close();
    }

    const reopened = openDatabase({ file });
    try {
      expect(
        reopened.sqlite
          .prepare("select count(*) as n from __drizzle_migrations")
          .get(),
      ).toEqual({ n: 51 });
      expect(
        reopened.sqlite
          .prepare("select count(*) as n from media_metric_collect_runs")
          .get(),
      ).toEqual({ n: 2 });
    } finally {
      reopened.close();
    }
  });
});
