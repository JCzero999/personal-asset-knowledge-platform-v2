import { and, desc, eq, inArray } from "drizzle-orm";

import { NotFoundError, ValidationError } from "@/domain/errors";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import {
  categories,
  listingAssetLinks,
  objects,
  revenueEntries,
} from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";
import {
  isScopePaused,
  readPlatformPause,
} from "@/server/services/platform-pause-service";

import { normalizeListingTitle, orderTitleFromNote } from "./order-mapping";
import { xianyuFetch, type XianyuAuth } from "./xianyu-auth";

/**
 * 闲鱼商品 ↔ 资产关联（ADR-097）。
 *
 * 口径：卖的就是资产。商品不做独立主数据，只把闲鱼 `item_id` 指到一个资产。
 * 商品列表有三个来源：本机工具在售（能读则读）、订单同步里出现过的商品、
 * 已有关联记录。读不到在售列表就降级，不报错、不编数。
 *
 * 归因链路：订单（revenue_entries.xianyu_item_id）→ 商品（listing_asset_links）
 * → 资产（objects.id）。没有关联的订单保持原状，不猜测。
 */

const MAX_ITEM_ID = 80;
const MAX_TITLE = 200;
const MAX_NOTE = 200;
const ORDER_SCAN_LIMIT = 200;
const ON_SALE_TIMEOUT_MS = 3000;

export interface OnSaleItem {
  itemId: string;
  title: string;
}

export interface OnSaleRead {
  ok: boolean;
  items: OnSaleItem[];
  reason: string | null;
}

export interface ListingAssetRow {
  xianyuItemId: string;
  title: string;
  assetObjectId: string | null;
  assetTitle: string | null;
  /** 分类 label；资产没有分类时为 null。 */
  assetCategory: string | null;
  note: string | null;
  /** 本机工具在售列表里出现过。 */
  onSale: boolean;
  /** 订单同步里出现过。 */
  seenInOrders: boolean;
  /** 已经关联到资产。 */
  linked: boolean;
  orderCount: number;
  amountFen: number;
}

export interface AssetAttributionTotal {
  assetObjectId: string;
  assetTitle: string;
  productCount: number;
  orderCount: number;
  amountFen: number;
}

export interface ListingAssetOverview {
  rows: ListingAssetRow[];
  /** 按资产汇总，只计已关联的商品与订单。 */
  assetTotals: AssetAttributionTotal[];
  onSale: {
    ok: boolean;
    reason: string | null;
  };
  /** 订单统计的扫描范围，避免页面把它当成全量。 */
  orderWindow: string;
}

export interface LinkListingInput {
  itemId: unknown;
  title: unknown;
  assetId: unknown;
  note?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") {
    throw new ValidationError(`${field} 格式不对`, { field });
  }
  const text = value.trim();
  if (!text) throw new ValidationError(`${field} 不能为空`, { field });
  if (text.length > max) throw new ValidationError(`${field} 太长`, { field, max });
  return text;
}

function readOptionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new ValidationError(`${field} 格式不对`, { field });
  }
  const text = value.trim();
  if (!text) return null;
  if (text.length > max) throw new ValidationError(`${field} 太长`, { field, max });
  return text;
}

