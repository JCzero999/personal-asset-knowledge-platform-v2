"use client";

import { useState } from "react";

import { callJson } from "@/lib/api-fetch";
import { formatFen, localDateKey } from "@/lib/commerce";
import { formatDateTime } from "@/lib/content-format";
import { COST_CATEGORY_LABELS } from "@/lib/delivery";
import type { DeliveryPanelData } from "@/lib/operation-panel-data";
import type { OrderAttributionItem } from "@/modules/delivery";

import { DeliveryCostForm } from "../delivery-cost-form";
import { ListingAssetLinks } from "../listing-asset-links";

const CHANNEL_STATE_LABELS = {
  active: "在用",
  planned: "计划中",
  paused: "暂停",
} as const;

const ATTRIBUTION_STATUS_LABELS = {
  attributed: "已归因",
  pending: "待确认",
  unmatched: "未匹配",
  manual: "手工记账",
} as const;

function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="og-drawer-desc">{children}</p>;
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="empty-state">
      <div className="empty-copy">
        <strong>{title}</strong>
        <p>{hint}</p>
      </div>
    </div>
  );
}

function attributionDetail(item: OrderAttributionItem): string {
  if (item.status === "attributed") return item.listingTitle ?? "已关联 listing";
  if (item.status === "manual") return "手工记账，没有订单商品信息";
  if (item.reason === "ready_to_backfill") {
    return `可回填：${item.candidates[0]?.title ?? "—"}（运行 npm run delivery:map-orders -- --apply）`;
  }
  if (item.reason === "multiple_candidates") {
    return `命中多条：${item.candidates.map((candidate) => candidate.title).join(" / ")}`;
  }
  if (item.reason === "low_confidence") {
    return `低置信候选：${item.candidates.map((candidate) => candidate.title).join(" / ")}`;
  }
  if (item.reason === "no_title") return "订单没有商品标题";
  return "没有匹配的 listing";
}

interface SyncOutcome {
  status: "ok" | "failed" | "skipped" | "never";
  reason: string | null;
  balanceFen: number | null;
  dailyCostFen: number | null;
  snapshotCount: number;
}

function CostSyncButton({ onChanged }: { onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sync() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<SyncOutcome>("/api/admin/model-cost/sync", { method: "POST" });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (call.data.status === "ok") {
      setMessage(
        `已同步：余额 ${call.data.balanceFen === null ? "—" : formatFen(call.data.balanceFen)}，` +
          `今日消耗 ${call.data.dailyCostFen === null ? "—" : formatFen(call.data.dailyCostFen)}。`,
      );
    } else {
      setMessage(call.data.reason ?? "这次没有新的费用快照。");
    }
    onChanged();
  }

  return (
    <div className="og-panel-actions">
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void sync()}>
        {busy ? "同步中…" : "同步余额与消耗"}
      </button>
      {message ? <p className="admin-action-note">{message}</p> : null}
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
    </div>
  );
}

