import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  amountStringToFen,
  gmt8DateKey,
  modelCostSummary,
  parseUsageCollection,
  parseUsageSummary,
  syncModelCostUsage,
  usagePeriodRange,
  type UsageApiBridge,
  type UsageApiBridgeResponse,
} from "../../src/modules/model-cost";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

/**
 * 费用单一事实源（ADR-117）。
 *
 * 不连真实浏览器：用 DeepSeek 三个接口的 fixture 验证解析、GMT+8 日期、
 * 逐日逐模型聚合、函数工具、累计消费取最新值、同日 upsert 幂等、
 * 失败保留上次数据与 stale 标记。
 */

const actor = {
  sub: "owner-cost-usage",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const now = new Date(2026, 11, 9, 10, 0, 0); // 本机 2026-12-09 10:00

class FakeUsageBridge implements UsageApiBridge {
  calls = 0;
  result: UsageApiBridgeResponse = { ok: true };

  async fetchUsage(): Promise<UsageApiBridgeResponse> {
    this.calls += 1;
    return this.result;
  }
}

function fixture(nowDate: Date = now) {
  const range = usagePeriodRange(nowDate);
  const times = [
    range.start,
    range.start + 86_400,
    range.start + 2 * 86_400,
  ];
  return {
    summary: {
      normal_wallets: [
        { currency: "CNY", balance: "52.1668137200000000", token_estimation: "0" },
      ],
      bonus_wallets: [{ currency: "CNY", balance: "0", token_estimation: "0" }],
      total_costs: [
        { currency: "CNY", amount: "364.0058470200000000" },
      ],
    },
    amount: {
      start: range.start,
      end: range.end,
      bucket: 86_400,
      models: ["deepseek-flash", "deepseek-v4-pro"],
      series: [
        {
          api_key: { name: "key-a" },
          model: "deepseek-flash",
          buckets: times.map((time, index) => ({
            time,
            usage: {
              REQUEST: index + 1,
              RESPONSE_TOKEN: 100,
              PROMPT_CACHE_HIT_TOKEN: 10,
              PROMPT_CACHE_MISS_TOKEN: 1,
            },
          })),
        },
        {
          api_key: { name: "key-b" },
          model: "deepseek-v4-pro",
          buckets: times.map((time, index) => ({
            time,
            usage: {
              REQUEST: index + 4,
              RESPONSE_TOKEN: 100,
              PROMPT_CACHE_HIT_TOKEN: 10,
              PROMPT_CACHE_MISS_TOKEN: 1,
            },
          })),
        },
      ],
      functions: ["server-tool-search"],
      function_series: [
        {
          api_key: { name: "key-a" },
          model: "server-tool-search",
          buckets: times.map((time, index) => ({
            time,
            usage: { FUNCTION_CALL: index === 0 ? 2 : index === 1 ? 1 : 0 },
          })),
        },
      ],
    },
    cost: {
      start: range.start,
      end: range.end,
      bucket: 86_400,
      models: ["deepseek-flash", "deepseek-v4-pro"],
      functions: ["server-tool-search"],
      data: [
        {
          currency: "CNY",
          series: [
            {
              api_key: { name: "key-a" },
              model: "deepseek-flash",
              buckets: times.map((time) => ({ time, cost: "0.01" })),
            },
            {
              api_key: { name: "key-b" },
              model: "deepseek-v4-pro",
              buckets: [{ time: times[0], cost: "0.02" }],
            },
          ],
          function_series: [
            {
              api_key: { name: "key-a" },
              model: "server-tool-search",
              buckets: [{ time: times[0], cost: "0.03" }],
            },
          ],
        },
      ],
    },
  };
}

function count(handle: DatabaseHandle, table: string): number {
  const row = handle.sqlite
    .prepare(`select count(*) as n from ${table}`)
    .get() as { n: number };
  return row.n;
}

describe("金额与日期解析（ADR-117）", () => {
  it("金额字符串按原始小数四舍五入到分", () => {
    expect(amountStringToFen("52.1668137200000000")).toBe(5217);
    expect(amountStringToFen("364.0058470200000000")).toBe(36401);
    expect(amountStringToFen("0.005")).toBe(1);
    expect(amountStringToFen("0.0049")).toBe(0);
    expect(amountStringToFen("¥1,234.567")).toBe(123457);
    expect(amountStringToFen("abc")).toBeNull();
  });

  it("GMT+8 日期与近 30 天窗口", () => {
    const range = usagePeriodRange(now);
    expect(gmt8DateKey(range.start)).toBe("2026-11-10");
    expect(gmt8DateKey(range.end - 86_400)).toBe("2026-12-09");
    expect(range.dates).toHaveLength(30);
    expect(range.startDate).toBe("2026-11-10");
    expect(range.endDate).toBe("2026-12-09");
  });
});

describe("用量接口解析（ADR-117）", () => {
  it("汇总余额、累计消费与语义化 token", () => {
    const parsed = parseUsageSummary(fixture().summary);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.summary.balanceFen).toBe(5217);
    expect(parsed.summary.bonusBalanceFen).toBe(0);
    expect(parsed.summary.totalBalanceFen).toBe(5217);
    expect(parsed.summary.cumulativeCostFen).toBe(36401);
  });

  it("逐日逐模型合并请求 / tokens / 金额，包含服务工具", () => {
    const parsed = parseUsageCollection({ ...fixture(), now });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const { usage } = parsed;

    expect(usage.period.requests).toBe(24);
    expect(usage.period.tokens).toBe(666);
    expect(usage.period.costFen).toBe(8);

    const flash = usage.models.find((item) => item.model === "deepseek-flash");
    expect(flash).toMatchObject({ requests: 6, tokens: 333, amountFen: 3 });
    const pro = usage.models.find((item) => item.model === "deepseek-v4-pro");
    expect(pro).toMatchObject({ requests: 15, tokens: 333, amountFen: 2 });
    const search = usage.models.find((item) => item.model === "server-tool-search");
    expect(search).toMatchObject({ requests: 3, tokens: 0, amountFen: 3 });

    expect(usage.days).toHaveLength(3);
    expect(usage.days[0]).toMatchObject({ requests: 1 + 4 + 2, amountFen: 6 });
    expect(usage.days[0].models.map((item) => item.model).sort()).toEqual([
      "deepseek-flash",
      "deepseek-v4-pro",
      "server-tool-search",
    ]);
  });

  it("结构不对时给原因，不猜 0", () => {
    expect(parseUsageSummary({}).ok).toBe(false);
    expect(
      parseUsageCollection({
        summary: fixture().summary,
        amount: {},
        cost: fixture().cost,
        now,
      }).ok,
    ).toBe(false);
  });
});

