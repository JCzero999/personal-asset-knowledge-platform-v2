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
 * 0049 迁移演练：在只应用到 0048 的旧库上写需求主题，再升级。
 * 验证需求主题旧行保留、content_items / content_fetch_runs 建好、
 * 唯一链接与 CHECK 约束生效、迁移计数从 49 到 50。
 */

const root = process.cwd();
const fullFolder = path.join(root, "drizzle");
const workDir = mkdtempSync(path.join(tmpdir(), "pakp-capture-migration-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** 复制 0000–0048（49 条）与截断后的 journal。 */
function legacyMigrations(dir: string): string {
  mkdirSync(path.join(dir, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  const legacy = { ...journal, entries: journal.entries.slice(0, 49) };
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(legacy));
  for (const entry of legacy.entries) {
    copyFileSync(path.join(fullFolder, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-02T08:00:00.000Z";

function insertContentItem(
  sqlite: ReturnType<typeof openDatabase>["sqlite"],
  overrides: Partial<Record<string, string>> = {},
): void {
  const values = {
    id: "content-1",
    owner_sub: "owner-1",
    platform: "bilibili",
    url: "https://www.bilibili.com/video/BV1aaaaaaaaa",
    url_key: "https://www.bilibili.com/video/BV1aaaaaaaaa",
    title: "简历视频",
    title_hash: "a".repeat(64),
    source_type: "url",
    ...overrides,
  };
  sqlite
    .prepare(
      `insert into content_items
         (id, owner_sub, platform, url, url_key, title, title_hash, source_type, fetched_at, created_at, updated_at)
       values (@id, @owner_sub, @platform, @url, @url_key, @title, @title_hash, @source_type, @fetched_at, @created_at, @updated_at)`,
    )
    .run({ ...values, fetched_at: T1, created_at: T1, updated_at: T1 });
}

describe("0049 内容抓取迁移", () => {
  it("保留需求主题旧行，建新表并收紧约束", () => {
    const file = path.join(workDir, "legacy.db");
    const legacyFolder = legacyMigrations(path.join(workDir, "legacy-migrations"));

    const legacy = openDatabase({ file, migrationsFolder: legacyFolder });
    legacy.sqlite
      .prepare(
        `insert into demand_topics
           (id, topic_text, channel, source_url, source_topic_id, status, collected_at, created_at, updated_at)
         values ('topic-old', '旧的需求', 'manual', 'https://example.com/old', null, 'approved', ?, ?, ?)`,
      )
      .run(T1, T1, T2);
    expect(() => legacy.sqlite.prepare("select 1 from content_items limit 1").get()).toThrow();
    legacy.close();

    const upgraded = openDatabase({ file });
    expect(
      upgraded.sqlite
        .prepare("select topic_text, status from demand_topics where id = 'topic-old'")
        .get(),
    ).toEqual({ topic_text: "旧的需求", status: "approved" });

    const count = upgraded.sqlite
      .prepare("select count(*) as n from __drizzle_migrations")
      .get() as { n: number };
    expect(count.n).toBe(52);

    insertContentItem(upgraded.sqlite);
    expect(
      upgraded.sqlite
        .prepare("select platform, status, source_type from content_items where id = 'content-1'")
        .get(),
    ).toEqual({ platform: "bilibili", status: "candidate", source_type: "url" });

    expect(() =>
      insertContentItem(upgraded.sqlite, { id: "content-dup" }),
    ).toThrow();

    expect(() =>
      insertContentItem(upgraded.sqlite, {
        id: "content-bad-platform",
        platform: "weibo",
        url_key: "https://weibo.com/1",
      }),
    ).toThrow();

    expect(() =>
      insertContentItem(upgraded.sqlite, {
        id: "content-bad-source",
        source_type: "crawler",
        url_key: "https://example.com/2",
      }),
    ).toThrow();

    upgraded.sqlite
      .prepare(
        `insert into content_fetch_runs
           (id, owner_sub, platform, mode, source_type, status, fetched, inserted, duplicates, failed, started_at, finished_at)
         values ('run-1', 'owner-1', 'wechat_mp', 'keyword', 'radar', 'skipped', 0, 0, 0, 0, ?, ?)`,
      )
      .run(T1, T1);
    expect(
      upgraded.sqlite
        .prepare("select status, reason from content_fetch_runs where id = 'run-1'")
        .get(),
    ).toEqual({ status: "skipped", reason: null });

    expect(() =>
      upgraded.sqlite
        .prepare(
          `insert into content_fetch_runs
             (id, owner_sub, platform, mode, source_type, status, started_at, finished_at)
           values ('run-bad', 'owner-1', 'bilibili', 'keyword', 'url', 'done', ?, ?)`,
        )
        .run(T1, T1),
    ).toThrow();

    upgraded.close();
  });

  it("重复打开不会二次执行迁移", () => {
    const file = path.join(workDir, "legacy.db");
    const again = openDatabase({ file });
    const count = again.sqlite
      .prepare("select count(*) as n from __drizzle_migrations")
      .get() as { n: number };
    expect(count.n).toBe(52);
    again.close();
  });
});

describe("0049 迁移文件存在", () => {
  it("journal 里有 0049_content_capture，且迁移顺序不倒退", () => {
    expect(existsSync(path.join(fullFolder, "0049_content_capture.sql"))).toBe(true);
    const journal = JSON.parse(
      readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ tag: string }> };
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags).toContain("0049_content_capture");
    expect(tags.indexOf("0049_content_capture")).toBeLessThan(
      tags.indexOf("0050_login_status"),
    );
    expect(tags).toContain("0051_cost_usage_single_source");
    expect(journal.entries).toHaveLength(52);
  });
});
