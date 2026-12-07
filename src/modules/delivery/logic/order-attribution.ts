import { and, eq, isNull } from "drizzle-orm";

import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { revenueEntries } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import { listCommerceListings, listRevenueEntries } from "@/modules/studio";

import {
  matchOrderToListing,
  orderTitleFromNote,
  type ListingCandidate,
  type MatchCandidate,
  type OrderMatch,
} from "./order-mapping";

/**
 * 订单归因（自闭环第 5a 项）。
 *
 * 只做三件事：
 * - 订单同步时按商品 ID / 标题找到唯一高置信 listing，写进 `revenue_entries.listing_id`；
 * - 对已有空 `listing_id` 的同步订单做一次性回填（支持 dry-run）；
 * - 给页面输出已归因 / 待确认 / 未匹配三种状态。
 *
 * 不改金额、不改收入汇总，也不把匹配不上的订单硬塞给某份知识包。
 */

export const ATTRIBUTABLE_LISTING_STATES = ["listed", "delisted"] as const;

const ATTRIBUTION_SCAN_LIMIT = 200;

export type OrderAttributionStatus = "attributed" | "pending" | "unmatched" | "manual";

export type OrderAttributionReason =
  | "already_attributed"
  | "ready_to_backfill"
  | "multiple_candidates"
  | "low_confidence"
  | "no_candidates"
  | "no_title"
  | "manual_entry";

export interface OrderAttributionItem {
  entryId: string;
  entryDate: string;
  amountFen: number;
  externalOrderId: string | null;
  /** 订单商品标题；同步时没有标题则为空字符串。 */
  title: string;
  status: OrderAttributionStatus;
  listingId: string | null;
  listingTitle: string | null;
  reason: OrderAttributionReason;
  candidates: MatchCandidate[];
}

export interface OrderAttributionOverview {
  attributed: number;
  pending: number;
  unmatched: number;
  manual: number;
  items: OrderAttributionItem[];
  pendingItems: OrderAttributionItem[];
  unmatchedItems: OrderAttributionItem[];
}

export interface OrderAttributionMatchItem extends OrderAttributionItem {
  matchedListingId: string;
  matchedListingTitle: string;
}

export interface OrderAttributionRun {
  dryRun: boolean;
  /** 本次实际查看的同步订单数（只算空 listing_id 的同步记录）。 */
  scanned: number;
  /** 找到唯一高置信 listing 的条数（dry-run 下也计数，但不写库）。 */
  matched: number;
  /** 实际写入的条数；dry-run 恒为 0。 */
  newlyAttributed: number;
  alreadyAttributed: number;
  pending: number;
  unmatched: number;
  manualSkipped: number;
  matchedItems: OrderAttributionMatchItem[];
  pendingItems: OrderAttributionItem[];
  unmatchedItems: OrderAttributionItem[];
}

export function listAttributableListings(
  db: AppDatabase,
  ownerSub: string,
): ListingCandidate[] {
  return listCommerceListings(db, ownerSub)
    .filter((listing) =>
      (ATTRIBUTABLE_LISTING_STATES as readonly string[]).includes(listing.state),
    )
    .map((listing) => ({
      id: listing.id,
      title: listing.packTitle,
      externalProductId: listing.externalProductId,
    }));
}

function listingTitles(db: AppDatabase, ownerSub: string): Map<string, string> {
  return new Map(
    listCommerceListings(db, ownerSub).map((listing) => [listing.id, listing.packTitle]),
  );
}

function toItem(
  entry: ReturnType<typeof listRevenueEntries>[number],
  match: OrderMatch,
  title: string,
  titles: Map<string, string>,
): OrderAttributionItem {
  if (entry.listingId) {
    return {
      entryId: entry.id,
      entryDate: entry.entryDate,
      amountFen: entry.amountFen,
      externalOrderId: entry.externalOrderId,
      title,
      status: "attributed",
      listingId: entry.listingId,
      listingTitle: titles.get(entry.listingId) ?? null,
      reason: "already_attributed",
      candidates: [],
    };
  }

  if (match.status === "matched") {
    return {
      entryId: entry.id,
      entryDate: entry.entryDate,
      amountFen: entry.amountFen,
      externalOrderId: entry.externalOrderId,
      title,
      status: "pending",
      listingId: null,
      listingTitle: null,
      reason: "ready_to_backfill",
      candidates: [{ id: match.listingId, title: match.listingTitle }],
    };
  }

  if (match.status === "pending") {
    return {
      entryId: entry.id,
      entryDate: entry.entryDate,
      amountFen: entry.amountFen,
      externalOrderId: entry.externalOrderId,
      title,
      status: "pending",
      listingId: null,
      listingTitle: null,
      reason: match.reason,
      candidates: match.candidates,
    };
  }

  return {
    entryId: entry.id,
    entryDate: entry.entryDate,
    amountFen: entry.amountFen,
    externalOrderId: entry.externalOrderId,
    title,
    status: "unmatched",
    listingId: null,
    listingTitle: null,
    reason: title ? "no_candidates" : "no_title",
    candidates: [],
  };
}