function pickString(row: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function payloadItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!isRecord(payload)) return [];

  const data = payload.data;
  if (Array.isArray(data)) return data;
  if (isRecord(data)) {
    for (const key of ["items", "list", "records", "data"]) {
      const value = data[key];
      if (Array.isArray(value)) return value;
    }
  }
  for (const key of ["items", "list", "records"]) {
    const value = payload[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

/**
 * 只读本机闲鱼工具的在售商品列表。
 *
 * 用和订单同步同一套本机桥接配置；token 走 `xianyu-auth` 的运行时读取
 * （文件优先、env 兜底），401 时自动刷新并重试一次。
 * 没配、没起、token 失效或返回形状不认识时返回 `ok: false` 与原因，
 * 页面据此降级为「订单里出现过的商品 + 已关联记录」。
 */
export async function readOnSaleItems(options: {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  auth?: XianyuAuth;
  tokenFile?: string | null;
} = {}): Promise<OnSaleRead> {
  // 显式注入 env 的调用（单测）默认不读真实 token 文件，保持可复现。
  const tokenFile = options.tokenFile ?? (options.env ? null : undefined);
  const result = await xianyuFetch("/api/v1/items?page=1&page_size=100", {
    env: options.env,
    fetchImpl: options.fetchImpl,
    auth: options.auth,
    tokenFile,
    timeoutMs: ON_SALE_TIMEOUT_MS,
  });
  if (!result.ok) {
    return { ok: false, items: [], reason: result.error };
  }

  const response = result.response;
  if (!response.ok) {
    return {
      ok: false,
      items: [],
      reason:
        response.status === 401
          ? "本机工具未授权（token 失效或未登录）"
          : `本机工具返回 ${response.status}`,
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, items: [], reason: "本机工具返回的不是 JSON" };
  }

  // 工具统一业务响应：鉴权失败是 HTTP 200 + code 401，不能当成功空列表。
  if (isRecord(payload) && payload.success === false) {
    const code = Number(payload.code);
    return {
      ok: false,
      items: [],
      reason:
        code === 401
          ? "本机工具未授权（token 失效或未登录）"
          : typeof payload.message === "string" && payload.message
            ? payload.message
            : `本机工具返回业务错误 ${code}`,
    };
  }

  const seen = new Set<string>();
  const items: OnSaleItem[] = [];
  for (const raw of payloadItems(payload)) {
    if (!isRecord(raw)) continue;
    const itemId = pickString(raw, ["item_id", "xianyu_item_id", "id"]).slice(0, MAX_ITEM_ID);
    if (!itemId || seen.has(itemId)) continue;
    seen.add(itemId);
    const title =
      pickString(raw, ["item_title", "title", "title_text", "name"]).slice(0, MAX_TITLE) || itemId;
    items.push({ itemId, title });
  }

  return { ok: true, items, reason: null };
}

/**
 * 订单同步时登记「这个商品出现过」。
 * 只刷新标题与更新时间；已有资产关联不覆盖、不删除。
 */
export function observeListingItem(
  db: AppDatabase,
  ownerSub: string,
  itemId: string,
  title: string,
  now: Date = new Date(),
): void {
  const id = itemId.trim();
  if (!id || id.length > MAX_ITEM_ID) return;
  const nowIso = now.toISOString();
  const safeTitle = (title.trim() || id).slice(0, MAX_TITLE);

  db.insert(listingAssetLinks)
    .values({
      xianyuItemId: id,
      ownerSub,
      xianyuItemTitle: safeTitle,
      assetObjectId: null,
      note: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: listingAssetLinks.xianyuItemId,
      set: { xianyuItemTitle: safeTitle, updatedAt: nowIso },
      setWhere: eq(listingAssetLinks.ownerSub, ownerSub),
    })
    .run();
}

/**
 * 手动登记一个商品（在售列表与订单都读不到时的降级来源）。
 * 只要求商品 ID 与标题；登记后是未关联状态，再到页面选择资产。
 */
export function registerListingItem(
  db: AppDatabase,
  actor: ActorContext,
  input: { itemId: unknown; title: unknown },
  now: Date = new Date(),
): { itemId: string; title: string } {
  const itemId = readText(input.itemId, "itemId", MAX_ITEM_ID);
  const title = readText(input.title, "title", MAX_TITLE);
  observeListingItem(db, actor.sub, itemId, title, now);

  writeAudit(db, {
    actor,
    action: "delivery.listing_asset.observe",
    targetType: "listing_asset_link",
    targetId: itemId,
    detail: { manual: true },
    createdAt: now.toISOString(),
  });

  return { itemId, title };
}

function requireAsset(db: AppDatabase, ownerSub: string, assetId: string) {  const row = db
    .select({
      id: objects.id,
      type: objects.type,
      title: objects.title,
      deletedAt: objects.deletedAt,
      ownerSub: objects.ownerSub,
    })
    .from(objects)
    .where(eq(objects.id, assetId))
    .get();

  if (!row || row.ownerSub !== ownerSub || row.deletedAt !== null) {
    throw new NotFoundError("没有这个资产");
  }
  if (row.type !== "asset") {
    throw new ValidationError("只能关联资产，作品不行", { field: "assetId" });
  }
  return row;
}

/**
 * 关联（幂等 upsert）。商品不存在时新建一行；已关联到别的资产时改成新资产。
 * 只改这张关联表，不动资产、订单与收入。
 */
export function linkListingToAsset(
  db: AppDatabase,
  actor: ActorContext,
  input: LinkListingInput,
  now: Date = new Date(),
): ListingAssetRow {
  const itemId = readText(input.itemId, "itemId", MAX_ITEM_ID);
  const title = readText(input.title, "title", MAX_TITLE);
  const assetId = readText(input.assetId, "assetId", 64);
  const note = readOptionalText(input.note, "note", MAX_NOTE);
  const asset = requireAsset(db, actor.sub, assetId);
  const nowIso = now.toISOString();

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    const existing = database
      .select({ createdAt: listingAssetLinks.createdAt })
      .from(listingAssetLinks)
      .where(
        and(
          eq(listingAssetLinks.xianyuItemId, itemId),
          eq(listingAssetLinks.ownerSub, actor.sub),
        ),
      )
      .get();

    if (existing) {
      database
        .update(listingAssetLinks)
        .set({
          xianyuItemTitle: title,
          assetObjectId: assetId,
          note,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(listingAssetLinks.xianyuItemId, itemId),
            eq(listingAssetLinks.ownerSub, actor.sub),
          ),
        )
        .run();
    } else {
      database
        .insert(listingAssetLinks)
        .values({
          xianyuItemId: itemId,
          ownerSub: actor.sub,
          xianyuItemTitle: title,
          assetObjectId: assetId,
          note,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }

    writeAudit(database, {
      actor,
      action: "delivery.listing_asset.link",
      targetType: "listing_asset_link",
      targetId: itemId,
      detail: { assetObjectId: assetId },
      createdAt: nowIso,
    });
  });

  return {
    xianyuItemId: itemId,
    title,
    assetObjectId: assetId,
    assetTitle: asset.title,
    assetCategory: null,
    note,
    onSale: false,
    seenInOrders: false,
    linked: true,
    orderCount: 0,
    amountFen: 0,
  };
}

/** 解除关联：只清空资产列，商品记录保留（铁律：不删除数据）。 */
export function unlinkListing(
  db: AppDatabase,
  actor: ActorContext,
  itemIdRaw: unknown,
  note?: unknown,
  now: Date = new Date(),
): { itemId: string; unlinked: boolean } {
  const itemId = readText(itemIdRaw, "itemId", MAX_ITEM_ID);
  const noteText = readOptionalText(note, "note", MAX_NOTE);
  const nowIso = now.toISOString();

  const existing = db
    .select({ assetObjectId: listingAssetLinks.assetObjectId })
    .from(listingAssetLinks)
    .where(
      and(
        eq(listingAssetLinks.xianyuItemId, itemId),
        eq(listingAssetLinks.ownerSub, actor.sub),
      ),
    )
    .get();
  if (!existing) throw new NotFoundError("没有这个商品记录");

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(listingAssetLinks)
      .set({
        assetObjectId: null,
        ...(noteText === null ? {} : { note: noteText }),
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(listingAssetLinks.xianyuItemId, itemId),
          eq(listingAssetLinks.ownerSub, actor.sub),
        ),
      )
      .run();

    writeAudit(database, {
      actor,
      action: "delivery.listing_asset.unlink",
      targetType: "listing_asset_link",
      targetId: itemId,
      detail: { previousAssetObjectId: existing.assetObjectId },
      createdAt: nowIso,
    });
  });

  return { itemId, unlinked: true };
}

