import { ConflictError } from "@/domain/errors";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import {
  XIANYU_DISABLED_MESSAGE,
  isScopePaused,
  readPlatformPause,
} from "@/server/services/platform-pause-service";
import { addRevenueEntry } from "@/modules/studio";

import { listAttributableListings } from "./order-attribution";
import { observeListingItem } from "./listing-asset-service";
import { matchOrderToListing, orderSyncNote } from "./order-mapping";
import { xianyuFetch } from "./xianyu-auth";

/**
 * 订单回写（ADR-067）：把本机闲鱼工具里的成交订单记成收入。
 *
 * 这是「本地桥接」：工具跑在本机 127.0.0.1，平台只读它的订单列表。
 * 桥接不可用就整轮跳过并给出原因，不重试、不编数、不写半条记录：
 * - 没配 `XIANYU_BRIDGE_BASE_URL` 或 `XIANYU_BRIDGE_TOKEN` → skipped
 * - 工具没起 / 返回不是 JSON / 抛错 → skipped
 * - 单条订单金额为 0 或没有订单号 → 计入 rejected，不写库
 */

export const DEAD_ORDER_STATES = new Set([
  "已关闭",
  "已取消",
  "退款中",
  "退款成功",
  "交易关闭",
  "closed",
  "cancelled",
  "refunded",
]);

export interface BridgeOrder {
  order_id?: unknown;
  status?: unknown;
  amount?: unknown;
  placed_at?: unknown;
  created_at?: unknown;
  item_id?: unknown;
  item_title?: unknown;
}

export interface OrderSyncResult {
  skipped: boolean;
  reason: string | null;
  fetched: number;
  created: number;
  duplicated: number;
  rejected: number;
  /** 新订单里唯一高置信命中 listing 的条数。 */
  attributed: number;
  /** 新订单里命中多条或低置信、留给人工确认的条数。 */
  pending: number;
  /** 新订单里没有任何 listing 候选的条数。 */
  unmatched: number;
  createdOrders: string[];
}

const PAGE_SIZE = 50;

function readText(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function dateKeyOf(order: BridgeOrder, fallback: string): string {
  const raw = readText(order.placed_at, 10) || readText(order.created_at, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : fallback;
}

function amountFenOf(order: BridgeOrder): number {
  const amount = Number(order.amount);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

async function defaultFetchOrders(): Promise<BridgeOrder[]> {
  const result = await xianyuFetch(`/api/v1/orders?page=1&page_size=${PAGE_SIZE}`, {
    timeoutMs: 8000,
  });
  if (!result.ok) {
    throw new Error(
      result.kind === "missing-config"
        ? "没有配置 XIANYU_BRIDGE_BASE_URL / XIANYU_BRIDGE_TOKEN"
        : result.error,
    );
  }
  if (!result.response.ok) {
    throw new Error(`本机工具返回 ${result.response.status}`);
  }
  const payload = (await result.response.json()) as {
    success?: unknown;
    code?: unknown;
    message?: unknown;
    data?: unknown;
  };
  // 工具鉴权失败是 HTTP 200 + success:false/code:401；不能当成「0 笔订单」。
  if (payload.success === false) {
    if (Number(payload.code) === 401) {
      throw new Error("本机工具未授权（token 失效或未登录）");
    }
    throw new Error(
      typeof payload.message === "string" && payload.message
        ? payload.message
        : "本机工具返回业务错误",
    );
  }
  return Array.isArray(payload.data) ? (payload.data as BridgeOrder[]) : [];
}

export async function syncOrders(
  db: AppDatabase,
  actor: ActorContext,
  options: { fetchOrders?: () => Promise<BridgeOrder[]>; today?: string } = {},
): Promise<OrderSyncResult> {
  const empty: OrderSyncResult = {
    skipped: true,
    reason: null,
    fetched: 0,
    created: 0,
    duplicated: 0,
    rejected: 0,
    attributed: 0,
    pending: 0,
    unmatched: 0,
    createdOrders: [],
  };

  // 闲鱼范围永久暂停（ADR-125）：不调用本机闲鱼工具，直接留痕跳过。
  if (isScopePaused(readPlatformPause(db), "xianyu")) {
    return { ...empty, reason: XIANYU_DISABLED_MESSAGE };
  }

  let orders: BridgeOrder[];
  try {
    orders = await (options.fetchOrders ?? defaultFetchOrders)();
  } catch (error) {
    return { ...empty, reason: error instanceof Error ? error.message : String(error) };
  }

  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const result: OrderSyncResult = { ...empty, skipped: false, fetched: orders.length };
  const listings = listAttributableListings(db, actor.sub);

  for (const order of orders) {
    const status = readText(order.status, 40);
    if (DEAD_ORDER_STATES.has(status)) continue;

    const orderId = readText(order.order_id, 64);
    const amountFen = amountFenOf(order);
    if (!orderId || amountFen < 1) {
      result.rejected += 1;
      continue;
    }

    const title = readText(order.item_title, 120);
    const itemId = readText(order.item_id, 80);
    const match = matchOrderToListing(
      {
        externalProductId: itemId,
        itemTitle: title,
      },
      listings,
    );
    const listingId = match.status === "matched" ? match.listingId : null;

    try {
      // 先登记商品，再记收入：订单里的 item_id 是「商品 ↔ 资产」的唯一键。
      // 只刷新标题，不动已有的资产关联。
      if (itemId) observeListingItem(db, actor.sub, itemId, title);
      addRevenueEntry(db, actor, {
        entryDate: dateKeyOf(order, today),
        amountFen,
        listingId,
        externalOrderId: orderId,
        xianyuItemId: itemId || null,
        note: orderSyncNote(title),
      });
      result.created += 1;
      result.createdOrders.push(orderId);
      if (match.status === "matched") result.attributed += 1;
      else if (match.status === "pending") result.pending += 1;
      else result.unmatched += 1;
    } catch (error) {
      if (error instanceof ConflictError) {
        result.duplicated += 1;
        continue;
      }
      result.rejected += 1;
    }
  }

  return result;
}