describe("存储与唯一出口（ADR-117）", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("同日重复采集幂等；累计消费取最新值，不做快照求和", async () => {
    const bridge = new FakeUsageBridge();
    bridge.result = { ok: true, ...fixture() };

    const first = await syncModelCostUsage(handle.db, actor, { now, bridge });
    expect(first.status).toBe("ok");
    expect(first.balanceFen).toBe(5217);
    expect(first.cumulativeCostFen).toBe(36401);
    expect(count(handle, "model_cost_daily_usage")).toBe(9);
    expect(count(handle, "model_cost_usage_snapshots")).toBe(1);

    // 第二次累计消费涨到 400.00 元；最新值必须是 40000，而不是两次相加。
    bridge.result = {
      ok: true,
      ...fixture(),
      summary: {
        ...fixture().summary,
        total_costs: [{ currency: "CNY", amount: "400.0000000000000000" }],
      },
    };
    const second = await syncModelCostUsage(handle.db, actor, {
      now: new Date(now.getTime() + 10 * 60_000),
      bridge,
    });
    expect(second.cumulativeCostFen).toBe(40000);
    expect(count(handle, "model_cost_daily_usage")).toBe(9);
    expect(count(handle, "model_cost_usage_snapshots")).toBe(2);

    const summary = modelCostSummary(handle.db, actor.sub, new Date(now.getTime() + 10 * 60_000));
    expect(summary.cumulativeCostFen).toBe(40000);
    expect(summary.balance.normalFen).toBe(5217);
    expect(summary.period.costFen).toBe(8);
    expect(summary.period.requests).toBe(24);
    expect(summary.period.tokens).toBe(666);
    expect(summary.status.state).toBe("ok");
    expect(summary.status.stale).toBe(false);

    const dailySum = summary.daily.reduce((sum, day) => sum + day.amountFen, 0);
    const modelSum = summary.models.reduce((sum, model) => sum + model.amountFen, 0);
    expect(dailySum).toBe(8);
    expect(modelSum).toBe(8);
  });

  it("采集失败保留上次成功数据，标记 stale 与失败原因", async () => {
    const bridge = new FakeUsageBridge();
    bridge.result = { ok: true, ...fixture() };
    await syncModelCostUsage(handle.db, actor, { now, bridge });

    bridge.result = {
      ok: false,
      skipped: true,
      reason: "登录信息已失效，需要主人重新登录 platform.deepseek.com。",
    };
    const failed = await syncModelCostUsage(handle.db, actor, {
      now: new Date(now.getTime() + 10 * 60_000),
      bridge,
    });
    expect(failed.status).toBe("skipped");

    const summary = modelCostSummary(handle.db, actor.sub, new Date(now.getTime() + 10 * 60_000));
    expect(summary.balance.normalFen).toBe(5217);
    expect(summary.cumulativeCostFen).toBe(36401);
    expect(summary.period.costFen).toBe(8);
    expect(summary.status.state).toBe("stale");
    expect(summary.status.stale).toBe(true);
    expect(summary.status.reason).toContain("登录");
    expect(summary.status.login).toBe("missing");
  });

  it("超过 30 分钟没有新数据时标记 stale", async () => {
    const bridge = new FakeUsageBridge();
    bridge.result = { ok: true, ...fixture() };
    await syncModelCostUsage(handle.db, actor, { now, bridge });

    const summary = modelCostSummary(
      handle.db,
      actor.sub,
      new Date(now.getTime() + 31 * 60_000),
    );
    expect(summary.status.state).toBe("stale");
    expect(summary.status.reason).toContain("超过");
    expect(summary.balance.normalFen).toBe(5217);
  });

  it("没有桥接时记 skipped，不写假数", async () => {
    const outcome = await syncModelCostUsage(handle.db, actor, {
      now,
      bridge: null,
    });
    expect(outcome.status).toBe("skipped");
    expect(outcome.reason).toContain("桥接");
    expect(count(handle, "model_cost_usage_snapshots")).toBe(1);
    expect(count(handle, "model_cost_daily_usage")).toBe(0);

    const summary = modelCostSummary(handle.db, actor.sub, now);
    expect(summary.balance.normalFen).toBeNull();
    expect(summary.status.state).toBe("never");
    expect(summary.status.stale).toBe(true);
  });
});