function titleIndex(rows: readonly ListingAssetRow[]): Map<string, string | null> {
  const index = new Map<string, string | null>();
  for (const row of rows) {
    const key = normalizeListingTitle(row.title);
    if (!key) continue;
    if (!index.has(key)) {
      index.set(key, row.xianyuItemId);
      continue;
    }
    // 同名商品超过一个时不按标题归因，避免把钱算错。
    if (index.get(key) !== row.xianyuItemId) index.set(key, null);
  }
  return index;
}

function settleOrderItems(
  db: AppDatabase,
  ownerSub: string,
  rows: ListingAssetRow[],
): Map<string, { count: number; amountFen: number }> {
  const entries = db
    .select({
      xianyuItemId: revenueEntries.xianyuItemId,
      note: revenueEntries.note,
      amountFen: revenueEntries.amountFen,
    })
    .from(revenueEntries)
    .where(and(eq(revenueEntries.ownerSub, ownerSub), eq(revenueEntries.source, "xianyu")))
    .orderBy(desc(revenueEntries.entryDate), desc(revenueEntries.createdAt))
    .limit(ORDER_SCAN_LIMIT)
    .all();

  const byId = new Map(rows.map((row) => [row.xianyuItemId, row]));
  const byTitle = titleIndex(rows);
  const stats = new Map<string, { count: number; amountFen: number }>();

  for (const entry of entries) {
    const directId = entry.xianyuItemId?.trim() ?? "";
    const title = orderTitleFromNote(entry.note);
    let itemId: string | null = null;
    if (directId) {
      // 有平台商品 ID 时以 ID 为准，不再退回标题匹配。
      itemId = directId;
    } else if (title) {
      itemId = byTitle.get(normalizeListingTitle(title)) ?? null;
    }

    if (!itemId) continue;

    if (!byId.has(itemId)) {
      // 有 item_id 但还没登记过（例如迁移前写入的订单）：补一条未关联记录。
      const fallbackTitle = (title || directId).slice(0, MAX_TITLE);
      const row: ListingAssetRow = {
        xianyuItemId: itemId,
        title: fallbackTitle,
        assetObjectId: null,
        assetTitle: null,
        assetCategory: null,
        note: null,
        onSale: false,
        seenInOrders: true,
        linked: false,
        orderCount: 0,
        amountFen: 0,
      };
      rows.push(row);
      byId.set(itemId, row);
      byTitle.set(normalizeListingTitle(fallbackTitle), itemId);
    }

    const row = byId.get(itemId)!;
    row.seenInOrders = true;
    const current = stats.get(itemId) ?? { count: 0, amountFen: 0 };
    current.count += 1;
    current.amountFen += entry.amountFen;
    stats.set(itemId, current);
  }

  return stats;
}

