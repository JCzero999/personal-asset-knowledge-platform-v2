import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createObject } from "../../src/modules/asset/logic/object-service";
import {
  linkListingToAsset,
  listListingAssetOverview,
  observeListingItem,
  readOnSaleItems,
  registerListingItem,
  unlinkListing,
} from "../../src/modules/delivery";
import { syncOrders } from "../../src/modules/delivery/logic/order-sync";
import { addRevenueEntry, listRevenueEntries } from "../../src/modules/studio/logic/revenue-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { listingAssetLinks } from "../../src/server/db/schema";
import { setPlatformPause } from "../../src/server/services/platform-pause-service";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

function order(overrides: Record<string, unknown> = {}) {
  return {
    order_id: "ORDER-1",
    status: "已完成",
    amount: "8",
    placed_at: "2026-12-08 09:10:00",
    item_id: "ITEM-1",
    item_title: "简历模板",
    ...overrides,
  };
}

async function seedAsset(handle: DatabaseHandle, title: string): Promise<string> {
  const asset = await createObject(handle.db, actor, {
    type: "asset",
    library: "external",
    title,
    description: "测试资产",
  });
  return asset.id;
}

describe("闲鱼商品 ↔ 资产", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    // 这里测订单回写与商品关联，单独放开闲鱼范围（ADR-125 默认暂停）。
    setPlatformPause(handle.db, {
      active: false,
      reason: "listing-assets 单测",
      by: "tester",
      scope: "xianyu",
    });
  });

  afterEach(() => {
    handle.close();
  });

  it("在售列表读不到时明确降级，不编商品", async () => {
    const missing = await readOnSaleItems({ env: {} });
    expect(missing.ok).toBe(false);
    expect(missing.items).toHaveLength(0);
    expect(missing.reason).toContain("XIANYU_BRIDGE");

    const unauthorized = await readOnSaleItems({
      env: { XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000", XIANYU_BRIDGE_TOKEN: "t" },
      fetchImpl: async () => new Response("{}", { status: 401 }),
    });
    expect(unauthorized.ok).toBe(false);
    expect(unauthorized.reason).toContain("未授权");

    const businessUnauthorized = await readOnSaleItems({
      env: { XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000", XIANYU_BRIDGE_TOKEN: "t" },
      fetchImpl: async () =>
        Response.json({
          success: false,
          code: 401,
          message: "Could not validate credentials",
          data: null,
        }),
    });
    expect(businessUnauthorized.ok).toBe(false);
    expect(businessUnauthorized.reason).toContain("未授权");

    const okRead = await readOnSaleItems({
      env: { XIANYU_BRIDGE_BASE_URL: "http://127.0.0.1:9000", XIANYU_BRIDGE_TOKEN: "t" },
      fetchImpl: async () =>
        Response.json({
          success: true,
          data: {
            items: [
              { item_id: "ITEM-A", title: "简历模板" },
              { item_id: "ITEM-B", item_title: "Excel 模板" },
              { item_id: "ITEM-A", title: "重复商品" },
            ],
          },
        }),
    });
    expect(okRead.ok).toBe(true);
    expect(okRead.items).toEqual([
      { itemId: "ITEM-A", title: "简历模板" },
      { itemId: "ITEM-B", title: "Excel 模板" },
    ]);
  });

  it("订单同步记下 item_id，并登记为未关联商品", async () => {
    const result = await syncOrders(handle.db, actor, {
      fetchOrders: async () => [order()],
      today: "2026-12-08",
    });
    expect(result.created).toBe(1);

    const entry = listRevenueEntries(handle.db, actor.sub)[0];
    expect(entry?.xianyuItemId).toBe("ITEM-1");

    const overview = listListingAssetOverview(handle.db, actor.sub);
    expect(overview.rows).toHaveLength(1);
    expect(overview.rows[0]).toMatchObject({
      xianyuItemId: "ITEM-1",
      title: "简历模板",
      linked: false,
      seenInOrders: true,
      orderCount: 1,
      amountFen: 800,
    });
  });

  it("关联幂等、可改挂资产；解除只清空资产列不删记录", async () => {
    const firstAsset = await seedAsset(handle, "简历模板");
    const secondAsset = await seedAsset(handle, "简历模板进阶");
    observeListingItem(handle.db, actor.sub, "ITEM-1", "简历模板");

    const first = linkListingToAsset(handle.db, actor, {
      itemId: "ITEM-1",
      title: "简历模板",
      assetId: firstAsset,
    });
    expect(first.linked).toBe(true);

    const rowsBefore = handle.db.select().from(listingAssetLinks).all();
    expect(rowsBefore).toHaveLength(1);
    expect(rowsBefore[0]?.assetObjectId).not.toBeNull();

    const moved = linkListingToAsset(handle.db, actor, {
      itemId: "ITEM-1",
      title: "简历模板（改名）",
      assetId: secondAsset,
    });
    expect(moved.assetObjectId).toBe(secondAsset);

    const rowsAfter = handle.db.select().from(listingAssetLinks).all();
    expect(rowsAfter).toHaveLength(1);
    expect(rowsAfter[0]?.xianyuItemTitle).toBe("简历模板（改名）");

    unlinkListing(handle.db, actor, "ITEM-1");
    const rowsUnlinked = handle.db.select().from(listingAssetLinks).all();
    expect(rowsUnlinked).toHaveLength(1);
    expect(rowsUnlinked[0]?.assetObjectId).toBeNull();
  });

  it("订单按商品归到资产；未关联与无 item_id 的历史订单不猜", async () => {
    const assetId = await seedAsset(handle, "简历模板");
    observeListingItem(handle.db, actor.sub, "ITEM-1", "简历模板");
    linkListingToAsset(handle.db, actor, {
      itemId: "ITEM-1",
      title: "简历模板",
      assetId,
    });

    await syncOrders(handle.db, actor, {
      fetchOrders: async () => [
        order({ order_id: "ORDER-A", amount: "8" }),
        order({ order_id: "ORDER-B", amount: "12" }),
        order({ order_id: "ORDER-C", amount: "12", item_id: "ITEM-2", item_title: "完全无关" }),
      ],
      today: "2026-12-08",
    });

    // 历史同步记录只有标题、没有 item_id；标题完全一致时也算同一商品。
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-08",
      amountFen: 500,
      externalOrderId: "ORDER-LEGACY",
      note: "简历模板（本机工具同步）",
    });

    const overview = listListingAssetOverview(handle.db, actor.sub);
    const linkedRow = overview.rows.find((row) => row.xianyuItemId === "ITEM-1");
    expect(linkedRow).toMatchObject({
      assetObjectId: assetId,
      assetTitle: "简历模板",
      orderCount: 3,
      amountFen: 2500,
    });

    const unrelated = overview.rows.find((row) => row.xianyuItemId === "ITEM-2");
    expect(unrelated).toMatchObject({ linked: false, orderCount: 1, amountFen: 1200 });

    expect(overview.assetTotals).toEqual([
      {
        assetObjectId: assetId,
        assetTitle: "简历模板",
        productCount: 1,
        orderCount: 3,
        amountFen: 2500,
      },
    ]);
  });

  it("手动登记商品 ID 与标题后可关联", async () => {
    const assetId = await seedAsset(handle, "手动商品对应的资产");
    const result = registerListingItem(handle.db, actor, {
      itemId: "ITEM-MANUAL",
      title: "手动登记的商品",
    });
    expect(result).toEqual({ itemId: "ITEM-MANUAL", title: "手动登记的商品" });

    const rows = listListingAssetOverview(handle.db, actor.sub).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      xianyuItemId: "ITEM-MANUAL",
      linked: false,
      seenInOrders: false,
    });

    linkListingToAsset(handle.db, actor, {
      itemId: "ITEM-MANUAL",
      title: "手动登记的商品",
      assetId,
    });
    expect(listListingAssetOverview(handle.db, actor.sub).assetTotals[0]?.assetObjectId).toBe(
      assetId,
    );
  });

  it("只能关联资产，作品会报错", async () => {
    const work = await createObject(handle.db, actor, {
      type: "work",
      library: "external",
      title: "一篇作品",
      category: "article",
    });

    expect(() =>
      linkListingToAsset(handle.db, actor, {
        itemId: "ITEM-1",
        title: "简历模板",
        assetId: work.id,
      }),
    ).toThrow("只能关联资产");
  });
});