export function DeliveryOverviewSection({
  data,
  canWrite,
  onChanged,
}: {
  data: DeliveryPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const overview = data.overview;
  const analysis = overview.analysis;
  const mediumName = new Map(overview.mediums.map((item) => [item.id, item.name]));

  const stats = [
    { label: "本月收入", value: formatFen(analysis.revenueFen) },
    { label: "本月开支", value: formatFen(analysis.costFen) },
    { label: "本月净额", value: formatFen(analysis.netFen) },
    {
      label: "还差几单够本",
      value:
        analysis.revenueFen === 0 && analysis.costFen === 0
          ? "还没有收支"
          : analysis.breakeven
            ? "已够本"
            : analysis.ordersToBreakeven === null
              ? "还没成交价"
              : `${analysis.ordersToBreakeven} 单`,
    },
  ];

  return (
    <div className="og-panel-table">
      <PanelNote>
        目标 {formatFen(analysis.monthlyTargetFen)}，已做 {formatFen(analysis.revenueFen)}。
        {analysis.ordersToTarget === null
          ? "还没有成交，所以算不出还差几单。"
          : `按当前均价 ${formatFen(analysis.avgOrderFen ?? 0)}，还差 ${analysis.ordersToTarget} 单。`}
        本月还剩 {analysis.daysLeft} 天。收入看板口径不变，这里不改收入。
      </PanelNote>

      <section className="og-stat-grid" aria-label="本月收支概览">
        {stats.map((item) => (
          <div className="og-stat" key={item.label}>
            <strong>{item.value}</strong>
            <span>{item.label}</span>
          </div>
        ))}
      </section>

      <div className="og-panel-actions">
        {canWrite ? <CostSyncButton onChanged={onChanged} /> : null}
        <a className="text-button" href="/admin/revenue">
          打开收入看板
        </a>
      </div>

      <h3 className="og-panel-subhead">销售渠道（{overview.activeCount} 个在用 / {overview.plannedCount} 个计划中）</h3>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">渠道</th>
              <th scope="col">状态</th>
              <th scope="col">能做什么</th>
              <th scope="col">交付方式</th>
              <th scope="col">由谁执行</th>
              <th scope="col">说明</th>
            </tr>
          </thead>
          <tbody>
            {overview.channels.map((item) => (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{CHANNEL_STATE_LABELS[item.state]}</td>
                <td>{item.capabilities.join(" / ")}</td>
                <td>{item.mediums.map((id) => mediumName.get(id) ?? id).join(" / ")}</td>
                <td>{item.operator}</td>
                <td>{item.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="og-panel-subhead">交付方式</h3>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">方式</th>
              <th scope="col">类型</th>
              <th scope="col">状态</th>
              <th scope="col">说明</th>
            </tr>
          </thead>
          <tbody>
            {overview.mediums.map((item) => (
              <tr key={item.id}>
                <td>{item.name}</td>
                <td>{item.kind === "link" ? "链接" : item.kind === "text" ? "文字" : "邮件"}</td>
                <td>{CHANNEL_STATE_LABELS[item.state]}</td>
                <td>{item.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DeliveryDailySection({
  data,
  canWrite,
  onChanged,
}: {
  data: DeliveryPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const analysis = data.overview.analysis;
  const today = localDateKey(new Date());

  return (
    <div className="og-panel-table">
      <PanelNote>
        按本地日期汇总，没有数就显示「—」。开支按分类记，最多的是
        {analysis.costByCategory.length > 0
          ? ` ${COST_CATEGORY_LABELS[analysis.costByCategory[0].category as keyof typeof COST_CATEGORY_LABELS] ?? analysis.costByCategory[0].category}。`
          : "还没有。"}
      </PanelNote>
      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">日期</th>
              <th scope="col">收入</th>
              <th scope="col">开支</th>
              <th scope="col">净额</th>
            </tr>
          </thead>
          <tbody>
            {[...analysis.daily].reverse().map((day) => (
              <tr key={day.date}>
                <td>{day.date}</td>
                <td>{day.revenueFen > 0 ? formatFen(day.revenueFen) : "—"}</td>
                <td>{day.costFen > 0 ? formatFen(day.costFen) : "—"}</td>
                <td>{day.revenueFen === 0 && day.costFen === 0 ? "—" : formatFen(day.netFen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="og-panel-subhead">记一笔开支（同时更新本月收支）</h3>
      {canWrite ? (
        <DeliveryCostForm today={today} costs={data.overview.costs} onChanged={onChanged} />
      ) : (
        <p className="og-drawer-empty">当前账号只能看，不能记开支。</p>
      )}
    </div>
  );
}

interface OrderSyncView {
  skipped: boolean;
  reason: string | null;
  fetched: number;
  created: number;
  duplicated: number;
  attributed: number;
  pending: number;
  unmatched: number;
}

export function DeliveryOrdersSection({
  data,
  canWrite,
  onChanged,
}: {
  data: DeliveryPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const attribution = data.attribution;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function sync() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<OrderSyncView>("/api/admin/delivery/orders/sync", {
      method: "POST",
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      call.data.skipped
        ? call.data.reason ?? "本机工具未连接，跳过同步。"
        : `同步完成：抓到 ${call.data.fetched} 笔，新增 ${call.data.created} 笔，重复 ${call.data.duplicated} 笔。`,
    );
    onChanged();
  }

  return (
    <div className="og-panel-table">
      <PanelNote>
        已归因 {attribution.attributed} 笔，待确认 {attribution.pending} 笔，未匹配{" "}
        {attribution.unmatched} 笔
        {attribution.manual > 0 ? `，手工记账 ${attribution.manual} 笔` : ""}。
        只加归因状态，收入金额与口径不变；待确认的单不猜，留给你确认。
      </PanelNote>

      <div className="og-panel-actions">
        {canWrite ? (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void sync()}>
            {busy ? "同步中…" : "同步订单"}
          </button>
        ) : null}
        <span className="field-note">从本机闲鱼工具回写；未连接时只记跳过，不报错。</span>
      </div>
      {message ? <p className="admin-action-note">{message}</p> : null}
      {error ? (
        <p className="admin-action-note is-error" role="alert">
          {error}
        </p>
      ) : null}

      {attribution.pendingItems.length > 0 ? (
        <div className="empty-copy">
          <strong>待人工确认 {attribution.pendingItems.length} 笔</strong>
          <ul>
            {attribution.pendingItems.slice(0, 10).map((item) => (
              <li key={item.entryId}>
                {item.entryDate} · {item.externalOrderId ?? "无订单号"} ·{" "}
                {item.title || "无商品标题"}：{attributionDetail(item)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {attribution.items.length === 0 ? (
        <Empty
          title="还没有同步订单"
          hint="本机工具同步成交订单后，或点上面的「同步订单」，这里会显示已归因 / 待确认 / 未匹配。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">日期</th>
                <th scope="col">订单号</th>
                <th scope="col">商品标题</th>
                <th scope="col">金额</th>
                <th scope="col">归因状态</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {attribution.items.slice(0, 50).map((item) => (
                <tr key={item.entryId}>
                  <td>{item.entryDate}</td>
                  <td>{item.externalOrderId ?? "—"}</td>
                  <td>{item.title || "—"}</td>
                  <td>{formatFen(item.amountFen)}</td>
                  <td>{ATTRIBUTION_STATUS_LABELS[item.status]}</td>
                  <td>{attributionDetail(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function DeliveryListingAssetsSection({
  data,
  canWrite,
  onChanged,
}: {
  data: DeliveryPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const listing = data.listingAssets;
  return (
    <div className="og-panel-table">
      <PanelNote>
        卖的就是资产。一个闲鱼商品最多关联一个资产；关联只影响归因展示，
        不改商品、订单金额与收入看板。解除关联只清空映射，不删除商品记录。
        订单统计口径为 {listing.orderWindow}。
      </PanelNote>

      {listing.assetTotals.length > 0 ? (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">资产</th>
                <th scope="col">商品数</th>
                <th scope="col">订单数</th>
                <th scope="col">成交额</th>
              </tr>
            </thead>
            <tbody>
              {listing.assetTotals.map((item) => (
                <tr key={item.assetObjectId}>
                  <td>{item.assetTitle}</td>
                  <td>{item.productCount}</td>
                  <td>{item.orderCount}</td>
                  <td>{item.amountFen > 0 ? formatFen(item.amountFen) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="og-drawer-empty">
          还没有商品关联资产。把卖出去的商品指到一个资产后，这里会出现该资产的订单数与成交额。
        </p>
      )}

      <ListingAssetLinks
        rows={listing.rows}
        canWrite={canWrite}
        onSaleReason={listing.onSale.ok ? null : listing.onSale.reason}
        orderWindow={listing.orderWindow}
        onChanged={onChanged}
      />
    </div>
  );
}

export function DeliveryCostsSection({
  data,
  canWrite,
  onChanged,
}: {
  data: DeliveryPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const today = localDateKey(new Date());
  if (!canWrite) {
    return (
      <div className="og-panel-table">
        <PanelNote>当前账号只能看，不能记开支。</PanelNote>
        <Empty
          title="没有记账权限"
          hint="需要「修改系统设置」权限才能记或删除经营开支。"
        />
      </div>
    );
  }
  return (
    <div className="og-panel-fill">
      <PanelNote>
        只记为了卖东西实际花出去的钱。开支写在这里，收入看板口径不变。
        共 {data.overview.costs.length} 笔，记错了可以直接删。
      </PanelNote>
      <DeliveryCostForm today={today} costs={data.overview.costs} onChanged={onChanged} />
    </div>
  );
}

function freshnessLabel(channel: DeliveryPanelData["costs"]["channels"][number]): string {
  if (!channel.lastCapturedAt) {
    return channel.staleReason ? `未采集：${channel.staleReason}` : "还没有采集";
  }
  if (channel.freshness === "realtime") return "实时";
  if (channel.freshness === "stale") {
    return `数据滞后：${channel.staleReason ?? "超过 30 分钟没有新快照"}`;
  }
  return formatDateTime(channel.lastCapturedAt);
}

export function CostSection({
  data,
  mode,
  canWrite,
  onChanged,
}: {
  data: DeliveryPanelData;
  mode: "balance" | "today" | "seven-day";
  canWrite: boolean;
  onChanged: () => void;
}) {
  const channels = data.costs.channels;

  return (
    <div className="og-panel-table">
      <PanelNote>
        {mode === "balance"
          ? "最近一次成功快照的余额；超过 30 分钟标数据滞后。充值单独计，不冲减消耗。"
          : mode === "today"
            ? "今日消耗 = 当天首条余额 − 当天最新余额；充值单独标出，不计入消耗。"
            : "近 7 天每日消耗与充值；跨天重置，不累计到无限长。"}
        只在这里展示，不进入收入看板，也不自动写成经营开支。
      </PanelNote>

      {canWrite ? <CostSyncButton onChanged={onChanged} /> : null}

      {channels.length === 0 ? (
        <Empty
          title="还没有渠道配置"
          hint="运营循环第一次运行时会登记 DeepSeek，之后按轮询间隔自动取余额。"
        />
      ) : mode === "seven-day" ? (
        channels.map((channel) => (
          <section key={channel.code} className="og-cost-block">
            <h3 className="og-panel-subhead">
              {channel.name} · 近 7 天（{channel.currency}）
            </h3>
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    <th scope="col">消耗</th>
                    <th scope="col">充值</th>
                    <th scope="col">余额</th>
                    <th scope="col">快照数</th>
                  </tr>
                </thead>
                <tbody>
                  {channel.days.map((day) => (
                    <tr key={day.date}>
                      <td>{day.date}</td>
                      <td>{day.consumptionFen === null ? "—" : formatFen(day.consumptionFen)}</td>
                      <td>{day.rechargeFen > 0 ? formatFen(day.rechargeFen) : "—"}</td>
                      <td>{day.balanceFen === null ? "—" : formatFen(day.balanceFen)}</td>
                      <td>{day.snapshots}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">渠道</th>
                <th scope="col">状态</th>
                {mode === "balance" ? (
                  <>
                    <th scope="col">余额</th>
                    <th scope="col">币种</th>
                  </>
                ) : (
                  <>
                    <th scope="col">今日消耗</th>
                    <th scope="col">今日充值</th>
                  </>
                )}
                <th scope="col">上次更新</th>
              </tr>
            </thead>
            <tbody>
              {channels.map((channel) => (
                <tr key={channel.code}>
                  <td>{channel.name}</td>
                  <td>
                    {channel.enabled ? "在用" : "已停用"}
                    {channel.lastStatus !== "ok" && channel.lastReason ? (
                      <span className="field-note">（{channel.lastReason}）</span>
                    ) : null}
                  </td>
                  {mode === "balance" ? (
                    <>
                      <td>{channel.balanceFen === null ? "—" : formatFen(channel.balanceFen)}</td>
                      <td>{channel.currency}</td>
                    </>
                  ) : (
                    <>
                      <td>
                        {channel.todayConsumptionFen === null
                          ? "—"
                          : formatFen(channel.todayConsumptionFen)}
                      </td>
                      <td>
                        {channel.todayRechargeFen > 0 ? formatFen(channel.todayRechargeFen) : "—"}
                      </td>
                    </>
                  )}
                  <td>{freshnessLabel(channel)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