function attachAssetDetails(
  db: AppDatabase,
  ownerSub: string,
  rows: ListingAssetRow[],
): void {
  const assetIds = [...new Set(rows.map((row) => row.assetObjectId).filter(Boolean))] as string[];
  if (assetIds.length === 0) return;

  const assetRows = db
    .select({
      id: objects.id,
      title: objects.title,
      categoryCode: objects.categoryCode,
      ownerSub: objects.ownerSub,
      type: objects.type,
      deletedAt: objects.deletedAt,
    })
    .from(objects)
    .where(inArray(objects.id, assetIds))
    .all();

  const categoryCodes = [...new Set(assetRows.map((row) => row.categoryCode).filter(Boolean))] as string[];
  const categoryRows =
    categoryCodes.length === 0
      ? []
      : db
          .select({ code: categories.code, label: categories.label })
          .from(categories)
          .where(inArray(categories.code, categoryCodes))
          .all();
  const categoryLabels = new Map(categoryRows.map((row) => [row.code, row.label]));
  const assets = new Map(
    assetRows
      .filter(
        (row) =>
          row.ownerSub === ownerSub && row.type === "asset" && row.deletedAt === null,
      )
      .map((row) => [
        row.id,
        {
          title: row.title,
          category: row.categoryCode ? (categoryLabels.get(row.categoryCode) ?? row.categoryCode) : null,
        },
      ]),
  );

  for (const row of rows) {
    if (!row.assetObjectId) continue;
    const asset = assets.get(row.assetObjectId);
    row.assetTitle = asset?.title ?? null;
    row.assetCategory = asset?.category ?? null;
  }
}

function sortRows(rows: ListingAssetRow[]): void {
  rows.sort((left, right) => {
    if (left.linked !== right.linked) return left.linked ? -1 : 1;
    if (left.orderCount !== right.orderCount) return right.orderCount - left.orderCount;
    if (left.onSale !== right.onSale) return left.onSale ? -1 : 1;
    return left.title.localeCompare(right.title, "zh-CN");
  });
}

/**
 * 商品列表 = 在售（能读则读）∪ 订单里出现过的商品 ∪ 已关联记录。
 * 只读，不写库。
 */
