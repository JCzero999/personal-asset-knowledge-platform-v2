"use client";

import { useEffect, useState } from "react";

import { callJson } from "@/lib/api-fetch";
import { formatFen } from "@/lib/commerce";
import { formatDateTime } from "@/lib/content-format";
import type { ModelCostSummaryView } from "@/modules/model-cost";

/** 页面每 5 分钟拉一次只读接口，不整页刷新。 */
const POLL_MS = 5 * 60 * 1000;

function fenOrDash(fen: number | null | undefined): string {
  return fen === null || fen === undefined ? "—" : formatFen(fen);
}

function countText(value: number | null | undefined): string {
  return value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("zh-CN").format(value);
}

function shortDate(date: string): string {
  return date.slice(5);
}

function modelStatusText(item: ModelCostSummaryView): string {
  if (item.status.login === "missing") {
    return `需重新登录 DeepSeek 平台：${item.status.reason ?? "登录信息已失效"}`;
  }
  if (item.status.state === "never") {
    return `还没有同步到用量：${item.status.reason ?? "等待第一次采集"}`;
  }
  if (item.status.stale) {
    return `数据可能不是最新：${item.status.reason ?? "最近一次采集没有成功"}（显示上次成功采集）`;
  }
  return "已与 DeepSeek 用量页同步（GMT+8，页面数据可能延迟 5 分钟）";
}

/**
 * 花费看板（ADR-117）。
 *
 * 只展示 `modelCostSummary` 的统一口径：充值余额、累计消费、近 30 天
 * 消费 / 请求 / Tokens、按模型拆分与每日图。每 5 分钟拉一次
 * `/api/admin/costs/summary`，失败保留上一份数据；这里不做任何余额差
 * 或快照求和，累计消费只取最新值。
 */
export function CostDashboard({ initial }: { initial: ModelCostSummaryView }) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      setLoading(true);
      const call = await callJson<ModelCostSummaryView>("/api/admin/costs/summary");
      if (cancelled) return;
      setLoading(false);
      if (!call.ok) {
        setError(call.message);
        return;
      }
      setData(call.data);
      setError(null);
    }

    const timer = window.setInterval(() => {
      void refresh();
    }, POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const status = data.status;
  const maxDayFen = Math.max(...data.daily.map((day) => day.amountFen), 1);
  const hasData = status.state !== "never" || data.cumulativeCostFen !== null;

  return (
    <div className="cost-dashboard">
      <p className={status.login === "missing" ? "form-error" : "form-hint"}>
        {modelStatusText(data)}
        {status.capturedAt
          ? ` · 最后成功采集 ${formatDateTime(status.capturedAt)}`
          : ""}
        {loading ? " · 正在刷新…" : ""}
      </p>

      {error ? <p className="form-error">刷新失败：{error}（显示上一份数据）</p> : null}

      <section className="admin-stats" aria-label="花费概览">
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            ¥
          </span>
          <div>
            <strong>{fenOrDash(data.balance.normalFen)}</strong>
            <span>
              充值余额
              {data.balance.bonusFen && data.balance.bonusFen > 0
                ? `（另有赠送 ${fenOrDash(data.balance.bonusFen)}）`
                : ""}
            </span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            ∑
          </span>
          <div>
            <strong>{fenOrDash(data.cumulativeCostFen)}</strong>
            <span>累计消费金额（官方累计口径，取最新值）</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            30
          </span>
          <div>
            <strong>{fenOrDash(data.period.costFen)}</strong>
            <span>
              近 {data.period.days} 天消费 · {countText(data.period.requests)} 次请求
            </span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            T
          </span>
          <div>
            <strong>{countText(data.period.tokens)}</strong>
            <span>近 {data.period.days} 天 Tokens</span>
          </div>
        </div>
      </section>

      {!hasData ? (
        <div className="empty-state">
          <div className="empty-copy">
            <strong>还没有 DeepSeek 用量数据</strong>
            <p>
              运营循环每 10 分钟通过本机桥接读取一次 platform.deepseek.com
              用量页；只要主人已在该浏览器登录，第一次采集后这里就会出现。
            </p>
          </div>
        </div>
      ) : (
        <>
          <section className="panel admin-table-panel" aria-label="按模型拆分">
            <div className="panel-heading">
              <div>
                <h2>按模型拆分</h2>
                <p>
                  时间范围 {data.period.startDate} 至 {data.period.endDate}（GMT+8）。
                  服务工具（server-tool-search / server-tool-fetch）只计请求次数，
                  没有 Tokens。
                </p>
              </div>
            </div>
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">模型 / 服务</th>
                    <th scope="col">API 请求次数</th>
                    <th scope="col">Tokens</th>
                    <th scope="col">消费金额</th>
                  </tr>
                </thead>
                <tbody>
                  {data.models.length === 0 ? (
                    <tr>
                      <td colSpan={4}>这段时间还没有可读的模型用量。</td>
                    </tr>
                  ) : (
                    data.models.map((item) => (
                      <tr key={item.model}>
                        <td>{item.model}</td>
                        <td>{countText(item.requests)}</td>
                        <td>{item.tokens > 0 ? countText(item.tokens) : "—"}</td>
                        <td>{fenOrDash(item.amountFen)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel cost-chart-panel" aria-label="每日消费">
            <div className="panel-heading">
              <div>
                <h2>每日消费</h2>
                <p>
                  与用量页柱状图同口径：{data.period.startDate} 至{" "}
                  {data.period.endDate}（GMT+8）。最高一天{" "}
                  {fenOrDash(maxDayFen)}。
                </p>
              </div>
            </div>
            <div className="cost-chart-scroll">
              <div
                className="cost-bars"
                role="img"
                aria-label={`${data.period.startDate} 至 ${data.period.endDate} 每日消费柱状图`}
              >
                {data.daily.map((day) => {
                  const height =
                    day.amountFen === 0 ? 0 : Math.max(3, (day.amountFen / maxDayFen) * 100);
                  return (
                    <div className="cost-bar" key={day.date}>
                      <span
                        className="cost-bar-fill"
                        style={{ height: `${height}%` }}
                        title={`${day.date}：${formatFen(day.amountFen)} · ${countText(day.requests)} 次请求 · ${countText(day.tokens)} Tokens`}
                      />
                      <span className="cost-bar-label">{shortDate(day.date)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </>
      )}

      <p className="form-hint">
        数据时间 {formatDateTime(data.generatedAt)}；来源 platform.deepseek.com
        用量页（GMT+8，页面本身可能延迟 5 分钟）。只读接口，不触发采集。
      </p>
    </div>
  );
}
