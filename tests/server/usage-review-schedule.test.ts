import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildValueScores } from "../../src/domain/value";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { SqliteObjectRepository } from "../../src/server/repositories/sqlite-object-repository";
import {
  isDateKey,
  localDateKey,
  normalizeReviewHour,
  parseUsageReviewHour,
  shouldRunDaily,
} from "../../src/server/services/usage-review-schedule";
import {
  claimUsageReviewRun,
  readUsageReviewLastRun,
  releaseUsageReviewClaim,
} from "../../src/server/services/usage-review-state";
import {
  formatUsageReviewLog,
  runUsageReviewTick,
  USAGE_REVIEW_SYSTEM_SUB,
} from "../../src/server/usage-review-worker-runtime";

/**
 * 每日自动复核（v2.1 §2）：调度判定是纯函数，这里直接按本地时间构造日期；
 * 去重与「失败可重试」落在 settings 表，用内存库跑真实 SQL。
 */

const T1 = "2026-08-06T00:00:00.000Z";

/** 本地时间构造，避免用例随机器时区漂移。 */
function localTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

describe("shouldRunDaily", () => {
  const now = localTime(2026, 11, 15, 10, 0);

  it("从未跑过：过了触发时刻就跑", () => {
    expect(shouldRunDaily(null, now, 3)).toBe(true);
    expect(shouldRunDaily(undefined, now, 3)).toBe(true);
  });

  it("今天已经跑过：任何时刻都不再跑", () => {
    expect(shouldRunDaily("2026-11-15", now, 3)).toBe(false);
    expect(shouldRunDaily("2026-11-15", localTime(2026, 11, 15, 23, 50), 3)).toBe(false);
  });

  it("昨天跑过但还没到点：不跑", () => {
    expect(shouldRunDaily("2026-11-14", localTime(2026, 11, 15, 2, 59), 3)).toBe(false);
    // 触发分钟也算在内：03:09 还没到 03:10。
    expect(shouldRunDaily("2026-11-14", localTime(2026, 11, 15, 3, 9), 3)).toBe(false);
  });

  it("昨天跑过且已过点：跑", () => {
    expect(shouldRunDaily("2026-11-14", localTime(2026, 11, 15, 3, 10), 3)).toBe(true);
    expect(shouldRunDaily("2026-11-14", now, 3)).toBe(true);
  });

  it("跨月与跨年：昨天是 31 号也照常补跑", () => {
    expect(shouldRunDaily("2026-10-31", localTime(2026, 11, 1, 9, 0), 3)).toBe(true);
    expect(shouldRunDaily("2026-12-31", localTime(2027, 1, 1, 9, 0), 3)).toBe(true);
    expect(shouldRunDaily("2027-01-01", localTime(2027, 1, 1, 9, 0), 3)).toBe(false);
  });

  it("非法的小时与脏日期：小时回落默认值，脏日期当作从未跑过", () => {
    expect(shouldRunDaily(null, localTime(2026, 11, 15, 9, 0), Number.NaN)).toBe(true);
    expect(shouldRunDaily(null, localTime(2026, 11, 15, 2, 0), 99)).toBe(false);
    expect(shouldRunDaily("not-a-date", now, 3)).toBe(true);
    expect(shouldRunDaily("2026-13-40", now, 3)).toBe(true);
  });

  it("上次记录晚于今天（时钟回拨）：不补跑", () => {
    expect(shouldRunDaily("2026-11-20", now, 3)).toBe(false);
  });

  it("hour=0 时整天任何时刻都算过点", () => {
    expect(shouldRunDaily("2026-11-14", localTime(2026, 11, 15, 0, 10), 0)).toBe(true);
    expect(shouldRunDaily("2026-11-14", localTime(2026, 11, 15, 0, 0), 0)).toBe(false);
  });
});

describe("parseUsageReviewHour / normalizeReviewHour", () => {
  it("缺省或空串走默认 3 点", () => {
    expect(parseUsageReviewHour(undefined)).toBe(3);
    expect(parseUsageReviewHour(null)).toBe(3);
    expect(parseUsageReviewHour("   ")).toBe(3);
    expect(parseUsageReviewHour("3")).toBe(3);
    expect(parseUsageReviewHour(" 21 ")).toBe(21);
    expect(parseUsageReviewHour("0")).toBe(0);
    expect(parseUsageReviewHour("23")).toBe(23);
  });

  it("非数字、小数、越界回落到默认值", () => {
    expect(parseUsageReviewHour("abc")).toBe(3);
    expect(parseUsageReviewHour("3.5")).toBe(3);
    expect(parseUsageReviewHour("-1")).toBe(3);
    expect(parseUsageReviewHour("24")).toBe(3);
    expect(normalizeReviewHour(Number.POSITIVE_INFINITY)).toBe(3);
    expect(normalizeReviewHour(undefined)).toBe(3);
  });
});

describe("localDateKey / isDateKey", () => {
  it("按本地日期补零，不受 UTC 偏移影响", () => {
    expect(localDateKey(localTime(2026, 1, 5, 0, 30))).toBe("2026-01-05");
    expect(localDateKey(localTime(2026, 12, 31, 23, 30))).toBe("2026-12-31");
  });

  it("只认真实存在的日期", () => {
    expect(isDateKey("2026-02-28")).toBe(true);
    expect(isDateKey("2026-02-30")).toBe(false);
    expect(isDateKey("2026-13-01")).toBe(false);
    expect(isDateKey("2026-1-5")).toBe(false);
    expect(isDateKey(null)).toBe(false);
  });
});

