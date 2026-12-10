import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";

import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import type { CommerceListingView, ListingState } from "@/lib/commerce";
import { GENERATED_PACK_MARKER } from "@/lib/generated-pack";
import { sanitizeOutboundText } from "@/lib/outbound-sanitizer";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { commerceListings, generatedPacks } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { getGeneratedPack } from "./pack-service";
import {
  createAndPublishXianyuProduct,
  readXianyuConfig,
  type XianyuConfigRead,
  type XianyuEnvSource,
} from "./xianyu-butler";

/**
 * 闲鱼上架与交付链接（ADR-056）。
 *
 * 上架只走闲管家开放平台的官方接口；配置不完整时记 `skipped`，不猜默认值。
 * 官方没有无物流的自动发货接口，因此交付由「稳定下载链接 + 管家侧自动发货消息」完成。
 */

const LIST_LIMIT = 100;
const MIN_PRICE_FEN = 1;
const MAX_PRICE_FEN = 5_000_000;

function appUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

export function deliveryUrlFor(token: string): string {
  return `${appUrl()}/api/commerce/delivery/${encodeURIComponent(token)}`;
}

function toView(row: typeof commerceListings.$inferSelect): CommerceListingView {
  return {
    id: row.id,
    packId: row.packId,
    packTitle: row.packTitle,
    priceFen: row.priceFen,
    provider: "xianyu_butler",
    state: row.state as ListingState,
    externalProductId: row.externalProductId,
    deliveryToken: row.deliveryToken,
    deliveryUrl: deliveryUrlFor(row.deliveryToken),
    lastError: row.lastError,
    listedAt: row.listedAt,
    createdAt: row.createdAt,
  };
}

export function parseListingPriceFen(raw: unknown): number {
  const value = typeof raw === "string" ? Number(raw) : raw;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < MIN_PRICE_FEN ||
    value > MAX_PRICE_FEN
  ) {
    throw new ValidationError("价格必须是 0.01–50000 元之间的整数分", {
      field: "priceFen",
      min: MIN_PRICE_FEN,
      max: MAX_PRICE_FEN,
    });
  }
  return value;
}

export function listCommerceListings(
  db: AppDatabase,
  ownerSub: string,
  limit = LIST_LIMIT,
): CommerceListingView[] {
  return db
    .select()
    .from(commerceListings)
    .where(eq(commerceListings.ownerSub, ownerSub))
    .orderBy(desc(commerceListings.createdAt), desc(commerceListings.id))
    .limit(Math.max(1, Math.min(limit, LIST_LIMIT)))
    .all()
    .map(toView);
}

export function listListingsForPack(
  db: AppDatabase,
  ownerSub: string,
  packId: string,
): CommerceListingView[] {
  return db
    .select()
    .from(commerceListings)
    .where(and(eq(commerceListings.ownerSub, ownerSub), eq(commerceListings.packId, packId)))
    .orderBy(desc(commerceListings.createdAt), desc(commerceListings.id))
    .all()
    .map(toView);
}

function skippedReason(read: XianyuConfigRead): string {
  return `未配置闲管家官方接口：${read.missing.join("、")}`;
}

export interface StartListingOptions {
  env?: XianyuEnvSource;
  fetchImpl?: typeof fetch;
  now?: Date;
}

/**
 * 把一份生成知识包上架到闲鱼。
 *
 * 顺序：先写一条 `creating` 记录（并发第二次会被活跃唯一索引挡住），
 * 再调用官方接口；成功改 `listed`，失败改 `failed` 并保留原因。
 * 配置不完整时只写 `skipped`，不发起任何网络请求。
 */
