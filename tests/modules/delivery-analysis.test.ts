import { describe, expect, it } from "vitest";

import { analyzeBusiness, monthBounds } from "../../src/modules/delivery/logic/analysis";
import { parseCostBody } from "../../src/modules/delivery/logic/cost-service";

const now = new Date(2026, 11, 6, 10, 0, 0); // 2026-12-06 本地时间

describe("monthBounds", () => {
  it("给出当月起止与含今天的剩余天数", () => {
    expect(monthBounds(now)).toEqual({ start: "2026-12-01", end: "2026-12-31", daysLeft: 26 });
  });
});

describe("analyzeBusiness", () => {
  it("没有成交时不把「还差几单」算成 0", () => {
    const result = analyzeBusiness({
      revenue: [],
      costs: [{ spentAt: "2026-12-02", category: "ai", amountFen: 4 }],
      now,
      monthlyTargetFen: 100_000,
    });
    expect(result.revenueFen).toBe(0);
    expect(result.costFen).toBe(4);
    expect(result.netFen).toBe(-4);
    expect(result.avgOrderFen).toBeNull();
    expect(result.ordersToBreakeven).toBeNull();
    expect(result.ordersToTarget).toBeNull();
    expect(result.breakeven).toBe(false);
  });

  it("只统计本月，跨月的收支不混进来", () => {
    const result = analyzeBusiness({
      revenue: [
        { entryDate: "2026-11-30", amountFen: 500 },
        { entryDate: "2026-12-01", amountFen: 199 },
      ],
      costs: [{ spentAt: "2026-11-01", category: "tool", amountFen: 900 }],
      now,
      monthlyTargetFen: 100_000,
    });
    expect(result.revenueFen).toBe(199);
    expect(result.costFen).toBe(0);
    expect(result.orderCount).toBe(1);
  });

  it("亏着的时候按均价算出还差几单", () => {
    const result = analyzeBusiness({
      revenue: [
        { entryDate: "2026-12-03", amountFen: 200 },
        { entryDate: "2026-12-04", amountFen: 200 },
      ],
      costs: [{ spentAt: "2026-12-01", category: "ai", amountFen: 1_000 }],
      now,
      monthlyTargetFen: 100_000,
    });
    expect(result.avgOrderFen).toBe(200);
    expect(result.netFen).toBe(-600);
    expect(result.ordersToBreakeven).toBe(3);
    expect(result.breakeven).toBe(false);
  });

  it("够本之后不再给「还差几单够本」，目标还差几单照算", () => {
    const result = analyzeBusiness({
      revenue: [{ entryDate: "2026-12-05", amountFen: 2_000 }],
      costs: [{ spentAt: "2026-12-01", category: "storage", amountFen: 500 }],
      now,
      monthlyTargetFen: 5_000,
    });
    expect(result.netFen).toBe(1_500);
    expect(result.breakeven).toBe(true);
    expect(result.ordersToBreakeven).toBeNull();
    expect(result.ordersToTarget).toBe(2);
  });

  it("每日序列铺满到今天是按天补零的", () => {
    const result = analyzeBusiness({
      revenue: [{ entryDate: "2026-12-06", amountFen: 500 }],
      costs: [],
      now,
      monthlyTargetFen: 100_000,
    });
    expect(result.daily).toHaveLength(6);
    expect(result.daily[0]).toEqual({ date: "2026-12-01", revenueFen: 0, costFen: 0, netFen: 0 });
    expect(result.daily[5]).toEqual({ date: "2026-12-06", revenueFen: 500, costFen: 0, netFen: 500 });
  });

  it("开支按分类聚合，多的排前面", () => {
    const result = analyzeBusiness({
      revenue: [],
      costs: [
        { spentAt: "2026-12-01", category: "ai", amountFen: 300 },
        { spentAt: "2026-12-02", category: "ai", amountFen: 200 },
        { spentAt: "2026-12-03", category: "tool", amountFen: 100 },
      ],
      now,
      monthlyTargetFen: 100_000,
    });
    expect(result.costByCategory).toEqual([
      { category: "ai", amountFen: 500 },
      { category: "tool", amountFen: 100 },
    ]);
  });
});

describe("parseCostBody", () => {
  it("日期缺省是今天，金额按分收", () => {
    const parsed = parseCostBody({ category: "ai", label: "DeepSeek", amountFen: 4 }, now);
    expect(parsed.spentAt).toBe("2026-12-06");
    expect(parsed.amountFen).toBe(4);
  });

  it("分类不合法直接拒绝", () => {
    expect(() => parseCostBody({ category: "food", label: "饭", amountFen: 100 }, now)).toThrow();
  });

  it("金额不是整数分直接拒绝", () => {
    expect(() => parseCostBody({ category: "ai", label: "x", amountFen: 0.5 }, now)).toThrow();
  });

  it("没写说明直接拒绝", () => {
    expect(() => parseCostBody({ category: "ai", label: "  ", amountFen: 1 }, now)).toThrow();
  });
});
