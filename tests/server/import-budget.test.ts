import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { auditEvents, settings } from "../../src/server/db/schema";
import {
  bumpDailyUsed,
  dailyUsedKey,
  DEFAULT_IMPORT_BATCH_LIMIT,
  DEFAULT_IMPORT_DAILY_LIMIT,
  IMPORT_BATCH_LIMIT_KEY,
  IMPORT_DAILY_LIMIT_KEY,
  readDailyUsed,
  readImportBudget,
  updateImportBudget,
} from "../../src/server/services/import-budget-service";
import { actor } from "../helpers/actor";

/** 导入提炼预算（ADR-040）：默认值、非法值回退、越界拒绝、当日计数与审计。 */

let handle: DatabaseHandle;

const TODAY = new Date("2026-03-01T08:00:00.000Z");
const TODAY_KEY = dailyUsedKey("2026-03-01");

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterAll(() => {
  handle.close();
});

beforeEach(() => {
  handle.sqlite.exec("DELETE FROM settings; DELETE FROM audit_events;");
  vi.restoreAllMocks();
});

function put(key: string, value: string): void {
  handle.db
    .insert(settings)
    .values({ key, valueEncrypted: value, updatedAt: TODAY.toISOString(), updatedBy: "u1" })
    .onConflictDoUpdate({
      target: settings.key,
      set: { valueEncrypted: value, updatedAt: TODAY.toISOString(), updatedBy: "u1" },
    })
    .run();
}

describe("读取", () => {
  it("没有保存值时用默认值并标 default", () => {
    const budget = readImportBudget(handle.db, TODAY);

    expect(budget).toEqual({
      batchLimit: DEFAULT_IMPORT_BATCH_LIMIT,
      dailyLimit: DEFAULT_IMPORT_DAILY_LIMIT,
      dailyUsed: 0,
      dailyDate: "2026-03-01",
      source: "default",
    });
  });

  it("保存值原样读出，source 标 saved", () => {
    put(IMPORT_BATCH_LIMIT_KEY, "40");
    put(IMPORT_DAILY_LIMIT_KEY, "0");

    const budget = readImportBudget(handle.db, TODAY);

    expect(budget.batchLimit).toBe(40);
    expect(budget.dailyLimit).toBe(0);
    expect(budget.source).toBe("saved");
  });

  it("非法值回退默认值并 warn，不抛错", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    put(IMPORT_BATCH_LIMIT_KEY, "abc");
    put(IMPORT_DAILY_LIMIT_KEY, "-5");

    const budget = readImportBudget(handle.db, TODAY);

    expect(budget.batchLimit).toBe(DEFAULT_IMPORT_BATCH_LIMIT);
    expect(budget.dailyLimit).toBe(DEFAULT_IMPORT_DAILY_LIMIT);
    expect(budget.source).toBe("default");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("当日计数行是脏值时按 0 计并 warn", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    put(TODAY_KEY, "garbage");

    expect(readDailyUsed(handle.db, "2026-03-01")).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("保存", () => {
  it("只写传了的字段，并落审计", () => {
    put(IMPORT_DAILY_LIMIT_KEY, "600");

    const saved = updateImportBudget(handle.db, actor("u1"), { batchLimit: 50 });

    expect(saved.batchLimit).toBe(50);
    expect(saved.dailyLimit).toBe(600);

    const events = handle.db.select().from(auditEvents).all();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: "settings.import.update",
      actorSub: "u1",
      targetType: "settings",
      targetId: "import:extract",
    });
    expect(JSON.parse(events[0].detail ?? "{}")).toEqual({ batchLimit: 50 });
  });

  it("越界值 400 并指名 field，不写入", () => {
    expect(() => updateImportBudget(handle.db, actor("u1"), { batchLimit: 19 })).toThrow(
      /batchLimit/,
    );
    expect(() => updateImportBudget(handle.db, actor("u1"), { dailyLimit: 20_001 })).toThrow(
      /dailyLimit/,
    );
    expect(() => updateImportBudget(handle.db, actor("u1"), { batchLimit: 1.5 })).toThrow();

    expect(
      handle.db.select().from(settings).where(eq(settings.key, IMPORT_BATCH_LIMIT_KEY)).get(),
    ).toBeUndefined();
    expect(handle.db.select().from(auditEvents).all()).toHaveLength(0);
  });

  it("两个字段都不传直接拒绝", () => {
    expect(() => updateImportBudget(handle.db, actor("u1"), {})).toThrow();
  });
});

describe("当日计数", () => {
  it("原子累加，并在新的一天清掉 7 天前的同类行", () => {
    put(dailyUsedKey("2026-02-20"), "5");
    put(dailyUsedKey("2026-02-23"), "7");

    expect(bumpDailyUsed(handle.db, "2026-03-01", 4, TODAY.toISOString(), "u1")).toBe(4);
    expect(bumpDailyUsed(handle.db, "2026-03-01", 6, TODAY.toISOString(), "u1")).toBe(10);

    expect(search("2026-02-20")).toBeUndefined();
    expect(search("2026-02-23")).toBe(7);
    expect(search("2026-03-01")).toBe(10);
  });

  it("脏值按 0 起算，不影响后续累加", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    put(TODAY_KEY, "oops");

    expect(bumpDailyUsed(handle.db, "2026-03-01", 3, TODAY.toISOString(), "u1")).toBe(3);
  });
});

function search(date: string): number | undefined {
  const row = handle.db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, dailyUsedKey(date)))
    .get();

  return row ? Number(row.value) : undefined;
}
