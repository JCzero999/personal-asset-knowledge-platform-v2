import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/domain/errors";
import {
  isDateKey,
  localDateKey,
  shiftDateKey,
  type RevenueDayTotal,
  type RevenueEntryView,
  type RevenueSummary,
} from "@/lib/commerce";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { commerceListings, revenueEntries } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

/**
 * 闲鱼收入（ADR-057）。
 *
 * 这一期只记收入，不记 AI 成本或其他开支。
 * 一条记录 = 一笔收入；看板按本地日期汇总。
 */

const LIST_LIMIT = 200;
const MIN_AMOUNT_FEN = 1;
const MAX_AMOUNT_FEN = 50_000_000;
const MAX_NOTE = 200;
const MAX_ORDER_ID = 64;

export function toRevenueView(row: typeof revenueEntries.$inferSelect): RevenueEntryView {
  return {
    id: row.id,
    entryDate: row.entryDate,
    amountFen: row.amountFen,
    listingId: row.listingId,
    externalOrderId: row.externalOrderId,
    xianyuItemId: row.xianyuItemId,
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

export function parseRevenueBody(
  body: unknown,
  now: Date = new Date(),
): {
  entryDate: string;
  amountFen: number;
  listingId: string | null;
  externalOrderId: string | null;
  xianyuItemId: string | null;
  note: string | null;
} {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");

  const entryDateRaw = body.entryDate;
  const entryDate =
    entryDateRaw === undefined || entryDateRaw === null || entryDateRaw === ""
      ? localDateKey(now)
      : entryDateRaw;
  if (!isDateKey(entryDate)) {
    throw new ValidationError("日期写成 2026-12-05 这样的真实日期", { field: "entryDate" });
  }

  const amountRaw = typeof body.amountFen === "string" ? Number(body.amountFen) : body.amountFen;
  if (
    typeof amountRaw !== "number" ||
    !Number.isInteger(amountRaw) ||
    amountRaw < MIN_AMOUNT_FEN ||
    amountRaw > MAX_AMOUNT_FEN
  ) {
    throw new ValidationError("金额必须是 0.01–500000 元之间的整数分", {
      field: "amountFen",
      min: MIN_AMOUNT_FEN,
      max: MAX_AMOUNT_FEN,
    });
  }

  return {
    entryDate,
    amountFen: amountRaw,
    listingId: readOptionalText(body.listingId, "listingId", 64),
    externalOrderId: readOptionalText(body.externalOrderId, "externalOrderId", MAX_ORDER_ID),
    xianyuItemId: readOptionalText(body.xianyuItemId, "xianyuItemId", 80),
    note: readOptionalText(body.note, "note", MAX_NOTE),
  };
}

export function addRevenueEntry(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): RevenueEntryView {
  const input = parseRevenueBody(body, now);
  const nowIso = now.toISOString();

  if (input.listingId) {
    const listing = db
      .select({ id: commerceListings.id, state: commerceListings.state })
      .from(commerceListings)
      .where(
        and(
          eq(commerceListings.id, input.listingId),
          eq(commerceListings.ownerSub, actor.sub),
        ),
      )
      .get();
    if (!listing) throw new NotFoundError("没有这条上架记录");
    if (listing.state !== "listed" && listing.state !== "delisted") {
      throw new ValidationError("这条上架记录还没成功上架，收入不能归因到它", {
        field: "listingId",
      });
    }
  }

  if (input.externalOrderId) {
    const duplicate = db
      .select({ id: revenueEntries.id })
      .from(revenueEntries)
      .where(
        and(
          eq(revenueEntries.ownerSub, actor.sub),
          eq(revenueEntries.source, "xianyu"),
          eq(revenueEntries.externalOrderId, input.externalOrderId),
        ),
      )
      .get();
    if (duplicate) {
      throw new ConflictError("这个订单号已经记过，不用重复入账", {
        field: "externalOrderId",
      });
    }
  }

  const id = ulid();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(revenueEntries)
      .values({
        id,
        ownerSub: actor.sub,
        source: "xianyu",
        entryDate: input.entryDate,
        amountFen: input.amountFen,
        listingId: input.listingId,
        externalOrderId: input.externalOrderId,
        xianyuItemId: input.xianyuItemId,
        note: input.note,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    writeAudit(database, {
      actor,
      action: "commerce.revenue.add",
      targetType: "revenue_entry",
      targetId: id,
      detail: {
        entryDate: input.entryDate,
        amountFen: input.amountFen,
        listingId: input.listingId,
      },
      createdAt: nowIso,
    });
  });

  const row = db.select().from(revenueEntries).where(eq(revenueEntries.id, id)).get();
  if (!row) throw new NotFoundError("收入记录没有写进去");
  return toRevenueView(row);
}

export function listRevenueEntries(
  db: AppDatabase,
  ownerSub: string,
  limit = LIST_LIMIT,
): RevenueEntryView[] {
  return db
    .select()
    .from(revenueEntries)
    .where(and(eq(revenueEntries.ownerSub, ownerSub), eq(revenueEntries.source, "xianyu")))
    .orderBy(desc(revenueEntries.entryDate), desc(revenueEntries.createdAt))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all()
    .map(toRevenueView);
}

export function revenueSummary(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
  windowDays = 30,
): RevenueSummary {
  const today = localDateKey(now);
  const start = shiftDateKey(today, -(windowDays - 1));

  const rows = db
    .select({
      date: revenueEntries.entryDate,
      amount: sql<number>`sum(${revenueEntries.amountFen})`,
    })
    .from(revenueEntries)
    .where(
      and(
        eq(revenueEntries.ownerSub, ownerSub),
        eq(revenueEntries.source, "xianyu"),
        gte(revenueEntries.entryDate, start),
        lte(revenueEntries.entryDate, today),
      ),
    )
    .groupBy(revenueEntries.entryDate)
    .all();

  const byDate = new Map(rows.map((row) => [row.date, Number(row.amount)]));
  const days: RevenueDayTotal[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const date = shiftDateKey(today, -offset);
    days.push({ date, amountFen: byDate.get(date) ?? 0 });
  }

  const totalRow = db
    .select({
      amount: sql<number>`coalesce(sum(${revenueEntries.amountFen}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(revenueEntries)
    .where(and(eq(revenueEntries.ownerSub, ownerSub), eq(revenueEntries.source, "xianyu")))
    .get();

  const last = (count: number) =>
    days.slice(Math.max(0, days.length - count)).reduce((sum, day) => sum + day.amountFen, 0);

  return {
    todayFen: byDate.get(today) ?? 0,
    last7Fen: last(7),
    last30Fen: last(30),
    totalFen: Number(totalRow?.amount ?? 0),
    entryCount: Number(totalRow?.count ?? 0),
    days,
  };
}

/**
 * 某份知识包的销售收入（用于销售反馈）。
 * 只统计挂了 `listing_id` 且属于这些上架记录的收入。
 */
export function salesForPack(
  db: AppDatabase,
  ownerSub: string,
  packId: string,
  sinceDate: string,
): { count: number; amountFen: number } {
  const listings = db
    .select({ id: commerceListings.id })
    .from(commerceListings)
    .where(
      and(eq(commerceListings.ownerSub, ownerSub), eq(commerceListings.packId, packId)),
    )
    .all()
    .map((row) => row.id);

  if (listings.length === 0) return { count: 0, amountFen: 0 };

  const row = db
    .select({
      count: sql<number>`count(*)`,
      amount: sql<number>`coalesce(sum(${revenueEntries.amountFen}), 0)`,
    })
    .from(revenueEntries)
    .where(
      and(
        eq(revenueEntries.ownerSub, ownerSub),
        eq(revenueEntries.source, "xianyu"),
        inArray(revenueEntries.listingId, listings),
        gte(revenueEntries.entryDate, sinceDate),
      ),
    )
    .get();

  return {
    count: Number(row?.count ?? 0),
    amountFen: Number(row?.amount ?? 0),
  };
}
