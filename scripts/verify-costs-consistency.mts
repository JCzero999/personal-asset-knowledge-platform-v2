/**
 * 费用一致性自检（ADR-117）。
 *
 * 对比三个展示点与存储：
 *   1. `modelCostSummary()` —— 花费页 / `/api/admin/costs*` 的唯一出口；
 *   2. `model_cost_usage_snapshots` 最新一条成功快照 —— 存储事实；
 *   3. `data/ops/status.json` 的 `model_cost` 块 —— 日报自动化读的那份。
 *
 * 全部数字必须一致；累计消费只取最新快照，不求和。逐日 / 按模型由同一批
 * 行聚合，所以它们的合计也必须等于逐日合计。
 *
 * 跑法：
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-costs-consistency.mts
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-costs-consistency.mts --json
 *
 * 真实库默认 `data/app.db`；只读，不迁移、不写库。
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  latestUsageSnapshotRow,
  modelCostSummary,
  storedDailyTotalFen,
} from "../src/modules/model-cost";
import { openDatabase } from "../src/server/db/client";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走。
}

const OWNER = process.env.OPS_OWNER_SUB || "gdv8t04dw4ca";
const DB_PATH = process.env.DATABASE_PATH || "data/app.db";
const STATUS_PATH = "data/ops/status.json";
const JSON_OUTPUT = process.argv.includes("--json");

interface Check {
  name: string;
  expected: unknown;
  actual: unknown;
  ok: boolean;
  note?: string;
}

const checks: Check[] = [];

function check(name: string, expected: unknown, actual: unknown, note?: string): void {
  checks.push({
    name,
    expected,
    actual,
    ok: Object.is(expected, actual),
    note,
  });
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function main(): void {
  const handle = openDatabase({ file: DB_PATH, migrate: false });
  try {
    const now = new Date();
    const summary = modelCostSummary(handle.db, OWNER, now);
    const snapshot = latestUsageSnapshotRow(handle.db, OWNER);

    if (!snapshot) {
      if (JSON_OUTPUT) {
        console.log(JSON.stringify({ ok: false, reason: "没有成功的费用快照", checks: [] }, null, 2));
      } else {
        console.error("没有成功的费用快照；先跑一轮运营循环或手动采集。");
      }
      process.exitCode = 2;
      return;
    }

    // 1) 唯一出口 ↔ 存储最新成功快照
    check("充值余额（分）", snapshot.balanceFen, summary.balance.normalFen);
    check("赠送余额（分）", snapshot.bonusBalanceFen, summary.balance.bonusFen);
    check("总余额（分）", snapshot.totalBalanceFen, summary.balance.totalFen);
    check("累计消费（分）", snapshot.cumulativeCostFen, summary.cumulativeCostFen);
    check("近 30 天开始日期", snapshot.periodStartDate, summary.period.startDate);
    check("近 30 天结束日期", snapshot.periodEndDate, summary.period.endDate);
    check("近 30 天消费（分）", snapshot.periodCostFen, summary.period.costFen);
    check("近 30 天请求数", snapshot.periodRequests, summary.period.requests);
    check("近 30 天 Tokens", snapshot.periodTokens, summary.period.tokens);

    // 2) 逐日 / 按模型来自同一批行；合计必须等于逐日合计。
    const dailySum = summary.daily.reduce((sum, day) => sum + day.amountFen, 0);
    const modelSum = summary.models.reduce((sum, model) => sum + model.amountFen, 0);
    const dailyRequests = summary.daily.reduce((sum, day) => sum + day.requests, 0);
    const modelRequests = summary.models.reduce((sum, model) => sum + model.requests, 0);
    const dailyTokens = summary.daily.reduce((sum, day) => sum + day.tokens, 0);
    const modelTokens = summary.models.reduce((sum, model) => sum + model.tokens, 0);
    check("逐日金额合计 = 按模型金额合计", dailySum, modelSum);
    check("逐日请求合计 = 按模型请求合计", dailyRequests, modelRequests);
    check("逐日 Tokens 合计 = 按模型 Tokens 合计", dailyTokens, modelTokens);

    const storedDaily = storedDailyTotalFen(
      handle.db,
      OWNER,
      summary.period.startDate,
      summary.period.endDate,
    );
    check("存储逐日合计（分）", storedDaily, dailySum);

    // 3) 兼容卫星摘要字段与统一字段一致
    const channel = summary.channels[0];
    check("卫星：余额（分）", summary.balance.normalFen, channel?.balanceFen ?? null);
    check("卫星：今日消费（分）", summary.today?.costFen ?? null, channel?.todayConsumptionFen ?? null);
    check("卫星：近 7 天字段存在", true, typeof channel?.sevenDayConsumptionFen === "number" || channel?.sevenDayConsumptionFen === null);

    // 4) data/ops/status.json（日报自动化）
    const statusFile = path.resolve(STATUS_PATH);
    if (existsSync(statusFile)) {
      const raw = JSON.parse(readFileSync(statusFile, "utf8")) as {
        model_cost?: Record<string, unknown>;
      };
      const status = raw.model_cost;
      if (status) {
        check("status.json 充值余额", summary.balance.normalFen, numberOrNull(status.balance_fen));
        check("status.json 累计消费", summary.cumulativeCostFen, numberOrNull(status.cumulative_cost_fen));
        check("status.json 近 30 天消费", summary.period.costFen, numberOrNull(status.period_cost_fen));
        check("status.json 近 30 天请求", summary.period.requests, numberOrNull(status.period_requests));
        check("status.json 近 30 天 Tokens", summary.period.tokens, numberOrNull(status.period_tokens));
        check("status.json 今日消费", summary.today?.costFen ?? null, numberOrNull(status.today_cost_fen));
        check("status.json stale", summary.status.stale, status.stale === true);
        check("status.json 最后成功时间", summary.status.capturedAt, status.captured_at ?? null);
      } else {
        checks.push({
          name: "status.json model_cost 块",
          expected: "存在",
          actual: "缺失",
          ok: false,
          note: "先运行 scripts/ops-loop.mts 生成",
        });
      }
    } else {
      checks.push({
        name: "status.json",
        expected: "文件存在",
        actual: "不存在",
        ok: true,
        note: "跳过；运营循环启动后会生成",
      });
    }

    const failed = checks.filter((item) => !item.ok);
    if (JSON_OUTPUT) {
      console.log(
        JSON.stringify(
          {
            ok: failed.length === 0,
            owner: OWNER,
            db: DB_PATH,
            generatedAt: summary.generatedAt,
            capturedAt: summary.status.capturedAt,
            failed: failed.length,
            checks,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(`费用一致性自检 · owner=${OWNER} · db=${DB_PATH}`);
      console.log(`采集时间 ${summary.status.capturedAt ?? "—"}；状态 ${summary.status.state}`);
      for (const item of checks) {
        console.log(
          `${item.ok ? "PASS" : "FAIL"}  ${item.name}：存储/期望 ${String(item.expected)}，实际 ${String(item.actual)}${item.note ? `（${item.note}）` : ""}`,
        );
      }
      console.log(failed.length === 0 ? "全部一致。" : `有 ${failed.length} 项不一致。`);
    }
    process.exitCode = failed.length === 0 ? 0 : 1;
  } finally {
    handle.close();
  }
}

main();
