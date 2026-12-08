"use client";

import { useEffect, useState } from "react";

import { callJson } from "@/lib/api-fetch";
import { formatFen } from "@/lib/commerce";
import { formatDateTime } from "@/lib/content-format";
import type { CostChannelView, CostDashboardView } from "@/modules/model-cost";

/** 页面每 5 分钟拉一次只读接口，不整页刷新。 */
const POLL_MS = 5 * 60 * 1000;

const RUN_STATUS_LABELS = {
  ok: "正常",
  failed: "失败",
  skipped: "跳过",
  never: "未运行",
} as const;

function lastUpdateLabel(channel: CostChannelView): string {
  if (!channel.lastCapturedAt) {
    return channel.staleReason ? `未采集：${channel.staleReason}` : "还没有采集";
  }
  if (channel.freshness === "realtime") return "实时";
  if (channel.freshness === "stale") {
    return `数据滞后：${channel.staleReason ?? "超过 30 分钟没有新快照"}`;
  }
  return formatDateTime(channel.lastCapturedAt);
}

function channelStatusLabel(channel: CostChannelView): string {
  if (!channel.enabled) return "已停用";
  if (channel.lastStatus === "ok") return "正常";
  if (channel.lastStatus === "never") return "未运行";
  return RUN_STATUS_LABELS[channel.lastStatus];
}

function fenOrDash(fen: number | null): string {
  return fen === null ? "—" : formatFen(fen);
}

/**
 * 花费看板（ADR-105）。
 *
 * 展示各渠道余额、今日消耗、近 7 天每日消耗与最后更新时间；每 5 分钟
 * 拉一次 `/api/admin/costs`，失败保留上一份数据。这里只读，不写收入，
 * 也不触发采集。
 */
export function CostDashboard({ initial }: { initial: CostDashboardView }) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      setLoading(true);
      const call = await callJson<CostDashboardView>("/api/admin/costs");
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

  const channels = data.channels;
  const primary = channels.find((channel) => channel.enabled) ?? channels[0] ?? null;
  const dayColumns = channels.slice(0, 6);

  return (
    <div className="cost-dashboard">
      <section className="admin-stats" aria-label="花费概览">
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            ¥
          </span>
          <div>
            <strong>{primary ? fenOrDash(primary.balanceFen) : "—"}</strong>
            <span>
              {primary ? `${primary.name} 当前余额（${primary.currency}）` : "当前余额"}
            </span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            ↓
          </span>
          <div>
            <strong>{primary ? fenOrDash(primary.todayConsumptionFen) : "—"}</strong>
            <span>今日消耗（不含充值）</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            7
          </span>
          <div>
            <strong>{primary ? fenOrDash(primary.sevenDayConsumptionFen) : "—"}</strong>
            <span>近 7 天消耗</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            ⏱
          </span>
          <div>
            <strong>{primary ? lastUpdateLabel(primary) : "还没有采集"}</strong>
            <span>上次更新（每 5 分钟自动刷新）</span>
          </div>
        </div>
      </section>

      {error ? <p className="form-error">刷新失败：{error}（显示上一份数据）</p> : null}

      {channels.length === 0 ? (
        <div className="empty-state">
          <div className="empty-copy">
            <strong>还没有渠道配置</strong>
            <p>运营循环第一次运行时会登记 DeepSeek，之后按轮询间隔自动取余额。</p>
          </div>
        </div>
      ) : (
        <>
          <section className="panel admin-table-panel" aria-label="各渠道最新余额">
            <div className="panel-heading">
              <div>
                <h2>渠道</h2>
                <p>
                  每行一个渠道。以后加渠道只需要登记配置与取数函数，这张表和页面不用改。
                  只展示余额与消耗，不写收入看板。
                </p>
              </div>
            </div>
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">渠道</th>
                    <th scope="col">状态</th>
                    <th scope="col">余额</th>
                    <th scope="col">今日消耗</th>
                    <th scope="col">今日充值</th>
                    <th scope="col">上次更新</th>
                    <th scope="col">轮询</th>
                  </tr>
                </thead>
                <tbody>
                  {channels.map((channel) => (
                    <tr key={channel.code}>
                      <td>{channel.name}</td>
                      <td>
                        {channelStatusLabel(channel)}
                        {channel.lastStatus !== "ok" && channel.lastReason ? (
                          <span className="form-hint">（{channel.lastReason}）</span>
                        ) : null}
                      </td>
                      <td>{fenOrDash(channel.balanceFen)}</td>
                      <td>{fenOrDash(channel.todayConsumptionFen)}</td>
                      <td>
                        {channel.todayRechargeFen > 0
                          ? formatFen(channel.todayRechargeFen)
                          : "—"}
                      </td>
                      <td>{lastUpdateLabel(channel)}</td>
                      <td>{channel.pollIntervalMinutes} 分钟</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel admin-table-panel" aria-label="近 7 天每日消耗">
            <div className="panel-heading">
              <div>
                <h2>近 7 天每日消耗</h2>
                <p>
                  按本机日期汇总；余额下降才计消耗，充值单独标出，不冲减消耗。
                  当天没有快照显示「—」，余额没变显示 0.00 元。
                </p>
              </div>
            </div>
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    {dayColumns.map((channel) => (
                      <th scope="col" key={channel.code}>
                        {channel.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.days.map((date) => (
                    <tr key={date}>
                      <td>{date}</td>
                      {dayColumns.map((channel) => {
                        const day = channel.days.find((item) => item.date === date);
                        return (
                          <td key={channel.code}>
                            {day?.consumptionFen === null || day?.consumptionFen === undefined
                              ? "—"
                              : formatFen(day.consumptionFen)}
                            {day && day.rechargeFen > 0 ? (
                              <span className="form-hint">
                                （充值 +{formatFen(day.rechargeFen)}）
                              </span>
                            ) : null}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <p className="form-hint">
        数据时间 {formatDateTime(data.generatedAt)}
        {loading ? " · 正在刷新…" : ""}
        。只读接口，不触发采集；余额只降不增时把增量单独记为充值。
      </p>
    </div>
  );
}
