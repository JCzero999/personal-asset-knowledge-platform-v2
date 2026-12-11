import {
  copyFileSync,
  existsSync,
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
 * 0044 迁移演练：在只应用到 0043 的旧库上写入需求主题与关联数据，
 * 再用完整迁移升级，验证：
 *   - demand_topics 旧行原样保留，channel 约束加入 aihot；
 *   - ai_news_items / ai_news_runs 建表并可写，url 唯一；
 *   - 重复打开不会二次执行。
 *
 * 另有一条可选演练：若本机存在真实库 data/app.db，只复制到临时目录后
 * 升级，核对需求主题行数不变。真实库本身不被打开写入。
 */

const root = process.cwd();
const fullFolder = path.join(root, "drizzle");
const workDir = mkdtempSync(path.join(tmpdir(), "pakp-ai-news-migration-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function legacyMigrations(dir: string): string {
  mkdirSync(path.join(dir, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  // 0044 之前：0000–0043，共 44 条。
  const legacy = { ...journal, entries: journal.entries.slice(0, 44) };
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(legacy));
  for (const entry of legacy.entries) {
    copyFileSync(path.join(fullFolder, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-02T08:00:00.000Z";
const HASH = "a".repeat(64);

describe("0044 AI 热点迁移", () => {
  it("保留需求主题旧行，放行 aihot，并建好两张新表", () => {
    const file = path.join(workDir, "legacy.db");
    const legacyFolder = legacyMigrations(path.join(workDir, "legacy-migrations"));

    const legacy = openDatabase({ file, migrationsFolder: legacyFolder });
    legacy.sqlite
      .prepare(
        `insert into demand_topics
           (id, topic_text, channel, source_url, source_topic_id, status,
            collected_at, created_at, updated_at)
         values ('topic-old', '旧的抖音选题', 'douyin', 'https://example.com/old',
                 'douyin:old', 'approved', ?, ?, ?)`,
      )
      .run(T1, T1, T2);
    legacy.close();

    const upgraded = openDatabase({ file });

    expect(
      upgraded.sqlite
        .prepare("select topic_text, channel, status from demand_topics where id = 'topic-old'")
        .get(),
    ).toEqual({
      topic_text: "旧的抖音选题",
      channel: "douyin",
      status: "approved",
    });

    upgraded.sqlite
      .prepare(
        `insert into demand_topics
           (id, topic_text, channel, source_url, source_topic_id, status,
            collected_at, created_at, updated_at)
         values ('topic-aihot', '热点需求', 'aihot', 'https://example.com/hot',
                 'ai-news:item1', 'pending', ?, ?, ?)`,
      )
      .run(T1, T1, T2);
    expect(
      upgraded.sqlite
        .prepare("select channel, status from demand_topics where id = 'topic-aihot'")
        .get(),
    ).toEqual({ channel: "aihot", status: "pending" });

    expect(() =>
      upgraded.sqlite
        .prepare(
          `insert into demand_topics
             (id, topic_text, channel, collected_at, created_at, updated_at)
           values ('topic-bad', '未知渠道', 'unknown', ?, ?, ?)`,
        )
        .run(T1, T1, T2),
    ).toThrow();

    expect(() =>
      upgraded.sqlite
        .prepare(
          `insert into demand_topics
             (id, topic_text, channel, source_topic_id, collected_at, created_at, updated_at)
           values ('topic-dup', '重复来源', 'aihot', 'ai-news:item1', ?, ?, ?)`,
        )
        .run(T1, T1, T2),
    ).toThrow();

    const tables = upgraded.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .all() as Array<{ name: string }>;
    expect(tables.map((row) => row.name)).toEqual(
      expect.arrayContaining(["ai_news_items", "ai_news_runs"]),
    );

    upgraded.sqlite
      .prepare(
        `insert into ai_news_items
           (id, external_id, url, aihot_url, title, title_hash, summary, source_name,
            category, category_inferred, score, hot_rank, hot_signal_count,
            hot_source_count, is_selected, is_hot, published_at, discovered_at,
            first_seen_at, last_seen_at, fetched_at, promoted_topic_id, raw_json,
            created_at, updated_at)
         values ('item1', 'ext1', 'https://example.com/article', 'https://aihot.news/items/ext1',
                 '一条热点', ?, '摘要', '示例来源', 'ai-models', 0, 88, 2, 23, 3, 1, 1,
                 ?, ?, ?, ?, ?, 'topic-aihot', '{}', ?, ?)`,
      )
      .run(HASH, T1, T1, T1, T2, T2, T1, T2);
    expect(
      upgraded.sqlite
        .prepare("select title, promoted_topic_id from ai_news_items where id = 'item1'")
        .get(),
    ).toEqual({ title: "一条热点", promoted_topic_id: "topic-aihot" });

    expect(() =>
      upgraded.sqlite
        .prepare(
          `insert into ai_news_items
             (id, url, aihot_url, title, title_hash, first_seen_at, last_seen_at,
              fetched_at, created_at, updated_at)
           values ('item2', 'https://example.com/article', 'https://aihot.news/items/ext2',
                   '重复链接', ?, ?, ?, ?, ?, ?)`,
        )
        .run(HASH, T1, T1, T1, T1, T1),
    ).toThrow();

    upgraded.sqlite
      .prepare(
        `insert into ai_news_runs
           (id, trigger, status, items_fetched, hot_fetched, inserted, updated,
            category_counts, reason, http_status_items, http_status_hot,
            started_at, finished_at, duration_ms)
         values ('run1', 'manual', 'ok', 2, 2, 3, 1, '{"ai-models":2}', null, 200, 200, ?, ?, 123)`,
      )
      .run(T1, T2);
    expect(
      upgraded.sqlite.prepare("select count(*) as n from ai_news_runs").get(),
    ).toEqual({ n: 1 });

    upgraded.close();

    const reopened = openDatabase({ file });
    try {
      expect(
        reopened.sqlite
          .prepare("select count(*) as n from __drizzle_migrations")
          .get(),
      ).toEqual({ n: 54 });
      expect(
        reopened.sqlite
          .prepare("select count(*) as n from demand_topics")
          .get(),
      ).toEqual({ n: 2 });
      expect(
        reopened.sqlite
          .prepare("select count(*) as n from ai_news_items")
          .get(),
      ).toEqual({ n: 1 });
    } finally {
      reopened.close();
    }
  });

  it.skipIf(!existsSync(path.join(root, "data", "app.db")))(
    "在真实库只读副本上演练：需求主题行数不变",
    () => {
      const copy = path.join(workDir, "real-copy.db");
      copyFileSync(path.join(root, "data", "app.db"), copy);
      const legacyFolder = legacyMigrations(path.join(workDir, "real-legacy-migrations"));

      const before = openDatabase({ file: copy, migrationsFolder: legacyFolder });
      const beforeTopics = before.sqlite
        .prepare("select count(*) as n from demand_topics")
        .get() as { n: number };
      before.close();

      const after = openDatabase({ file: copy });
      try {
        expect(
          after.sqlite.prepare("select count(*) as n from demand_topics").get(),
        ).toEqual({ n: beforeTopics.n });
        expect(
          after.sqlite
            .prepare("select count(*) as n from __drizzle_migrations")
            .get(),
        ).toEqual({ n: 54 });
      } finally {
        after.close();
      }
    },
  );
});
