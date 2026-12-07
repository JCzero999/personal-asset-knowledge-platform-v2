import { describe, expect, it } from "vitest";

import {
  MIN_CONTAINMENT_TITLE_LENGTH,
  matchOrderToListing,
  normalizeListingTitle,
  orderSyncNote,
  orderTitleFromNote,
  type ListingCandidate,
} from "../../src/modules/delivery/logic/order-mapping";

const listings: ListingCandidate[] = [
  {
    id: "listing-resume",
    title: "应届生转行简历初筛通过法",
    externalProductId: "1104705330063",
  },
  {
    id: "listing-virtual",
    title: "虚拟资料副业：7步把笔记做成能卖的知识包",
    externalProductId: null,
  },
  {
    id: "listing-excel",
    title: "Excel常用表格模板搭建与省时函数指南",
    externalProductId: "1106930888457",
  },
];

describe("订单 → listing 映射规则", () => {
  it("优先按平台商品 ID 命中", () => {
    const match = matchOrderToListing(
      { externalProductId: "1104705330063", itemTitle: "完全不同的标题" },
      listings,
    );
    expect(match).toMatchObject({
      status: "matched",
      tier: "external_id",
      listingId: "listing-resume",
    });
  });

  it("商品 ID 相同但命中多条时进待确认，不猜", () => {
    const match = matchOrderToListing(
      { externalProductId: "same-id" },
      [
        { id: "a", title: "标题 A", externalProductId: "same-id" },
        { id: "b", title: "标题 B", externalProductId: "same-id" },
      ],
    );
    expect(match).toMatchObject({
      status: "pending",
      reason: "multiple_candidates",
      tier: "external_id",
    });
  });

  it("商品标题精确匹配（忽略大小写与多余空白）", () => {
    const match = matchOrderToListing(
      { itemTitle: "  excel常用表格模板搭建与省时函数指南  " },
      listings,
    );
    expect(match).toMatchObject({
      status: "matched",
      tier: "title_exact",
      listingId: "listing-excel",
    });
  });

  it("高置信包含命中：订单名带前后缀也能匹配 listing 标题", () => {
    const match = matchOrderToListing(
      { itemTitle: "【秒发】虚拟资料副业：7步把笔记做成能卖的知识包｜新手版" },
      listings,
    );
    expect(match).toMatchObject({
      status: "matched",
      tier: "title_contains",
      listingId: "listing-virtual",
    });
  });

  it("包含命中要求较短标题至少 6 个字符", () => {
    const exactBoundary = matchOrderToListing({ itemTitle: "虚拟资料副业" }, listings);
    expect(exactBoundary).toMatchObject({
      status: "matched",
      tier: "title_contains",
      listingId: "listing-virtual",
    });

    const belowBoundary = matchOrderToListing({ itemTitle: "虚拟资料副" }, listings);
    expect(belowBoundary).toMatchObject({
      status: "pending",
      reason: "low_confidence",
      candidates: [{ id: "listing-virtual" }],
    });
    expect("虚拟资料副".length).toBe(MIN_CONTAINMENT_TITLE_LENGTH - 1);
  });

  it("包含命中多条时进待确认，不选最长或最近", () => {
    const match = matchOrderToListing({ itemTitle: "简历模板大全" }, [
      { id: "a", title: "简历模板大全基础版", externalProductId: null },
      { id: "b", title: "简历模板大全进阶版", externalProductId: null },
    ]);
    expect(match).toMatchObject({
      status: "pending",
      reason: "multiple_candidates",
      tier: "title_contains",
    });
    if (match.status === "pending") {
      expect(match.candidates.map((candidate) => candidate.id)).toEqual(["a", "b"]);
    }
  });

  it("标题精确匹配多条时进待确认", () => {
    const match = matchOrderToListing({ itemTitle: "同名知识包" }, [
      { id: "a", title: "同名知识包", externalProductId: null },
      { id: "b", title: "同名知识包", externalProductId: null },
    ]);
    expect(match).toMatchObject({
      status: "pending",
      reason: "multiple_candidates",
      tier: "title_exact",
    });
  });

  it("没有商品 ID、没有标题或没有候选时返回未匹配", () => {
    expect(matchOrderToListing({}, listings)).toEqual({ status: "unmatched" });
    expect(matchOrderToListing({ itemTitle: "  " }, listings)).toEqual({ status: "unmatched" });
    expect(matchOrderToListing({ itemTitle: "完全无关的商品" }, listings)).toEqual({
      status: "unmatched",
    });
  });

  it("标题规范化只做全半角、空白与大小写归一，不做同义改写", () => {
    expect(normalizeListingTitle("  ＡＢＣ　知识包  ")).toBe("abc 知识包");
    expect(normalizeListingTitle(null)).toBe("");
  });

  it("同步备注能还原商品标题，也能区分手工记账", () => {
    expect(orderSyncNote("简历模板")).toBe("简历模板（本机工具同步）");
    expect(orderTitleFromNote("简历模板（本机工具同步）")).toBe("简历模板");
    expect(orderTitleFromNote("本机工具同步")).toBe("");
    expect(orderTitleFromNote("手工记一笔")).toBeNull();
    expect(orderTitleFromNote(null)).toBeNull();
  });
});