export async function startXianyuListing(
  db: AppDatabase,
  actor: ActorContext,
  packId: string,
  priceFenRaw: unknown,
  options: StartListingOptions = {},
): Promise<CommerceListingView> {
  const priceFen = parseListingPriceFen(priceFenRaw);
  const pack = getGeneratedPack(db, actor.sub, packId);
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();

  const active = db
    .select({ id: commerceListings.id })
    .from(commerceListings)
    .where(
      and(
        eq(commerceListings.packId, packId),
        inArray(commerceListings.state, ["creating", "listed"]),
      ),
    )
    .get();
  if (active) {
    throw new ConflictError("这份知识包已经在上架或已上架，不用重复提交");
  }

  const read = readXianyuConfig(options.env);
  const id = ulid();
  const deliveryToken = randomBytes(24).toString("base64url");

  if (read.missing.length > 0) {
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      database
        .insert(commerceListings)
        .values({
          id,
          ownerSub: actor.sub,
          packId,
          packTitle: pack.title.slice(0, 60),
          priceFen,
          provider: "xianyu_butler",
          state: "skipped",
          deliveryToken,
          lastError: skippedReason(read).slice(0, 500),
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      writeAudit(database, {
        actor,
        action: "commerce.listing.skip",
        targetType: "commerce_listing",
        targetId: id,
        detail: { packId, missing: read.missing },
        createdAt: nowIso,
      });
    });

    return getListing(db, actor.sub, id);
  }

  db.insert(commerceListings)
    .values({
      id,
      ownerSub: actor.sub,
      packId,
      packTitle: pack.title.slice(0, 60),
      priceFen,
      provider: "xianyu_butler",
      state: "creating",
      deliveryToken,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();

  // 上架描述与标题也走统一出站过滤；命中时记审计，不静默删内容。
  const outboundTitle = sanitizeOutboundText(pack.title);
  const outboundSummary = sanitizeOutboundText(pack.summary);
  if (outboundTitle.removedChars + outboundSummary.removedChars > 0) {
    writeAudit(db, {
      actor,
      action: "commerce.listing.sanitized",
      targetType: "commerce_listing",
      targetId: id,
      detail: {
        packId,
        removedChars: outboundTitle.removedChars + outboundSummary.removedChars,
        categories: [
          ...new Set([...outboundTitle.categories, ...outboundSummary.categories]),
        ],
        fields: {
          title: outboundTitle.removedChars,
          summary: outboundSummary.removedChars,
        },
      },
      createdAt: nowIso,
    });
  }

  const result = await createAndPublishXianyuProduct(
    read.config,
    {
      packId: pack.id,
      title: outboundTitle.text,
      summary: outboundSummary.text,
      generatedMarker: GENERATED_PACK_MARKER,
      priceFen,
    },
    options.fetchImpl ?? fetch,
  );

  const finishedAt = (options.now ?? new Date()).toISOString();
  if (result.ok) {
    db.update(commerceListings)
      .set({
        state: "listed",
        externalProductId: result.productId,
        listedAt: finishedAt,
        lastError: null,
        updatedAt: finishedAt,
      })
      .where(eq(commerceListings.id, id))
      .run();
  } else {
    db.update(commerceListings)
      .set({
        state: "failed",
        externalProductId: result.productId,
        lastError: result.reason.slice(0, 500),
        updatedAt: finishedAt,
      })
      .where(eq(commerceListings.id, id))
      .run();
  }

  writeAudit(db, {
    actor,
    action: result.ok ? "commerce.listing.publish" : "commerce.listing.fail",
    targetType: "commerce_listing",
    targetId: id,
    detail: result.ok ? { packId, productId: result.productId } : { packId, reason: result.reason },
    createdAt: finishedAt,
  });

  return getListing(db, actor.sub, id);
}

export function getListing(db: AppDatabase, ownerSub: string, id: string): CommerceListingView {
  const row = db
    .select()
    .from(commerceListings)
    .where(and(eq(commerceListings.id, id), eq(commerceListings.ownerSub, ownerSub)))
    .get();
  if (!row) throw new NotFoundError("没有这条上架记录");
  return toView(row);
}

export interface DeliveryPack {
  listingId: string;
  packId: string;
  packTitle: string;
  bodyMarkdown: string;
  state: ListingState;
}

/**
 * 公开下载链接的解析。只放行已上架或已下架的记录：
 * 未配置、失败、创建中的记录不暴露任何正文。
 */
export function resolveDeliveryPack(db: AppDatabase, token: string): DeliveryPack | null {
  const row = db
    .select({
      listingId: commerceListings.id,
      packId: commerceListings.packId,
      packTitle: commerceListings.packTitle,
      state: commerceListings.state,
      bodyMarkdown: generatedPacks.bodyMarkdown,
    })
    .from(commerceListings)
    .innerJoin(generatedPacks, eq(commerceListings.packId, generatedPacks.id))
    .where(
      and(
        eq(commerceListings.deliveryToken, token),
        inArray(commerceListings.state, ["listed", "delisted"]),
      ),
    )
    .get();

  if (!row) return null;
  return {
    listingId: row.listingId,
    packId: row.packId,
    packTitle: row.packTitle,
    bodyMarkdown: row.bodyMarkdown,
    state: row.state as ListingState,
  };
}
