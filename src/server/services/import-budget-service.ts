import { and, eq, like, lt, sql } from "drizzle-orm";

import { ValidationError } from "../../domain/errors";
import type { ActorContext } from "../authz";
import type { AppDatabase } from "../db/client";
import { settings } from "../db/schema";
import { writeAudit } from "./audit-service";
import { localDateKey } from "./usage-review-schedule";

/**
 * 导入提炼预算（ADR-040 第 4、5 条）。
 *
 * 两个上限是设置项，只约束**提炼**（分类不计入）：
 *   `import:extract:batch_limit`  一次「提炼这批」最多消耗的提炼调用数，默认 400；
 *   `import:extract:daily_limit`  当天全部作业累计的提炼调用数，默认 1200；
 *   0 表示不限，合法值是 0 或 20–20000。
 *
 * 当日用量存在 `settings` 的 `import:extract:daily_used:<YYYY-MM-DD>` 行里：
 * 它是个计数器不是密钥，**故意明文存 `value_encrypted` 列**（同
 * `usage-review-state.ts` 的理由）——`SETTINGS_ENC_KEY` 轮换不能让「今天用掉多少」丢失。
 * 上限是节流器不是权限边界，所以缺失 / 脏值一律按默认值或 0 处理，宁可多花一次调用。
 */

export const IMPORT_BATCH_LIMIT_KEY = "import:extract:batch_limit";
export const IMPORT_DAILY_LIMIT_KEY = "import:extract:daily_limit";
export const IMPORT_DAILY_USED_PREFIX = "import:extract:daily_used:";

export const DEFAULT_IMPORT_BATCH_LIMIT = 400;
export const DEFAULT_IMPORT_DAILY_LIMIT = 1200;

/** 合法上限：0 表示不限；其余落在 20–20000（避免「1 次」这种等于关掉提炼的值）。 */
export const IMPORT_LIMIT_MIN = 20;
export const IMPORT_LIMIT_MAX = 20_000;

/** 当日计数行保留天数：新的一天首次写入时顺手清掉 7 天前的同类行。 */
const DAILY_USED_KEEP_DAYS = 7;

export function isValidImportLimit(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    (value === 0 || (value >= IMPORT_LIMIT_MIN && value <= IMPORT_LIMIT_MAX))
  );
}

export type BudgetSource = "saved" | "default";

export interface ImportBudgetSettings {
  batchLimit: number;
  dailyLimit: number;
  dailyUsed: number;
  /** 本地日期 `YYYY-MM-DD`，`dailyUsed` 对应的那一天。 */
  dailyDate: string;
  /** 两个上限各自是保存值还是默认值；任一为 default 即标 default。 */
  source: BudgetSource;
}

export interface StoredBudgetLimits {
  batchLimit: number;
  batchSource: BudgetSource;
  dailyLimit: number;
  dailySource: BudgetSource;
}

function readSettingValue(db: AppDatabase, key: string): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, key))
    .get();

  return row?.value ?? null;
}

/** 读一个上限：缺失用默认值（不吵），有值但非法回退默认值并 warn。 */
function readLimit(db: AppDatabase, key: string, fallback: number): {
  value: number;
  source: BudgetSource;
} {
  const raw = readSettingValue(db, key);

  if (raw === null) return { value: fallback, source: "default" };

  const parsed = Number(raw.trim());
  if (!isValidImportLimit(parsed)) {
    console.warn("[import-budget] 设置项不可用，使用默认值", key, raw);
    return { value: fallback, source: "default" };
  }

  return { value: parsed, source: "saved" };
}

export function readImportLimits(db: AppDatabase): StoredBudgetLimits {
  const batch = readLimit(db, IMPORT_BATCH_LIMIT_KEY, DEFAULT_IMPORT_BATCH_LIMIT);
  const daily = readLimit(db, IMPORT_DAILY_LIMIT_KEY, DEFAULT_IMPORT_DAILY_LIMIT);

  return {
    batchLimit: batch.value,
    batchSource: batch.source,
    dailyLimit: daily.value,
    dailySource: daily.source,
  };
}

export function dailyUsedKey(date: string): string {
  return `${IMPORT_DAILY_USED_PREFIX}${date}`;
}