export function listListingAssetOverview(
  db: AppDatabase,
  ownerSub: string,
  options: { onSaleItems?: readonly OnSaleItem[]; onSaleReason?: string | null } = {},
): ListingAssetOverview {
  const links = db
    .select()
    .from(listingAssetLinks)
    .where(eq(listingAssetLinks.ownerSub, ownerSub))
    .all();

  const rows: ListingAssetRow[] = links.map((row) => ({
    xianyuItemId: row.xianyuItemId,
    title: row.xianyuItemTitle,
    assetObjectId: row.assetObjectId,
    assetTitle: null,
    assetCategory: null,
    note: row.note,
    onSale: false,
    seenInOrders: false,
    linked: row.assetObjectId !== null,
    orderCount: 0,
    amountFen: 0,
  }));
  const byId = new Map(rows.map((row) => [row.xianyuItemId, row]));

  for (const item of options.onSaleItems ?? []) {
    const existing = byId.get(item.itemId);
    if (existing) {
      existing.onSale = true;
      if (item.title.trim()) existing.title = item.title;
      continue;
    }
    const row: ListingAssetRow = {
      xianyuItemId: item.itemId,
      title: item.title,
      assetObjectId: null,
      assetTitle: null,
      assetCategory: null,
      note: null,
      onSale: true,
      seenInOrders: false,
      linked: false,
      orderCount: 0,
      amountFen: 0,
    };
    rows.push(row);
    byId.set(item.itemId, row);
  }

  const stats = settleOrderItems(db, ownerSub, rows);
  for (const [itemId, value] of stats) {
    const row = byId.get(itemId);
    if (!row) continue;
    row.orderCount = value.count;
    row.amountFen = value.amountFen;
  }

  attachAssetDetails(db, ownerSub, rows);
  sortRows(rows);

  const totals = new Map<string, AssetAttributionTotal>();
  for (const row of rows) {
    if (!row.assetObjectId || !row.assetTitle) continue;
    const current =
      totals.get(row.assetObjectId) ??
      {
        assetObjectId: row.assetObjectId,
        assetTitle: row.assetTitle,
        productCount: 0,
        orderCount: 0,
        amountFen: 0,
      };
    current.productCount += 1;
    current.orderCount += row.orderCount;
    current.amountFen += row.amountFen;
    totals.set(row.assetObjectId, current);
  }

  return {
    rows,
    assetTotals: [...totals.values()].sort(
      (left, right) =>
        right.amountFen - left.amountFen || right.orderCount - left.orderCount,
    ),
    onSale: { ok: options.onSaleReason == null, reason: options.onSaleReason ?? null },
    orderWindow: `最近 ${ORDER_SCAN_LIMIT} 笔闲鱼订单`,
  };
}

/** 页面与 GET 接口共用：先只读在售列表，再合并本地商品与订单。 */
export async function fetchListingAssetOverview(
  db: AppDatabase,
  ownerSub: string,
  options: {
    fetchImpl?: typeof fetch;
    env?: Record<string, string | undefined>;
    auth?: XianyuAuth;
    tokenFile?: string | null;
    /**
     * 平台自动化暂停时由调用方传 true（ADR-124）：不读本机闲鱼工具，
     * 只用订单里出现过的商品与已关联记录降级展示。
     */
    skipPlatform?: boolean;
    skipPlatformReason?: string;
  } = {},
): Promise<ListingAssetOverview> {
  // 闲鱼范围永久暂停（ADR-125）：调用方没有明确传 skipPlatform 时也直接降级，
  // 不读本机闲鱼工具，只用订单里出现过的商品与已关联记录。
  const skipPlatform =
    options.skipPlatform ?? isScopePaused(readPlatformPause(db), "xianyu");
  if (skipPlatform) {
    return listListingAssetOverview(db, ownerSub, {
      onSaleItems: [],
      onSaleReason: options.skipPlatformReason ?? "闲鱼已永久停用，未读取在售列表",
    });
  }
  const onSale = await readOnSaleItems({
    fetchImpl: options.fetchImpl,
    env: options.env,
    auth: options.auth,
    tokenFile: options.tokenFile,
  });
  return listListingAssetOverview(db, ownerSub, {
    onSaleItems: onSale.items,
    onSaleReason: onSale.ok ? null : (onSale.reason ?? "在售列表不可用"),
  });
}
