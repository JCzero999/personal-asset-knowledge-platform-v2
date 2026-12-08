import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  fetchDeepSeekBalance,
  modelCostPanel,
  parseDeepSeekBalance,
  parseDeepSeekUsagePage,
  runModelCostSyncTick,
  saveModelCostSettings,
  syncModelCost,
  yuanStringToFen,
  type ModelCostUsageBridge,
  type ModelCostUsageBridgeResult,
} from "../../src/modules/model-cost";
import { deliveryOverview } from "../../src/modules/delivery";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

/**
 * 模型费用自动归集（ADR-093）。
 *
 * 真实网络与浏览器不在测试里跑：余额接口与用量页都用 fixture / 假桥接，
 * 验证解析、同日 upsert 幂等、开关关闭不跑、失败不写假数，以及成本不进入
 * 收入看板查询。
 */

const actor = {
  sub: "owner-model-cost",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const now = new Date(2026, 11, 9, 10, 0, 0); // 本机 2026-12-09 10:00

class FakeUsageBridge implements ModelCostUsageBridge {
  calls = 0;
  result: ModelCostUsageBridgeResult = { ok: true, rows: [], lines: [] };
  error: Error | null = null;

  async fetchUsage(): Promise<ModelCostUsageBridgeResult> {
    this.calls += 1;
    if (this.error) throw this.error;
    return this.result;
  }
}

function balanceResponse(total = "110.00"): Response {
  return new Response(
    JSON.stringify({
      is_available: true,
      balance_infos: [
        {
          currency: "CNY",
          total_balance: total,
          granted_balance: "10.00",
          topped_up_balance: "100.00",
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function fixtureRows(): string[][] {
  return [
    ["日期", "输入 tokens", "输出 tokens", "总 tokens", "费用"],
    ["2026-12-08", "1,200", "300", "1,500", "¥0.12"],
    ["2026-12-09", "2,000", "500", "2,500", "0.25"],
  ];
}

function snapshotCount(handle: DatabaseHandle): number {
  const row = handle.sqlite
    .prepare("select count(*) as n from model_cost_snapshots")
    .get() as { n: number };
  return row.n;
}

describe("DeepSeek 余额解析（ADR-093）", () => {
  it("元字符串转分，支持千分位与 ¥", () => {
    expect(yuanStringToFen("110")).toBe(11000);
    expect(yuanStringToFen("110.5")).toBe(11050);
    expect(yuanStringToFen("1,234.56")).toBe(123456);
    expect(yuanStringToFen("¥8.00")).toBe(800);
    expect(yuanStringToFen("abc")).toBeNull();
    expect(yuanStringToFen("1.234")).toBeNull();
  });

  it("正常响应取 CNY 总余额与充值 / 赠送明细", () => {
    const parsed = parseDeepSeekBalance({
      is_available: true,
      balance_infos: [
        { currency: "USD", total_balance: "1.00" },
        {
          currency: "CNY",
          total_balance: "110.50",
          granted_balance: "10.00",
          topped_up_balance: "100.50",
        },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.balance.currency).toBe("CNY");
    expect(parsed.balance.totalFen).toBe(11050);
    expect(parsed.balance.grantedFen).toBe(1000);
    expect(parsed.balance.toppedUpFen).toBe(10050);
    expect(parsed.balance.summary).not.toContain("sk-");
  });

  it("结构不对或金额不可读时返回原因，不猜 0", () => {
    expect(parseDeepSeekBalance({ balance_infos: [] }).ok).toBe(false);
    expect(
      parseDeepSeekBalance({ balance_infos: [{ currency: "CNY", total_balance: "n/a" }] }).ok,
    ).toBe(false);
    expect(parseDeepSeekBalance("not-json").ok).toBe(false);
  });

  it("HTTP 401 记 failed，超时记 unavailable", async () => {
    const denied = await fetchDeepSeekBalance("sk-test", {
      fetchImpl: (async () => new Response("{}", { status: 401 })) as typeof fetch,
    });
    expect(denied.status).toBe("failed");
    expect(denied.reason).toContain("鉴权失败");

    const timeout = await fetchDeepSeekBalance("sk-test", {
      fetchImpl: (async () => {
        const error = new Error("timed out");
        error.name = "TimeoutError";
        throw error;
      }) as typeof fetch,
    });
    expect(timeout.status).toBe("unavailable");
    expect(timeout.reason).toContain("超时");
  });
});

describe("DeepSeek 用量页 fixture 解析（ADR-093）", () => {
  it("按表头取日期、输入 / 输出 token 与费用", () => {
    const parsed = parseDeepSeekUsagePage({ rows: fixtureRows() });
    expect(parsed.reason).toBeNull();
    expect(parsed.days).toHaveLength(2);

    const [day8, day9] = parsed.days;
    expect(day8).toMatchObject({
      date: "2026-12-08",
      inputTokens: 1200,
      outputTokens: 300,
      totalTokens: 1500,
      costFen: 12,
    });
    expect(day9).toMatchObject({
      date: "2026-12-09",
      inputTokens: 2000,
      outputTokens: 500,
      totalTokens: 2500,
      costFen: 25,
    });
  });

  it("同一天多行（按模型拆开）相加成当天合计", () => {
    const parsed = parseDeepSeekUsagePage({
      rows: [
        ["日期", "输入 tokens", "输出 tokens", "费用"],
        ["2026-12-09", "1,000", "200", "¥0.10"],
        ["2026-12-09", "500", "100", "¥0.05"],
      ],
    });
    expect(parsed.days).toHaveLength(1);
    expect(parsed.days[0]).toMatchObject({
      date: "2026-12-09",
      inputTokens: 1500,
      outputTokens: 300,
      totalTokens: 1800,
      costFen: 15,
    });
  });

  it("日期斜杠 / 点号也认；没有可读数字时给出 skipped 原因", () => {
    const parsed = parseDeepSeekUsagePage({
      rows: [
        ["Date", "Tokens", "Cost"],
        ["2026/12/8", "1,500", "¥0.12"],
      ],
    });
    expect(parsed.days[0]?.date).toBe("2026-12-08");
    expect(parsed.days[0]?.totalTokens).toBe(1500);

    const empty = parseDeepSeekUsagePage({ rows: [["日期", "费用"]], lines: ["请先登录"] });
    expect(empty.days).toHaveLength(0);
    expect(empty.reason).toContain("没有读到逐日用量");
  });
});

describe("模型费用采集与存储（ADR-093）", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("余额 + 用量同日 upsert 幂等，历史日只记用量", async () => {
    const bridge = new FakeUsageBridge();
    bridge.result = { ok: true, rows: fixtureRows(), lines: [] };
    const fetchImpl = (async () => balanceResponse("110.00")) as typeof fetch;

    const first = await syncModelCost(handle.db, actor, {
      now,
      apiKey: "sk-test",
      bridge,
      fetchImpl,
    });
    const second = await syncModelCost(handle.db, actor, {
      now,
      apiKey: "sk-test",
      bridge,
      fetchImpl,
    });

    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    expect(first.snapshotCount).toBe(2);
    expect(second.snapshotCount).toBe(2);
    expect(snapshotCount(handle)).toBe(2);

    const panel = modelCostPanel(handle.db, actor.sub, now);
    expect(panel.latestBalance?.balanceFen).toBe(11000);
    expect(panel.monthCostFen).toBe(37);
    expect(panel.monthDays).toBe(2);
    expect(panel.recentDays.map((day) => day.snapshotDate)).toEqual([
      "2026-12-08",
      "2026-12-09",
    ]);

    const todayRow = panel.recentDays[1];
    expect(todayRow).toMatchObject({
      balanceFen: 11000,
      dailyCostFen: 25,
      dailyInputTokens: 2000,
      dailyOutputTokens: 500,
      dailyTotalTokens: 2500,
      source: "api+page",
      status: "ok",
    });

    const yesterday = panel.recentDays[0];
    expect(yesterday.balanceFen).toBeNull();
    expect(yesterday.source).toBe("page");
    expect(yesterday.status).toBe("ok");
  });

  it("开关关闭时不跑、不读桥接、不写运行记录", async () => {
    saveModelCostSettings(handle.db, actor, { enabled: false });
    const bridge = new FakeUsageBridge();

    const outcome = await runModelCostSyncTick(handle.db, actor, {
      now,
      hour: 6,
      apiKey: "sk-test",
      bridge,
      fetchImpl: (async () => balanceResponse()) as typeof fetch,
    });

    expect(outcome?.status).toBe("skipped");
    expect(outcome?.reason).toContain("没有开启");
    expect(bridge.calls).toBe(0);
    expect(modelCostPanel(handle.db, actor.sub, now).latestRun).toBeNull();
    expect(snapshotCount(handle)).toBe(0);
  });

  it("余额失败、用量跳过时只写运行记录，不写假快照", async () => {
    const bridge = new FakeUsageBridge();
    bridge.result = {
      ok: false,
      skipped: true,
      reason: "需要主人登录 platform.deepseek.com 后再采集",
    };

    const outcome = await syncModelCost(handle.db, actor, {
      now,
      apiKey: "sk-test",
      bridge,
      fetchImpl: (async () => new Response("{}", { status: 401 })) as typeof fetch,
    });

    expect(outcome.status).toBe("failed");
    expect(outcome.balanceStatus).toBe("failed");
    expect(outcome.usageStatus).toBe("skipped");
    expect(outcome.snapshotCount).toBe(0);
    expect(snapshotCount(handle)).toBe(0);

    const run = modelCostPanel(handle.db, actor.sub, now).latestRun;
    expect(run?.status).toBe("failed");
    expect(run?.reason).toContain("鉴权失败");
    expect(run?.usageStatus).toBe("skipped");
  });

  it("模型成本不进入收入看板：收入与经营开支口径都不变", async () => {
    const bridge = new FakeUsageBridge();
    bridge.result = { ok: true, rows: fixtureRows(), lines: [] };
    await syncModelCost(handle.db, actor, {
      now,
      apiKey: "sk-test",
      bridge,
      fetchImpl: (async () => balanceResponse()) as typeof fetch,
    });

    const overview = deliveryOverview(handle.db, actor.sub, now);
    expect(overview.analysis.revenueFen).toBe(0);
    expect(overview.analysis.costFen).toBe(0);
    expect(overview.analysis.netFen).toBe(0);

    const revenueRows = handle.sqlite
      .prepare("select count(*) as n from revenue_entries")
      .get() as { n: number };
    expect(revenueRows.n).toBe(0);
  });

  it("到点后每天最多成功一轮，第二次 tick 返回 null", async () => {
    const bridge = new FakeUsageBridge();
    bridge.result = { ok: true, rows: fixtureRows(), lines: [] };
    const fetchImpl = (async () => balanceResponse()) as typeof fetch;

    const first = await runModelCostSyncTick(handle.db, actor, {
      now,
      hour: 6,
      apiKey: "sk-test",
      bridge,
      fetchImpl,
    });
    const second = await runModelCostSyncTick(handle.db, actor, {
      now,
      hour: 6,
      apiKey: "sk-test",
      bridge,
      fetchImpl,
    });

    expect(first?.status).toBe("ok");
    expect(second).toBeNull();
    expect(bridge.calls).toBe(1);
  });
});
