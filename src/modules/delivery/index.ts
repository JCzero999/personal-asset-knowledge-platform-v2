import { analyzeBusiness, type BusinessAnalysis } from "./logic/analysis";
import {
  DELIVERY_CHANNELS,
  DELIVERY_MEDIUMS,
  activeChannels,
  plannedChannels,
  type DeliveryChannel,
  type DeliveryMedium,
} from "./logic/channels";
import { listOperatingCosts, type OperatingCostView } from "./logic/cost-service";
import { DELIVERY_MONTHLY_TARGET_FEN } from "@/lib/delivery";
import { listRevenueEntries } from "@/modules/studio";
import type { AppDatabase } from "@/server/db/client";

/**
 * 交付模块的对外能力（ADR-066）。
 *
 * 渠道是声明式登记表，经营分析是纯算术 + 一次只读汇总；
 * 这里不发请求、不上架、不发消息。
 */

export { DELIVERY_MONTHLY_TARGET_FEN } from "@/lib/delivery";

export interface DeliveryOverview {
  channels: readonly DeliveryChannel[];
  mediums: readonly DeliveryMedium[];
  activeCount: number;
  plannedCount: number;
  costs: readonly OperatingCostView[];
  analysis: BusinessAnalysis;
}

export function deliveryOverview(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): DeliveryOverview {
  const revenue = listRevenueEntries(db, ownerSub, 400).map((item) => ({
    entryDate: item.entryDate,
    amountFen: item.amountFen,
  }));
  const costs = listOperatingCosts(db, ownerSub);

  return {
    channels: DELIVERY_CHANNELS,
    mediums: DELIVERY_MEDIUMS,
    activeCount: activeChannels().length,
    plannedCount: plannedChannels().length,
    costs,
    analysis: analyzeBusiness({
      revenue,
      costs: costs.map((item) => ({
        spentAt: item.spentAt,
        category: item.category,
        amountFen: item.amountFen,
      })),
      now,
      monthlyTargetFen: DELIVERY_MONTHLY_TARGET_FEN,
    }),
  };
}

export { analyzeBusiness, monthBounds } from "./logic/analysis";
export { DEAD_ORDER_STATES, syncOrders, type OrderSyncResult } from "./logic/order-sync";
export {
  MIN_CONTAINMENT_TITLE_LENGTH,
  matchOrderToListing,
  normalizeListingTitle,
  orderSyncNote,
  orderTitleFromNote,
  type ListingCandidate,
  type MatchCandidate,
  type MatchTier,
  type OrderIdentity,
  type OrderMatch,
} from "./logic/order-mapping";
export {
  ATTRIBUTABLE_LISTING_STATES,
  backfillOrderAttribution,
  listAttributableListings,
  orderAttributionOverview,
  type OrderAttributionItem,
  type OrderAttributionMatchItem,
  type OrderAttributionOverview,
  type OrderAttributionReason,
  type OrderAttributionRun,
  type OrderAttributionStatus,
} from "./logic/order-attribution";
export { addOperatingCost, deleteOperatingCost, listOperatingCosts, parseCostBody } from "./logic/cost-service";
export {
  fetchListingAssetOverview,
  linkListingToAsset,
  listListingAssetOverview,
  observeListingItem,
  readOnSaleItems,
  registerListingItem,
  unlinkListing,
  type AssetAttributionTotal,
  type LinkListingInput,
  type ListingAssetOverview,
  type ListingAssetRow,
  type OnSaleItem,
  type OnSaleRead,
} from "./logic/listing-asset-service";
export {
  XIANYU_LOGIN_FAILURE_COOLDOWN_MS,
  XIANYU_TOKEN_FILE,
  XIANYU_TOKEN_REFRESH_THRESHOLD_MS,
  buildXianyuTokenState,
  createXianyuAuth,
  ensureXianyuTokenFresh,
  getXianyuToken,
  jwtExpiryMs,
  loginXianyu,
  recoverXianyuToken,
  refreshXianyuToken,
  writeXianyuTokenState,
  xianyuAutoLoginConfigured,
  xianyuCredentials,
  xianyuFetch,
  type XianyuAuth,
  type XianyuAuthOptions,
  type XianyuCredentials,
  type XianyuEnsureFreshResult,
  type XianyuFetchResult,
  type XianyuLoginResult,
  type XianyuRecoverResult,
  type XianyuRefreshResult,
  type XianyuTokenInfo,
  type XianyuTokenState,
} from "./logic/xianyu-auth";
export {
  DELIVERY_CHANNELS,
  DELIVERY_MEDIUMS,
  activeChannels,
  capabilityLabel,
  channelById,
  plannedChannels,
} from "./logic/channels";
export type { BusinessAnalysis, DailyPoint } from "./logic/analysis";
export type { ChannelCapability, ChannelState, DeliveryChannel, DeliveryMedium } from "./logic/channels";
export type { CostCategory, OperatingCostInput, OperatingCostView } from "./logic/cost-service";
