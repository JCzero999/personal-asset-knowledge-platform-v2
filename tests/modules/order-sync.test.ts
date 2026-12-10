import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { syncOrders } from "../../src/modules/delivery/logic/order-sync";
import { listRevenueEntries } from "../../src/modules/studio/logic/revenue-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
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
    amount: "1.99",
    placed_at: "2026-12-06 09:10:00",
    item_title: "简历模板",
    ...overrides,
  };
}

describe("订单回写", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    // 这些用例测订单解析本身，单独放开闲鱼范围（ADR-125 默认暂停）。
    setPlatformPause(handle.db, {
      active: false,
      reason: "order-sync 单测",
      by: "tester",
      scope: "xianyu",
    });
  });

  afterAll(() => {
    handle.close();
  });

  it("桥接不可用时整轮跳过并给出原因，不写任何记录", async () => {
    const result = await syncOrders(handle.db, actor, {
      fetchOrders: async () => {
        throw new Error("没有配置 XIANYU_BRIDGE_TOKEN");
      },
    });
    expect(result.skipped).toBe(true);
    expect(result.reason).toContain("XIANYU_BRIDGE_TOKEN");
    expect(listRevenueEntries(handle.db, actor.sub)).toHaveLength(0);
  });

  it("成交订单记成收入，日期取订单日期", async () => {
    const result = await syncOrders(handle.db, actor, {
      fetchOrders: async () => [order()],
      today: "2026-12-06",
    });
    expect(result.skipped).toBe(false);
    expect(result.created).toBe(1);

    const entries = listRevenueEntries(handle.db, actor.sub);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      entryDate: "2026-12-06",
      amountFen: 199,
      externalOrderId: "ORDER-1",
    });
  });

  it("同一单重复同步只算一次", async () => {
    const result = await syncOrders(handle.db, actor, {
      fetchOrders: async () => [order()],
      today: "2026-12-06",
    });
    expect(result.created).toBe(0);
    expect(result.duplicated).toBe(1);
    expect(listRevenueEntries(handle.db, actor.sub)).toHaveLength(1);
  });

  it("关闭与退款单跳过，金额为 0 或没有单号的计 rejected", async () => {
    const result = await syncOrders(handle.db, actor, {
      fetchOrders: async () => [
        order({ order_id: "ORDER-DEAD", status: "交易关闭" }),
        order({ order_id: "ORDER-FREE", amount: "0" }),
        order({ order_id: "", amount: "2" }),
        order({ order_id: "ORDER-2", amount: "2.5", placed_at: "坏日期" }),
      ],
      today: "2026-12-05",
    });
    expect(result.created).toBe(1);
    expect(result.rejected).toBe(2);
    const latest = listRevenueEntries(handle.db, actor.sub).find(
      (item) => item.externalOrderId === "ORDER-2",
    );
    // 日期解析失败退回今天，不写坏日期。
    expect(latest?.entryDate).toBe("2026-12-05");
  });
});
