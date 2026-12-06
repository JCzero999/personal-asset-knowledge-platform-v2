import { and, desc, eq } from "drizzle-orm";

import { NotFoundError, ValidationError } from "@/domain/errors";
import { isDateKey, localDateKey } from "@/lib/commerce";
import { COST_CATEGORIES, type CostCategory } from "@/lib/delivery";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { operatingCosts } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

/**
 * 经营开支（ADR-066）。
 *
 * 只记「为了卖东西实际花出去的钱」。收入仍只写 revenue_entries，
 * 两边各记各的，收入看板的口径不变。
 */

const LIST_LIMIT = 200;
const MIN_AMOUNT_FEN = 1;
const MAX_AMOUNT_FEN = 50_000_000;
const MAX_LABEL = 40;
const MAX_NOTE = 200;

export { COST_CATEGORIES } from "@/lib/delivery";
export type { CostCategory } from "@/lib/delivery";

export interface OperatingCostView {
  id: string;
  spentAt: string;
  category: CostCategory;
  label: string;
  amountFen: number;
  note: string | null;
  createdAt: string;
}

export interface OperatingCostInput {
  spentAt: string;
  category: CostCategory;
  label: string;
  amountFen: number;
  note: string | null;
}

function toView(row: typeof operatingCosts.$inferSelect): OperatingCostView {
  return {
    id: row.id,
    spentAt: row.spentAt,
    category: row.category as CostCategory,
    label: row.label,
    amountFen: row.amountFen,
    note: row.note,
    createdAt: row.createdAt,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalText(raw: unknown, field: string, max: number): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new ValidationError(`${field} 格式不对`, { field });
  const text = raw.trim();
  if (!text) return null;
  if (text.length > max) throw new ValidationError(`${field} 太长`, { field, max });
  return text;
}

/** 请求体 → 落库参数。日期缺省是今天；金额单位是分。 */
export function parseCostBody(body: unknown, now: Date = new Date()): OperatingCostInput {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");

  const spentAtRaw = body.spentAt;
  const spentAt =
    spentAtRaw === undefined || spentAtRaw === null || spentAtRaw === ""
      ? localDateKey(now)
      : spentAtRaw;
  if (!isDateKey(spentAt)) {
    throw new ValidationError("日期写成 2026-12-06 这样的真实日期", { field: "spentAt" });
  }

  const category = body.category;
  if (typeof category !== "string" || !(COST_CATEGORIES as readonly string[]).includes(category)) {
    throw new ValidationError("开支分类只能是模型调用 / 网盘与存储 / 工具订阅 / 其他", {
      field: "category",
    });
  }

  const label = readOptionalText(body.label, "label", MAX_LABEL);
  if (!label) throw new ValidationError("写一句这笔钱花在什么上", { field: "label" });

  const amountFen = body.amountFen;
  if (
    typeof amountFen !== "number" ||
    !Number.isInteger(amountFen) ||
    amountFen < MIN_AMOUNT_FEN ||
    amountFen > MAX_AMOUNT_FEN
  ) {
    throw new ValidationError("金额要用整数分表示，至少 1 分", { field: "amountFen" });
  }

  return {
    spentAt,
    category: category as CostCategory,
    label,
    amountFen,
    note: readOptionalText(body.note, "note", MAX_NOTE),
  };
}

export function addOperatingCost(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): OperatingCostView {
  const input = parseCostBody(body, now);
  const id = ulid();
  const nowIso = now.toISOString();

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(operatingCosts)
      .values({
        id,
        ownerSub: actor.sub,
        spentAt: input.spentAt,
        category: input.category,
        label: input.label,
        amountFen: input.amountFen,
        note: input.note,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "delivery.cost.add",
      targetType: "operating_cost",
      targetId: id,
      detail: {
        spentAt: input.spentAt,
        category: input.category,
        amountFen: input.amountFen,
      },
      createdAt: nowIso,
    });
  });

  const row = db.select().from(operatingCosts).where(eq(operatingCosts.id, id)).get();
  if (!row) throw new NotFoundError("开支记录没有写进去");
  return toView(row);
}

export function listOperatingCosts(
  db: AppDatabase,
  ownerSub: string,
  limit = LIST_LIMIT,
): OperatingCostView[] {
  return db
    .select()
    .from(operatingCosts)
    .where(eq(operatingCosts.ownerSub, ownerSub))
    .orderBy(desc(operatingCosts.spentAt), desc(operatingCosts.createdAt))
    .limit(limit)
    .all()
    .map(toView);
}

/** 记错了可以删；删的是自己的记录，别人的当作不存在。 */
export function deleteOperatingCost(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): void {
  const row = db
    .select()
    .from(operatingCosts)
    .where(and(eq(operatingCosts.id, id), eq(operatingCosts.ownerSub, actor.sub)))
    .get();
  if (!row) throw new NotFoundError("这条开支不存在或已删除", { id });

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database.delete(operatingCosts).where(eq(operatingCosts.id, id)).run();
    writeAudit(database, {
      actor,
      action: "delivery.cost.delete",
      targetType: "operating_cost",
      targetId: id,
      detail: { spentAt: row.spentAt, amountFen: row.amountFen },
      createdAt: nowIso,
    });
  });
}
