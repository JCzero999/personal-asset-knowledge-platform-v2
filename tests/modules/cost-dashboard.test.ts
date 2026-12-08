import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  COST_REALTIME_WINDOW_MS,
  COST_STALE_WINDOW_MS,
  collectCostChannelsTick,
  computeConsumption,
  costDashboard,
  freshnessOf,
} from "../../src/modules/model-cost";
import { deliveryOverview } from "../../src/modules/delivery";
import { costChannels } from "../../src/server/db/schema";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { eq } from "drizzle-orm";

/**
 * 花费实时看板（ADR-105）。
 *
 * 网络不真连：余额接口用 fixture 假 fetch。覆盖消耗计算、充值识别、
 * 跨天重置、同日多条快照、失败降级、轮询间隔，以及成本不进入收入看板。
 */

const actor = {
  sub: "owner-cost-dashboard",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

function balanceResponse(total: string): Response {
  return new Response(
    JSON.stringify({
      is_available: true,
      balance_infos: [
        {
          currency: "CNY",
          total_balance: total,
          granted_balance: "0.00",
          topped_up_balance: total,
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/** 按调用顺序返回余额；`null` 表示返回 401。 */
function queuedFetch(totals: (string | null)[]): typeof fetch {
  let index = 0;
  return (async () => {
    const total = totals[Math.min(index, totals.length - 1)];
    index += 1;
    if (total === null) return new Response("{}", { status: 401 });
    return balanceResponse(total);
  }) as typeof fetch;
}

function count(handle: DatabaseHandle, table: string): number {
  const row = handle.sqlite
    .prepare(`select count(*) as n from ${table}`)
    .get() as { n: number };
  return row.n;
}

describe("消耗计算（ADR-105）", () => {
  it("余额不变时今日消耗为 0", () => {
    const summary = computeConsumption([
      { capturedAt: "2026-12-09T02:00:00.000Z", balanceFen: 11000, currency: "CNY" },
      { capturedAt: "2026-12-09T02:10:00.000Z", balanceFen: 11000, currency: "CNY" },
    ]);
    expect(summary.consumptionFen).toBe(0);
    expect(summary.rechargeFen).toBe(0);
  });

  it("余额下降按差额计消耗", () => {
    const summary = computeConsumption([
      { capturedAt: "2026-12-09T02:00:00.000Z", balanceFen: 11000, currency: "CNY" },
      { capturedAt: "2026-12-09T02:10:00.000Z", balanceFen: 10950, currency: "CNY" },
    ]);
    expect(summary.consumptionFen).toBe(50);
    expect(summary.rechargeFen).toBe(0);
    expect(summary.firstBalanceFen).toBe(11000);
    expect(summary.lastBalanceFen).toBe(10950);
  });

  it("余额上升识别为充值，不算负消耗", () => {
    const summary = computeConsumption([
      { capturedAt: "2026-12-09T02:00:00.000Z", balanceFen: 11000, currency: "CNY" },
      { capturedAt: "2026-12-09T02:10:00.000Z", balanceFen: 21000, currency: "CNY" },
    ]);
    expect(summary.consumptionFen).toBe(0);
    expect(summary.rechargeFen).toBe(10000);
  });

  it("充值后再消耗：充值单独计，消耗只算真实下降", () => {
    const summary = computeConsumption([
      { capturedAt: "2026-12-09T02:00:00.000Z", balanceFen: 11000, currency: "CNY" },
      { capturedAt: "2026-12-09T02:10:00.000Z", balanceFen: 21000, currency: "CNY" },
      { capturedAt: "2026-12-09T02:20:00.000Z", balanceFen: 20950, currency: "CNY" },
    ]);
    expect(summary.consumptionFen).toBe(50);
    expect(summary.rechargeFen).toBe(10000);
  });

  it("不同币种的余额不混算", () => {
    const summary = computeConsumption([
      { capturedAt: "2026-12-09T02:00:00.000Z", balanceFen: 11000, currency: "USD" },
      { capturedAt: "2026-12-09T02:10:00.000Z", balanceFen: 10000, currency: "CNY" },
      { capturedAt: "2026-12-09T02:20:00.000Z", balanceFen: 9950, currency: "CNY" },
    ]);
    expect(summary.consumptionFen).toBe(50);
    expect(summary.points).toBe(2);
  });
});

describe("花费采集与看板（ADR-105）", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("成功写快照；同日多条保留；余额不变今日消耗为 0", async () => {
    const outcome = await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 0, 0),
      apiKey: "sk-test",
      fetchImpl: queuedFetch(["110.00", "110.00"]),
    });

    expect(outcome.results[0]).toMatchObject({
      code: "deepseek",
      status: "ok",
      balanceFen: 11000,
      consumptionFen: 0,
    });
    expect(count(handle, "cost_snapshots")).toBe(1);

    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 10, 0),
      apiKey: "sk-test",
      fetchImpl: queuedFetch(["110.00"]),
    });

    expect(count(handle, "cost_snapshots")).toBe(2);

    const dashboard = costDashboard(
      handle.db,
      actor.sub,
      new Date(2026, 11, 9, 10, 10, 0),
    );
    const deepseek = dashboard.channels[0];
    expect(deepseek).toMatchObject({
      code: "deepseek",
      balanceFen: 11000,
      todayConsumptionFen: 0,
      lastStatus: "ok",
    });
    expect(deepseek.days).toHaveLength(7);
    expect(deepseek.days.at(-1)?.snapshots).toBe(2);
    expect(deepseek.days.at(-1)?.consumptionFen).toBe(0);
  });

  it("第二次余额下降时累计今日消耗，充值单独计", async () => {
    const fetchImpl = queuedFetch(["110.00", "210.00", "209.50"]);
    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 0, 0),
      apiKey: "sk-test",
      fetchImpl,
    });
    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 10, 0),
      apiKey: "sk-test",
      fetchImpl,
    });
    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 20, 0),
      apiKey: "sk-test",
      fetchImpl,
    });

    const dashboard = costDashboard(
      handle.db,
      actor.sub,
      new Date(2026, 11, 9, 10, 20, 0),
    );
    const deepseek = dashboard.channels[0];
    expect(deepseek.todayConsumptionFen).toBe(50);
    expect(deepseek.todayRechargeFen).toBe(10000);
    expect(deepseek.days.at(-1)).toMatchObject({
      consumptionFen: 50,
      rechargeFen: 10000,
      balanceFen: 20950,
      snapshots: 3,
    });
  });

  it("跨天自动重置：新的一天第一条快照消耗为 0", async () => {
    const fetchImpl = queuedFetch(["110.00", "109.00", "108.50"]);
    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 23, 40, 0),
      apiKey: "sk-test",
      fetchImpl,
    });
    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 23, 50, 0),
      apiKey: "sk-test",
      fetchImpl,
    });
    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 10, 0, 5, 0),
      apiKey: "sk-test",
      fetchImpl,
    });

    const dashboard = costDashboard(
      handle.db,
      actor.sub,
      new Date(2026, 11, 10, 0, 5, 0),
    );
    const days = dashboard.channels[0].days;
    const day9 = days.find((day) => day.date === "2026-12-09");
    const day10 = days.find((day) => day.date === "2026-12-10");
    expect(day9?.consumptionFen).toBe(100);
    expect(day10?.consumptionFen).toBe(0);
    expect(dashboard.channels[0].todayConsumptionFen).toBe(0);
  });

  it("余额接口失败：只写运行记录，不写假快照，页面带原因", async () => {
    const outcome = await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 0, 0),
      apiKey: "sk-test",
      fetchImpl: queuedFetch([null]),
    });

    expect(outcome.results[0]).toMatchObject({ code: "deepseek", status: "failed" });
    expect(count(handle, "cost_snapshots")).toBe(0);
    expect(count(handle, "cost_sync_runs")).toBe(1);

    const dashboard = costDashboard(
      handle.db,
      actor.sub,
      new Date(2026, 11, 9, 10, 0, 0),
    );
    const deepseek = dashboard.channels[0];
    expect(deepseek.balanceFen).toBeNull();
    expect(deepseek.todayConsumptionFen).toBeNull();
    expect(deepseek.lastStatus).toBe("failed");
    expect(deepseek.freshness).toBe("never");
    expect(deepseek.staleReason).toContain("鉴权失败");
  });

  it("没有配置 Key 时记 skipped，不调用接口", async () => {
    const outcome = await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 0, 0),
      apiKey: "",
    });

    expect(outcome.results[0]).toMatchObject({
      code: "deepseek",
      status: "skipped",
    });
    expect(outcome.results[0].reason).toContain("API Key");
    expect(count(handle, "cost_snapshots")).toBe(0);
  });

  it("未到轮询间隔时不重复采集；force 可立即跑", async () => {
    const now = new Date(2026, 11, 9, 10, 0, 0);
    const fetchImpl = queuedFetch(["110.00"]);
    await collectCostChannelsTick(handle.db, actor, { now, apiKey: "sk-test", fetchImpl });

    const second = await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 1, 0),
      apiKey: "sk-test",
      fetchImpl,
    });
    expect(second.results).toHaveLength(0);
    expect(second.skipped[0]?.reason).toContain("轮询间隔");

    const forced = await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 2, 0),
      apiKey: "sk-test",
      fetchImpl,
      force: true,
    });
    expect(forced.results[0]?.status).toBe("ok");
    expect(count(handle, "cost_snapshots")).toBe(2);
  });

  it("渠道停用后跳过采集，不写运行记录", async () => {
    const now = new Date(2026, 11, 9, 10, 0, 0);
    await collectCostChannelsTick(handle.db, actor, {
      now,
      apiKey: "sk-test",
      fetchImpl: queuedFetch(["110.00"]),
    });
    handle.db
      .update(costChannels)
      .set({ enabled: false })
      .where(eq(costChannels.ownerSub, actor.sub))
      .run();

    const outcome = await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 30, 0),
      apiKey: "sk-test",
      fetchImpl: queuedFetch(["100.00"]),
    });
    expect(outcome.results).toHaveLength(0);
    expect(outcome.skipped[0]?.reason).toContain("停用");
    expect(count(handle, "cost_sync_runs")).toBe(1);
  });

  it("花费不进收入看板：收入与经营开支仍为 0", async () => {
    await collectCostChannelsTick(handle.db, actor, {
      now: new Date(2026, 11, 9, 10, 0, 0),
      apiKey: "sk-test",
      fetchImpl: queuedFetch(["110.00"]),
    });

    const overview = deliveryOverview(
      handle.db,
      actor.sub,
      new Date(2026, 11, 9, 10, 0, 0),
    );
    expect(overview.analysis.revenueFen).toBe(0);
    expect(overview.analysis.costFen).toBe(0);
    expect(count(handle, "revenue_entries")).toBe(0);
  });
});

describe("更新时间判定（ADR-105）", () => {
  it("半分钟内实时、超过 30 分钟滞后并带原因", () => {
    const now = new Date(2026, 11, 9, 10, 0, 0);
    expect(freshnessOf(now.toISOString(), null, now).state).toBe("realtime");
    expect(
      freshnessOf(
        new Date(now.getTime() - COST_REALTIME_WINDOW_MS - 1000).toISOString(),
        null,
        now,
      ).state,
    ).toBe("normal");

    const stale = freshnessOf(
      new Date(now.getTime() - COST_STALE_WINDOW_MS - 1000).toISOString(),
      { status: "failed", reason: "鉴权失败" },
      now,
    );
    expect(stale.state).toBe("stale");
    expect(stale.reason).toBe("鉴权失败");
  });
});
