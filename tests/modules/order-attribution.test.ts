import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  backfillOrderAttribution,
  orderAttributionOverview,
  syncOrders,
} from "../../src/modules/delivery";
import { addRevenueEntry, listRevenueEntries } from "../../src/modules/studio/logic/revenue-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { setPlatformPause } from "../../src/server/services/platform-pause-service";
import {
  commerceListings,
  demandTopics,
  generatedPacks,
} from "../../src/server/db/schema";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const NOW = "2026-12-07T00:00:00.000Z";

function seedListing(
  handle: DatabaseHandle,
  input: {
    id: string;
    title: string;
    externalProductId?: string | null;
    state?: "listed" | "delisted";
  },
): void {
  const suffix = input.id;
  handle.db
    .insert(demandTopics)
    .values({
      id: `topic-${suffix}`,
      topicText: "简历怎么写",
      channel: "manual",
      status: "approved",
      collectedAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  handle.db
    .insert(generatedPacks)
    .values({
      id: `pack-${suffix}`,
      ownerSub: actor.sub,
      demandTopicId: `topic-${suffix}`,
      topicText: "简历怎么写",
      title: input.title.slice(0, 60),
      summary: "测试用知识包",
      bodyMarkdown: "# 测试",
      evidence: "[]",
      model: "test-model",
      generatedAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
  handle.db
    .insert(commerceListings)
    .values({
      id: input.id,
      ownerSub: actor.sub,
      packId: `pack-${suffix}`,
      packTitle: input.title.slice(0, 60),
      priceFen: 199,
      provider: "xianyu_butler",
      state: input.state ?? "listed",
      externalProductId: input.externalProductId ?? null,
      deliveryToken: `${suffix}-delivery-token-1234567890`,
      createdAt: NOW,
      updatedAt: NOW,
    })
    .run();
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    order_id: "ORDER-1",
    status: "已完成",
    amount: "1.99",
    placed_at: "2026-12-07 09:10:00",
    item_title: "简历模板",
    ...overrides,
  };
}

function entryWithOrderId(handle: DatabaseHandle, orderId: string) {
  return listRevenueEntries(handle.db, actor.sub).find(
    (entry) => entry.externalOrderId === orderId,
  );
}

describe("订单归因回填", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    // 这里测订单归因本身，单独放开闲鱼范围（ADR-125 默认暂停）。
    setPlatformPause(handle.db, {
      active: false,
      reason: "order-attribution 单测",
      by: "tester",
      scope: "xianyu",
    });
  });

  afterEach(() => {
    handle.close();
  });

  it("订单同步后按商品 ID 自动回填 listingId", async () => {
    seedListing(handle, {
      id: "listing-resume",
      title: "简历模板",
      externalProductId: "ITEM-1",
    });

    const result = await syncOrders(handle.db, actor, {
      fetchOrders: async () => [
        order({ order_id: "ORDER-AUTO-1", item_id: "ITEM-1", item_title: "标题改了也没关系" }),
      ],
      today: "2026-12-07",
    });

    expect(result.created).toBe(1);
    expect(result.attributed).toBe(1);
    expect(entryWithOrderId(handle, "ORDER-AUTO-1")?.listingId).toBe("listing-resume");
  });

  it("订单同步后按标题精确匹配，命中不了就记 pending / unmatched", async () => {
    seedListing(handle, { id: "listing-exact", title: "知识包模板" });
    seedListing(handle, { id: "listing-multi-a", title: "简历模板大全基础版" });
    seedListing(handle, { id: "listing-multi-b", title: "简历模板大全进阶版" });

    const result = await syncOrders(handle.db, actor, {
      fetchOrders: async () => [
        order({ order_id: "ORDER-EXACT", item_title: " 知识包模板 " }),
        order({ order_id: "ORDER-PENDING", item_title: "简历模板大全" }),
        order({ order_id: "ORDER-NONE", item_title: "完全无关的商品" }),
      ],
      today: "2026-12-07",
    });

    expect(result.attributed).toBe(1);
    expect(result.pending).toBe(1);
    expect(result.unmatched).toBe(1);
    expect(entryWithOrderId(handle, "ORDER-EXACT")?.listingId).toBe("listing-exact");
    expect(entryWithOrderId(handle, "ORDER-PENDING")?.listingId).toBeNull();
    expect(entryWithOrderId(handle, "ORDER-NONE")?.listingId).toBeNull();
  });

  it("dry-run 只汇总不写库；--apply 时才回填", () => {
    seedListing(handle, { id: "listing-resume", title: "简历模板" });
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      externalOrderId: "ORDER-HISTORY",
      note: "简历模板（本机工具同步）",
    });

    const dryRun = backfillOrderAttribution(handle.db, actor, { dryRun: true });
    expect(dryRun.scanned).toBe(1);
    expect(dryRun.matched).toBe(1);
    expect(dryRun.newlyAttributed).toBe(0);
    expect(entryWithOrderId(handle, "ORDER-HISTORY")?.listingId).toBeNull();

    const applied = backfillOrderAttribution(handle.db, actor, { dryRun: false });
    expect(applied.matched).toBe(1);
    expect(applied.newlyAttributed).toBe(1);
    expect(entryWithOrderId(handle, "ORDER-HISTORY")?.listingId).toBe("listing-resume");
  });

  it("已有 listingId 的订单不覆盖", () => {
    seedListing(handle, { id: "listing-old", title: "旧知识包" });
    seedListing(handle, { id: "listing-resume", title: "简历模板" });
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      listingId: "listing-old",
      externalOrderId: "ORDER-KEEP",
      note: "简历模板（本机工具同步）",
    });

    const run = backfillOrderAttribution(handle.db, actor, { dryRun: false });
    expect(run.scanned).toBe(0);
    expect(run.alreadyAttributed).toBe(1);
    expect(run.newlyAttributed).toBe(0);
    expect(entryWithOrderId(handle, "ORDER-KEEP")?.listingId).toBe("listing-old");
  });

  it("命中多条或低置信时进待确认，不写库", () => {
    seedListing(handle, { id: "listing-multi-a", title: "简历模板大全基础版" });
    seedListing(handle, { id: "listing-multi-b", title: "简历模板大全进阶版" });
    seedListing(handle, { id: "listing-low", title: "把零散笔记做成可卖的知识包" });
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      externalOrderId: "ORDER-MULTI",
      note: "简历模板大全（本机工具同步）",
    });
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      externalOrderId: "ORDER-LOW",
      note: "知识包（本机工具同步）",
    });

    const run = backfillOrderAttribution(handle.db, actor, { dryRun: false });
    expect(run.pending).toBe(2);
    expect(run.newlyAttributed).toBe(0);
    expect(entryWithOrderId(handle, "ORDER-MULTI")?.listingId).toBeNull();
    expect(entryWithOrderId(handle, "ORDER-LOW")?.listingId).toBeNull();
    expect(run.pendingItems.map((item) => item.reason).sort()).toEqual([
      "low_confidence",
      "multiple_candidates",
    ]);
  });

  it("页面概览能区分已归因 / 待确认 / 未匹配 / 手工记账", () => {
    seedListing(handle, { id: "listing-resume", title: "简历模板" });
    seedListing(handle, { id: "listing-multi-a", title: "简历模板大全基础版" });
    seedListing(handle, { id: "listing-multi-b", title: "简历模板大全进阶版" });

    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      listingId: "listing-resume",
      externalOrderId: "ORDER-DONE",
      note: "简历模板（本机工具同步）",
    });
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      externalOrderId: "ORDER-PENDING",
      note: "简历模板大全（本机工具同步）",
    });
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      externalOrderId: "ORDER-UNMATCHED",
      note: "完全无关的商品（本机工具同步）",
    });
    addRevenueEntry(handle.db, actor, {
      entryDate: "2026-12-07",
      amountFen: 199,
      note: "手工记一笔",
    });

    const overview = orderAttributionOverview(handle.db, actor.sub);
    expect(overview.attributed).toBe(1);
    expect(overview.pending).toBe(1);
    expect(overview.unmatched).toBe(1);
    expect(overview.manual).toBe(1);
    expect(overview.pendingItems[0]?.reason).toBe("multiple_candidates");
    expect(overview.unmatchedItems[0]?.reason).toBe("no_candidates");
  });
});
