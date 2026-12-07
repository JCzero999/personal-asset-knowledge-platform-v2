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

import { createRadarDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { openDatabase } from "../../src/server/db/client";

/**
 * 0031 迁移演练：在只应用到 0030 的旧库上造出需求主题，再用完整迁移升级，
 * 验证：
 *   - 重建 demand_topics 后原有行、id、状态与时间都不丢；
 *   - 新渠道 xiaohongshu 可以写入，未知渠道仍被 CHECK 拒绝；
 *   - radar_settings / radar_candidates / radar_collect_runs 三张表存在；
 *   - 重复打开不会二次执行。
 */

const root = process.cwd();
const fullFolder = path.join(root, "drizzle");
const workDir = mkdtempSync(path.join(tmpdir(), "pakp-radar-migration-"));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function legacyMigrations(dir: string): string {
  mkdirSync(path.join(dir, "meta"), { recursive: true });
  const journal = JSON.parse(
    readFileSync(path.join(fullFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  // 0031 之前：0000–0030，共 31 条。
  const legacy = { ...journal, entries: journal.entries.slice(0, 31) };
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify(legacy));
  for (const entry of legacy.entries) {
    copyFileSync(path.join(fullFolder, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`));
  }
  return dir;
}

const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-02T08:00:00.000Z";

describe("0031 选题雷达迁移", () => {
  it("重建 demand_topics 不丢行，新渠道可写入，雷达三表存在", () => {
    const file = path.join(workDir, "legacy.db");
    const legacyFolder = legacyMigrations(path.join(workDir, "legacy-migrations"));

    const legacy = openDatabase({ file, migrationsFolder: legacyFolder });
    legacy.sqlite
      .prepare(
        `insert into demand_topics
           (id, topic_text, channel, source_url, source_topic_id, status,
            collected_at, reviewed_at, reviewed_by, review_note, created_at, updated_at)
         values ('legacy_lead', '旧线索题目', 'lead', null, 'lead:L1', 'approved',
                 ?, ?, 'u1', '旧备注', ?, ?)`,
      )
      .run(T1, T2, T1, T2);
    legacy.sqlite
      .prepare(
        `insert into demand_topics
           (id, topic_text, channel, status, collected_at, created_at, updated_at)
         values ('legacy_manual', '旧手写题目', 'manual', 'pending', ?, ?, ?)`,
      )
      .run(T1, T1, T1);
    legacy.close();

    const upgraded = openDatabase({ file });

    const rows = upgraded.sqlite
      .prepare("select id, topic_text, channel, status, reviewed_by, review_note from demand_topics order by id")
      .all() as Array<{
      id: string;
      topic_text: string;
      channel: string;
      status: string;
      reviewed_by: string | null;
      review_note: string | null;
    }>;
    expect(rows).toEqual([
      {
        id: "legacy_lead",
        topic_text: "旧线索题目",
        channel: "lead",
        status: "approved",
        reviewed_by: "u1",
        review_note: "旧备注",
      },
      {
        id: "legacy_manual",
        topic_text: "旧手写题目",
        channel: "manual",
        status: "pending",
        reviewed_by: null,
        review_note: null,
      },
    ]);

    // 三张新表都建出来了。
    const tables = upgraded.sqlite
      .prepare("select name from sqlite_master where type = 'table'")
      .all() as Array<{ name: string }>;
    for (const name of ["radar_settings", "radar_candidates", "radar_collect_runs"]) {
      expect(tables.map((row) => row.name)).toContain(name);
    }

    // 0033 给 radar_settings 加了 keywords，已有 / 新行拿到默认五个领域词。
    const columns = upgraded.sqlite
      .prepare("pragma table_info(radar_settings)")
      .all() as Array<{ name: string }>;
    expect(columns.map((row) => row.name)).toContain("keywords");
    upgraded.sqlite
      .prepare(
        "insert into radar_settings (owner_sub, updated_at) values ('owner-keywords', ?)",
      )
      .run(T2);
    const keywordRow = upgraded.sqlite
      .prepare("select keywords from radar_settings where owner_sub = 'owner-keywords'")
      .get() as { keywords: string };
    expect(JSON.parse(keywordRow.keywords)).toEqual([
      "简历",
      "求职",
      "转行",
      "面试",
      "应届",
    ]);

    // 0034 给运行记录加了 filtered（被 URL 规则过滤的条数）。
    const runColumns = upgraded.sqlite
      .prepare("pragma table_info(radar_collect_runs)")
      .all() as Array<{ name: string }>;
    expect(runColumns.map((row) => row.name)).toContain("filtered");

    // 新渠道可以写入；未知渠道仍被拒绝。
    const actor = { sub: "owner-migrate", userId: null, permissions: ["settings:write"] };
    const topic = createRadarDemandTopic(
      upgraded.db,
      actor,
      {
        topicText: "迁移后的小红书选题",
        channel: "xiaohongshu",
        sourceUrl: "https://www.xiaohongshu.com/explore/abc123",
        candidateId: "cand-migrate-1",
      },
      T2,
    );
    expect(topic.status).toBe("pending");
    expect(topic.channel).toBe("xiaohongshu");

    expect(() =>
      upgraded.sqlite
        .prepare(
          `insert into demand_topics
             (id, topic_text, channel, status, collected_at, created_at, updated_at)
           values ('bad_channel', '未知渠道', 'nope', 'pending', ?, ?, ?)`,
        )
        .run(T2, T2, T2),
    ).toThrow();

    const count = (
      upgraded.sqlite.prepare("select count(*) as n from demand_topics").get() as { n: number }
    ).n;
    expect(count).toBe(3);
    upgraded.close();

    // 重复打开不会二次执行；数据与文件都在。
    expect(existsSync(file)).toBe(true);
    const again = openDatabase({ file });
    const againCount = (
      again.sqlite.prepare("select count(*) as n from demand_topics").get() as { n: number }
    ).n;
    expect(againCount).toBe(3);
    again.close();
  });
});
