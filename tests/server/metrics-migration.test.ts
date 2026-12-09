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
 * 0032 迁移演练：在只应用到 0031 的旧库上造出已发布作品和一条人工数据，
 * 再用完整迁移升级，验证：
 *   - 旧指标保留，新增 collects = 0、source = manual；
 *   - media_settings.metrics_auto_enabled 默认 1；
 *   - media_metric_collect_runs 表存在且可写；
 *   - 重复打开不会二次执行。
 */

const root = process.cwd();
const fullFolder = path.join(root, "drizzle");
const workDir = mkdtempSync(path.join(tmpdir(), "pakp-metrics-migration-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function legacyMigrations(dir: string): string {
  mkdirSync(path.join(dir, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  // 0032 之前：0000–0031，共 32 条。
  const legacy = { ...journal, entries: journal.entries.slice(0, 32) };
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(legacy));
  for (const entry of legacy.entries) {
    copyFileSync(path.join(fullFolder, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-02T08:00:00.000Z";

describe("0032 作品数据自动采集迁移", () => {
  it("保留旧指标，补 collects / source、设置开关与新表", () => {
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
        `insert into media_metrics
           (id, copy_id, collected_at, views, likes, comments, shares, followers_delta, note, created_at)
         values ('metric1', 'copy1', '2026-12-01', 100, 10, 2, 1, 0, '旧备注', ?)`,
      )
      .run(T1);
    legacy.sqlite
      .prepare(
        `insert into media_settings
           (owner_sub, publish_mode, daily_limit, comments_enabled, demand_daily_assembly,
            lead_auto_demand, auto_schedule_enabled, auto_schedule_time, updated_at)
         values ('owner-migrate', 'manual', 3, 1, 0, 0, 1, '20:00', ?)`,
      )
      .run(T1);
    legacy.close();

    const upgraded = openDatabase({ file });

    const metric = upgraded.sqlite
      .prepare("select views, likes, comments, collects, shares, note, source from media_metrics where id = 'metric1'")
      .get();
    expect(metric).toEqual({
      views: 100,
      likes: 10,
      comments: 2,
      collects: 0,
      shares: 1,
      note: "旧备注",
      source: "manual",
    });

    expect(
      upgraded.sqlite
        .prepare("select metrics_auto_enabled from media_settings where owner_sub = 'owner-migrate'")
        .get(),
    ).toEqual({ metrics_auto_enabled: 1 });

    const tables = upgraded.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .all() as Array<{ name: string }>;
    expect(tables.map((row) => row.name)).toContain("media_metric_collect_runs");

    // 新表可写入自动采集尝试；未知状态被 CHECK 拒绝。
    upgraded.sqlite
      .prepare(
        `insert into media_metric_collect_runs
           (id, owner_sub, copy_id, platform, status, views, likes, comments, collects,
            shares, reason, started_at, finished_at)
         values ('run1', 'owner-migrate', 'copy1', 'xiaohongshu', 'ok',
                 null, 10, 2, 3, null, null, ?, ?)`,
      )
      .run(T1, T2);
    expect(
      upgraded.sqlite
        .prepare("select count(*) as n from media_metric_collect_runs")
        .get(),
    ).toEqual({ n: 1 });
    expect(() =>
      upgraded.sqlite
        .prepare(
          `insert into media_metric_collect_runs
             (id, owner_sub, copy_id, platform, status, started_at, finished_at)
           values ('run2', 'owner-migrate', 'copy1', 'xiaohongshu', 'unknown', ?, ?)`,
        )
        .run(T1, T2),
    ).toThrow();

    upgraded.close();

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
      ).toEqual({ n: 1 });
    } finally {
      reopened.close();
    }
  });
});
