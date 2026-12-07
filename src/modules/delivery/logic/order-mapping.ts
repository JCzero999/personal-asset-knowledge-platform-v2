/**
 * 订单 → 平台 listing 的归因匹配（自闭环第 5a 项）。
 *
 * 纯函数，不读库、不写库。规则只有三级，命中不了就承认命中不了：
 * 1. 订单商品 ID 等于 listing 上记录的平台商品 ID；
 * 2. 规范化后的订单商品标题与 listing 标题完全相同；
 * 3. 两条标题互相包含，且较短一方不短于 6 个字符。
 *
 * 同一级命中多条、或只满足「包含」但短标题不足 6 个字符（低置信），
 * 都返回 `pending`，交给人工确认，不做模糊 / 概率匹配。
 */

export const ORDER_SYNC_NOTE_SUFFIX = "（本机工具同步）";
export const ORDER_SYNC_NOTE_EMPTY = "本机工具同步";
export const MIN_CONTAINMENT_TITLE_LENGTH = 6;

export interface ListingCandidate {
  id: string;
  title: string;
  externalProductId: string | null;
}

export interface OrderIdentity {
  /** 订单里的平台商品 ID（本机工具返回的 `item_id`）。 */
  externalProductId?: string | null;
  /** 订单里的商品标题。 */
  itemTitle?: string | null;
}

export type MatchTier = "external_id" | "title_exact" | "title_contains";

export interface MatchCandidate {
  id: string;
  title: string;
}

export type OrderMatch =
  | {
      status: "matched";
      tier: MatchTier;
      listingId: string;
      listingTitle: string;
    }
  | {
      status: "pending";
      reason: "multiple_candidates" | "low_confidence";
      tier: MatchTier | null;
      candidates: MatchCandidate[];
    }
  | { status: "unmatched" };

/** 标题比较前的统一口径：兼容全半角、大小写与多余空白，不做同义词改写。 */
export function normalizeListingTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** 同步订单备注的统一格式；没有标题时沿用旧的「本机工具同步」。 */
export function orderSyncNote(title: string): string {
  return title ? `${title}${ORDER_SYNC_NOTE_SUFFIX}` : ORDER_SYNC_NOTE_EMPTY;
}

/**
 * 从同步备注里还原商品标题。
 * 返回 `null` 表示不是本机工具同步写入的记录（例如手工记账），不参与自动归因；
 * 返回空字符串表示是同步记录，但当时没有商品标题。
 */
export function orderTitleFromNote(note: string | null | undefined): string | null {
  if (typeof note !== "string") return null;
  const trimmed = note.trim();
  if (trimmed === ORDER_SYNC_NOTE_EMPTY) return "";
  if (!trimmed.endsWith(ORDER_SYNC_NOTE_SUFFIX)) return null;
  return trimmed.slice(0, -ORDER_SYNC_NOTE_SUFFIX.length).trim();
}

function toCandidate(listing: ListingCandidate): MatchCandidate {
  return { id: listing.id, title: listing.title };
}

function matched(tier: MatchTier, listing: ListingCandidate): OrderMatch {
  return {
    status: "matched",
    tier,
    listingId: listing.id,
    listingTitle: listing.title,
  };
}

function pending(
  reason: "multiple_candidates" | "low_confidence",
  tier: MatchTier | null,
  listings: readonly ListingCandidate[],
): OrderMatch {
  return {
    status: "pending",
    reason,
    tier,
    candidates: listings.map(toCandidate),
  };
}

/**
 * 匹配订单。`listings` 应只包含可归因的 listing（通常为 `listed` / `delisted`），
 * 这里不再按状态过滤，避免同一个规则在两层各写一遍。
 */
export function matchOrderToListing(
  order: OrderIdentity,
  listings: readonly ListingCandidate[],
): OrderMatch {
  const externalId =
    typeof order.externalProductId === "string" ? order.externalProductId.trim() : "";

  if (externalId) {
    const byId = listings.filter(
      (listing) =>
        typeof listing.externalProductId === "string" &&
        listing.externalProductId.trim() === externalId,
    );
    if (byId.length === 1) return matched("external_id", byId[0]);
    if (byId.length > 1) return pending("multiple_candidates", "external_id", byId);
  }

  const orderTitle = normalizeListingTitle(order.itemTitle);
  if (!orderTitle) return { status: "unmatched" };

  const exact = listings.filter(
    (listing) => normalizeListingTitle(listing.title) === orderTitle,
  );
  if (exact.length === 1) return matched("title_exact", exact[0]);
  if (exact.length > 1) return pending("multiple_candidates", "title_exact", exact);

  const contained: ListingCandidate[] = [];
  const lowConfidence: ListingCandidate[] = [];
  for (const listing of listings) {
    const listingTitle = normalizeListingTitle(listing.title);
    if (!listingTitle) continue;

    const shorter = orderTitle.length <= listingTitle.length ? orderTitle : listingTitle;
    const longer = orderTitle.length <= listingTitle.length ? listingTitle : orderTitle;
    if (!longer.includes(shorter)) continue;

    if (shorter.length >= MIN_CONTAINMENT_TITLE_LENGTH) {
      contained.push(listing);
    } else {
      lowConfidence.push(listing);
    }
  }

  if (contained.length === 1) return matched("title_contains", contained[0]);
  if (contained.length > 1) {
    return pending("multiple_candidates", "title_contains", contained);
  }
  if (lowConfidence.length > 0) {
    return pending("low_confidence", "title_contains", lowConfidence);
  }
  return { status: "unmatched" };
}