function manualItem(
  entry: ReturnType<typeof listRevenueEntries>[number],
  titles: Map<string, string>,
): OrderAttributionItem {
  return {
    entryId: entry.id,
    entryDate: entry.entryDate,
    amountFen: entry.amountFen,
    externalOrderId: entry.externalOrderId,
    title: entry.note ?? "",
    status: entry.listingId ? "attributed" : "manual",
    listingId: entry.listingId,
    listingTitle: entry.listingId ? (titles.get(entry.listingId) ?? null) : null,
    reason: entry.listingId ? "already_attributed" : "manual_entry",
    candidates: [],
  };
}

/**
 * 页面用的只读归因概览。只扫描最近 200 条闲鱼收入；
 * 已归因看 `listing_id`，其余按同步备注里的商品标题重新判定。
 */
export function orderAttributionOverview(
  db: AppDatabase,
  ownerSub: string,
  limit = ATTRIBUTION_SCAN_LIMIT,
): OrderAttributionOverview {
  const entries = listRevenueEntries(db, ownerSub, limit);
  const titles = listingTitles(db, ownerSub);
  const candidates = listAttributableListings(db, ownerSub);

  const items = entries.map((entry) => {
    const title = orderTitleFromNote(entry.note);
    if (title === null) return manualItem(entry, titles);
    const match = matchOrderToListing({ itemTitle: title }, candidates);
    return toItem(entry, match, title, titles);
  });

  return {
    attributed: items.filter((item) => item.status === "attributed").length,
    pending: items.filter((item) => item.status === "pending").length,
    unmatched: items.filter((item) => item.status === "unmatched").length,
    manual: items.filter((item) => item.status === "manual").length,
    items,
    pendingItems: items.filter((item) => item.status === "pending"),
    unmatchedItems: items.filter((item) => item.status === "unmatched"),
  };
}

/**
 * 一次性回填已有同步订单。
 *
 * - 只看 `listing_id IS NULL` 且备注能还原出商品标题的本机工具同步记录；
 * - 唯一高置信命中才写，已有 `listing_id` 的不覆盖；
 * - `dryRun` 只汇总不写库。
 */
export function backfillOrderAttribution(
  db: AppDatabase,
  actor: ActorContext,
  options: { dryRun?: boolean; now?: Date } = {},
): OrderAttributionRun {
  const dryRun = options.dryRun ?? false;
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  const entries = listRevenueEntries(db, actor.sub, ATTRIBUTION_SCAN_LIMIT);
  const titles = listingTitles(db, actor.sub);
  const candidates = listAttributableListings(db, actor.sub);

  const run: OrderAttributionRun = {
    dryRun,
    scanned: 0,
    matched: 0,
    newlyAttributed: 0,
    alreadyAttributed: 0,
    pending: 0,
    unmatched: 0,
    manualSkipped: 0,
    matchedItems: [],
    pendingItems: [],
    unmatchedItems: [],
  };

  const writes: { entryId: string; orderId: string | null; match: Extract<OrderMatch, { status: "matched" }> }[] = [];

  for (const entry of entries) {
    if (entry.listingId) {
      run.alreadyAttributed += 1;
      continue;
    }

    const title = orderTitleFromNote(entry.note);
    if (title === null) {
      run.manualSkipped += 1;
      continue;
    }

    run.scanned += 1;
    const match = matchOrderToListing({ itemTitle: title }, candidates);

    if (match.status === "matched") {
      run.matched += 1;
      run.matchedItems.push({
        ...toItem(entry, match, title, titles),
        matchedListingId: match.listingId,
        matchedListingTitle: match.listingTitle,
      });
      writes.push({ entryId: entry.id, orderId: entry.externalOrderId, match });
      continue;
    }

    const item = toItem(entry, match, title, titles);
    if (match.status === "pending") {
      run.pending += 1;
      run.pendingItems.push(item);
    } else {
      run.unmatched += 1;
      run.unmatchedItems.push(item);
    }
  }

  if (!dryRun && writes.length > 0) {
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      for (const write of writes) {
        const result = database
          .update(revenueEntries)
          .set({ listingId: write.match.listingId, updatedAt: nowIso })
          .where(and(eq(revenueEntries.id, write.entryId), isNull(revenueEntries.listingId)))
          .run();
        run.newlyAttributed += Number(result.changes ?? 0);
      }

      if (run.newlyAttributed > 0) {
        writeAudit(database, {
          actor,
          action: "commerce.revenue.attribution_backfill",
          targetType: "revenue_entry",
          detail: {
            scanned: run.scanned,
            matched: run.matched,
            newlyAttributed: run.newlyAttributed,
            pending: run.pending,
            unmatched: run.unmatched,
          },
          createdAt: nowIso,
        });
      }
    });
  }

  return run;
}