/** 当日已用提炼次数；行缺失或不可解析按 0 计（脏数据只 warn，不停流水线）。 */
export function readDailyUsed(db: AppDatabase, date: string): number {
  const raw = readSettingValue(db, dailyUsedKey(date));

  if (raw === null) return 0;

  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 0) {
    console.warn("[import-budget] 当日计数不可解析，按 0 计", dailyUsedKey(date), raw);
    return 0;
  }

  return parsed;
}

export function readImportBudget(db: AppDatabase, now: Date = new Date()): ImportBudgetSettings {
  const limits = readImportLimits(db);
  const dailyDate = localDateKey(now);

  return {
    batchLimit: limits.batchLimit,
    dailyLimit: limits.dailyLimit,
    dailyUsed: readDailyUsed(db, dailyDate),
    dailyDate,
    source:
      limits.batchSource === "saved" && limits.dailySource === "saved" ? "saved" : "default",
  };
}

function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const probe = new Date(year, month - 1, day + days);
  return localDateKey(probe);
}

/**
 * 当日计数原子 `+count`：单条 UPSERT，跨作业跨进程只认这一行。
 *
 * 先调用、后计数，两者不在同一事务里：进程崩溃会少计最近一次调用，
 * 误差方向是低估消耗、轻微突破上限（ADR-040 后果栏已接受）。
 */
export function bumpDailyUsed(
  db: AppDatabase,
  date: string,
  count: number,
  at: string,
  actorSub: string,
): number {
  if (count <= 0) return readDailyUsed(db, date);

  const key = dailyUsedKey(date);

  // 脏值（非整数）按 0 起算：cast 失败时 NULL，用 coalesce 兜住再 +count。
  db.insert(settings)
    .values({ key, valueEncrypted: String(count), updatedAt: at, updatedBy: actorSub })
    .onConflictDoUpdate({
      target: settings.key,
      set: {
        valueEncrypted: sql`cast(coalesce(cast(${settings.valueEncrypted} as integer), 0) + ${count} as text)`,
        updatedAt: at,
        updatedBy: actorSub,
      },
    })
    .run();

  const cutoff = dailyUsedKey(shiftDate(date, -DAILY_USED_KEEP_DAYS));
  db.delete(settings)
    .where(and(like(settings.key, `${IMPORT_DAILY_USED_PREFIX}%`), lt(settings.key, cutoff)))
    .run();

  return readDailyUsed(db, date);
}

function parseLimitField(body: Record<string, unknown>, field: string): number | undefined {
  const raw = body[field];
  if (raw === undefined || raw === null) return undefined;

  if (!isValidImportLimit(raw)) {
    throw new ValidationError(
      `${field} 必须是 0（不限）或 ${IMPORT_LIMIT_MIN}–${IMPORT_LIMIT_MAX} 的整数`,
      { field },
    );
  }

  return raw;
}

/**
 * 保存预算（ADR-040）：只写传了的字段，非法值 400 拒收、不静默纠正，写后落审计。
 */
export function updateImportBudget(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
): ImportBudgetSettings {
  const record =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};

  const batchLimit = parseLimitField(record, "batchLimit");
  const dailyLimit = parseLimitField(record, "dailyLimit");

  if (batchLimit === undefined && dailyLimit === undefined) {
    throw new ValidationError("至少提供 batchLimit 或 dailyLimit 之一", {
      field: "batchLimit",
    });
  }

  const at = new Date().toISOString();

  db.transaction((tx) => {
    const write = (key: string, value: number) => {
      tx.insert(settings)
        .values({ key, valueEncrypted: String(value), updatedAt: at, updatedBy: actor.sub })
        .onConflictDoUpdate({
          target: settings.key,
          set: { valueEncrypted: String(value), updatedAt: at, updatedBy: actor.sub },
        })
        .run();
    };

    if (batchLimit !== undefined) write(IMPORT_BATCH_LIMIT_KEY, batchLimit);
    if (dailyLimit !== undefined) write(IMPORT_DAILY_LIMIT_KEY, dailyLimit);

    writeAudit(tx, {
      actor,
      action: "settings.import.update",
      targetType: "settings",
      targetId: "import:extract",
      detail: {
        ...(batchLimit !== undefined ? { batchLimit } : {}),
        ...(dailyLimit !== undefined ? { dailyLimit } : {}),
      },
      createdAt: at,
    });
  });

  return readImportBudget(db);
}
