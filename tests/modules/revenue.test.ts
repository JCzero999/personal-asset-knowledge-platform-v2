import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { salesFeedback } from "../../src/lib/sales-feedback";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand/logic/demand-service";
import { generateKnowledgePack } from "../../src/modules/studio/logic/generation";
import { startXianyuListing } from "../../src/modules/studio/logic/listing-service";
import {
  addRevenueEntry,
  revenueSummary,
  salesForPack,
} from "../../src/modules/studio/logic/revenue-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const modelOutput = JSON.stringify({
  title: "把零散笔记整理成可复用资料",
  summary: "先按问题归档，再给每条笔记补一句结论。",
  audience: "笔记很多的人。",
  keyPoints: ["先按问题归档", "每条笔记补一句结论"],
  steps: ["列出笔记", "按问题重命名"],
  checklist: ["能搜到", "不重复"],
  cautions: [],
  evidenceIds: [],
});

const fullEnv = {
  XIANYU_BUTLER_APP_ID: "app-id",
  XIANYU_BUTLER_APP_SECRET: "app-secret",
  XIANYU_BUTLER_MCH_ID: "mch-id",
  XIANYU_BUTLER_MCH_SECRET: "mch-secret",
  XIANYU_BUTLER_USER_NAME: "shop-name",
  XIANYU_BUTLER_CHANNEL_CAT_ID: "cat-hash",
  XIANYU_BUTLER_IMAGE_URLS: "https://example.com/cover.jpg",
  XIANYU_BUTLER_PROVINCE: "110000",
  XIANYU_BUTLER_CITY: "110100",
  XIANYU_BUTLER_DISTRICT: "110101",
};

describe("收入与销售反馈", () => {
  let handle: DatabaseHandle;
  let listingId: string;
  let packId: string;

  beforeAll(async () => {
    handle = openDatabase({ file: ":memory:" });
    const topic = createManualDemandTopic(handle.db, actor, { topicText: "笔记怎么整理" });
    reviewDemandTopic(handle.db, actor, topic.id, { status: "approved" });
    const pack = await generateKnowledgePack(handle.db, actor, topic.id, {
      chat: async () => modelOutput,
      model: "test-model",
    });
    packId = pack.id;

    const listing = await startXianyuListing(handle.db, actor, pack.id, 800, {
      env: fullEnv,
      fetchImpl: (async (url: string) =>
        String(url).includes("/product/create")
          ? Response.json({ code: 0, data: { product_id: "p1" } })
          : Response.json({ code: 0, data: {} })) as unknown as typeof fetch,
    });
    listingId = listing.id;
  });

  afterAll(() => {
    handle.close();
  });

  it("记一笔收入后，今日、累计和每日汇总都对得上", () => {
    const now = new Date(2026, 11, 5, 10, 0, 0);
    addRevenueEntry(
      handle.db,
      actor,
      {
        entryDate: "2026-12-05",
        amountFen: 800,
        listingId,
        externalOrderId: "ORDER-1",
      },
      now,
    );
    addRevenueEntry(
      handle.db,
      actor,
      { entryDate: "2026-12-04", amountFen: 1600 },
      now,
    );

    const summary = revenueSummary(handle.db, actor.sub, now);
    expect(summary.todayFen).toBe(800);
    expect(summary.last7Fen).toBe(2400);
    expect(summary.totalFen).toBe(2400);
    expect(summary.entryCount).toBe(2);
    expect(summary.days.at(-1)).toEqual({ date: "2026-12-05", amountFen: 800 });
    expect(summary.days.at(-2)).toEqual({ date: "2026-12-04", amountFen: 1600 });
  });

  it("同一个订单号不能重复入账", () => {
    expect(() =>
      addRevenueEntry(handle.db, actor, {
        amountFen: 800,
        externalOrderId: "ORDER-1",
      }),
    ).toThrow(/已经记过/);
  });

  it("关联上架记录的收入会算进这份知识包", () => {
    const sales = salesForPack(handle.db, actor.sub, packId, "2026-11-06");
    expect(sales.count).toBe(1);
    expect(sales.amountFen).toBe(800);
  });

  it("金额和日期不合法时不写库", () => {
    expect(() => addRevenueEntry(handle.db, actor, { amountFen: 0 })).toThrow(/金额/);
    expect(() =>
      addRevenueEntry(handle.db, actor, { amountFen: 800, entryDate: "2026-02-30" }),
    ).toThrow(/日期/);
  });

  it("销售反馈是独立维度：没卖出不等于内容不合格", () => {
    expect(salesFeedback({ listed: false, listingAgeDays: null, soldCount: 0, revenueFen: 0 })).toMatchObject({
      score: null,
      label: "未上架",
    });

    const observe = salesFeedback({ listed: true, listingAgeDays: 5, soldCount: 0, revenueFen: 0 });
    expect(observe.label).toBe("观察中");
    expect(observe.note).toContain("先别急着下结论");

    const stale = salesFeedback({ listed: true, listingAgeDays: 40, soldCount: 0, revenueFen: 0 });
    expect(stale.label).toBe("卖不动");
    expect(stale.suggestion).toBe("consider_archive");
    expect(stale.note).toContain("不说明内容不合格");

    expect(
      salesFeedback({ listed: true, listingAgeDays: 30, soldCount: 12, revenueFen: 9600 }),
    ).toMatchObject({ score: 5, label: "热卖" });
  });
});