describe("自动复核：settings 去重与真实执行", () => {
  let handle: DatabaseHandle;
  let repo: SqliteObjectRepository;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  beforeEach(() => {
    handle.sqlite.exec(`
      DELETE FROM value_assessment_history;
      DELETE FROM asset_usage_events;
      DELETE FROM audit_events;
      DELETE FROM objects;
      DELETE FROM settings;
    `);
    repo = new SqliteObjectRepository(handle.db);
  });

  function internalAsset(title: string) {
    return repo.create({
      type: "asset",
      title,
      library: "internal",
      source: "handwritten",
      ownerSub: "u1",
      valueLevel: "B",
      valueScores: buildValueScores({
        scores: {
          practice: 3,
          reuse: 3,
          transferability: 3,
          uniqueness: 3,
          timeliness: 3,
        },
        assessedAt: T1,
      }),
      valueAssessedAt: T1,
      now: T1,
    });
  }

  it("到点后跑一轮：降级一条并写下本地日期", async () => {
    await internalAsset("闲置资产");

    const result = await runUsageReviewTick(handle.db, {
      now: localTime(2026, 11, 20, 9, 0),
      hour: 3,
    });

    expect(result).not.toBeNull();
    expect(result?.scanned).toBe(1);
    expect(result?.adjusted).toBe(1);
    expect(result?.upgraded).toBe(0);
    expect(result?.downgraded).toBe(1);
    expect(readUsageReviewLastRun(handle.db)).toBe("2026-11-20");
  });

  it("同一天第二次检查不再跑，跨天后又跑", async () => {
    await internalAsset("闲置资产");

    const first = await runUsageReviewTick(handle.db, {
      now: localTime(2026, 11, 20, 9, 0),
      hour: 3,
    });
    const again = await runUsageReviewTick(handle.db, {
      now: localTime(2026, 11, 20, 15, 0),
      hour: 3,
    });
    const tomorrow = await runUsageReviewTick(handle.db, {
      now: localTime(2026, 11, 21, 9, 0),
      hour: 3,
    });

    expect(first?.adjusted).toBe(1);
    expect(again).toBeNull();
    expect(tomorrow).not.toBeNull();
    // 24 小时节流：同一条资产当天刚调过，第二天这一轮不会再动。
    expect(tomorrow?.adjusted).toBe(0);
  });

  it("没到触发时刻与关闭后不跑", async () => {
    await internalAsset("闲置资产");

    const tooEarly = await runUsageReviewTick(handle.db, {
      now: localTime(2026, 11, 20, 2, 0),
      hour: 3,
    });

    expect(tooEarly).toBeNull();
    expect(readUsageReviewLastRun(handle.db)).toBeNull();
  });

  it("写入用旧值判断：同一天不会重复抢占", () => {
    const base = {
      today: "2026-11-20",
      nowIso: "2026-11-20T01:00:00.000Z",
      actorSub: USAGE_REVIEW_SYSTEM_SUB,
    };

    expect(claimUsageReviewRun(handle.db, base)).toBe(true);
    expect(claimUsageReviewRun(handle.db, base)).toBe(false);
    expect(readUsageReviewLastRun(handle.db)).toBe("2026-11-20");
  });

  it("失败后释放标记：回退到旧值或删掉当天记录，下一轮可重试", () => {
    handle.sqlite
      .prepare(
        `insert into settings (key, value_encrypted, updated_at, updated_by)
         values ('usage_review:last_run', '2026-11-19', '2026-11-19T01:00:00.000Z', ?)`,
      )
      .run(USAGE_REVIEW_SYSTEM_SUB);

    const claim = {
      today: "2026-11-20",
      nowIso: "2026-11-20T01:00:00.000Z",
      actorSub: USAGE_REVIEW_SYSTEM_SUB,
    };

    expect(claimUsageReviewRun(handle.db, claim)).toBe(true);
    expect(readUsageReviewLastRun(handle.db)).toBe("2026-11-20");

    expect(releaseUsageReviewClaim(handle.db, { ...claim, previous: "2026-11-19" })).toBe(true);
    expect(readUsageReviewLastRun(handle.db)).toBe("2026-11-19");

    expect(claimUsageReviewRun(handle.db, claim)).toBe(true);
    expect(releaseUsageReviewClaim(handle.db, { ...claim, previous: null })).toBe(true);
    expect(readUsageReviewLastRun(handle.db)).toBeNull();
  });

  it("日志一行写清扫描、升降、锁定与失败条数", () => {
    const line = formatUsageReviewLog({
      scanned: 10,
      adjusted: 3,
      upgraded: 1,
      downgraded: 2,
      skippedLocked: 4,
      failed: [{ id: "a", title: "甲", message: "写库失败" }],
      items: [],
    });

    expect(line).toBe(
      "[usage-review] 自动复核完成：扫描 10，调整 3（升级 1 / 降级 2），锁定跳过 4，失败 1",
    );
  });
});
