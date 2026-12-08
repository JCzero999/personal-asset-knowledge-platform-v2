import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import type { AdminTocItem } from "@/components/admin-toc";
import { DeliveryCostForm } from "@/components/delivery-cost-form";
import { ListingAssetLinks } from "@/components/listing-asset-links";
import { ModelCostControls } from "@/components/model-cost-controls";
import { Icon } from "@/components/icon";
import { formatFen, localDateKey } from "@/lib/commerce";
import { formatDateTime } from "@/lib/content-format";
import {
  capabilityLabel,
  deliveryOverview,
  fetchListingAssetOverview,
  orderAttributionOverview,
} from "@/modules/delivery";
import type { OrderAttributionItem } from "@/modules/delivery";
import { modelCostPanel } from "@/modules/model-cost";
import { COST_CATEGORY_LABELS } from "@/lib/delivery";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

const MODEL_COST_SOURCE_LABELS = {
  api: "余额接口",
  page: "用量页",
  "api+page": "接口 + 用量页",
} as const;

const MODEL_COST_STATUS_LABELS = {
  ok: "正常",
  partial: "部分",
  skipped: "跳过",
  failed: "失败",
} as const;

const MODEL_COST_SOURCE_STATUS_LABELS = {
  ok: "正常",
  skipped: "跳过",
  failed: "失败",
  unavailable: "不可用",
} as const;

const TOC: readonly AdminTocItem[] = [
  { id: "delivery-overview", label: "本月概览" },
  { id: "delivery-channels", label: "销售渠道" },
  { id: "delivery-mediums", label: "交付方式" },
  { id: "delivery-orders", label: "订单归因" },
  { id: "delivery-listing-assets", label: "商品↔资产" },
  { id: "delivery-costs", label: "经营开支" },
  { id: "delivery-model-cost", label: "模型成本" },
  { id: "delivery-daily", label: "本月每日" },
];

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

export default async function DeliveryPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="交付与经营" permission="system:read" active="/admin/delivery" />;
  }

  const db = getDb();
  const now = new Date();
  const overview = deliveryOverview(db, session.sub, now);
  const attribution = orderAttributionOverview(db, session.sub);
  const listingAssets = await fetchListingAssetOverview(db, session.sub);
  const analysis = overview.analysis;
  const modelCost = modelCostPanel(db, session.sub, now);
  const canWrite = hasPermission(session, "settings:write");
  const vocabulary = listVocabulary(db);
  const mediumName = new Map(overview.mediums.map((item) => [item.id, item.name]));

  const stats = [
    { label: "本月收入", value: formatFen(analysis.revenueFen), icon: "database" as const },
    { label: "本月开支", value: formatFen(analysis.costFen), icon: "settings" as const },
    { label: "本月净额", value: formatFen(analysis.netFen), icon: "sparkles" as const },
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
      icon: "clock" as const,
    },
  ];

  return (
    <AdminPageShell
      session={session}
      active="/admin/delivery"
      kicker="系统 · 经营"
      title="交付与经营"
      description="左边看清现在靠哪个渠道卖、东西怎么到买家手里；右边按本月收入与开支算有没有回本。收入看板口径不变，成本不写进那块。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
      toc={TOC}
    >
      <section
        className="admin-zone admin-anchor"
        id="delivery-overview"
        aria-label="本月概览"
      >
        <div className="admin-zone-head">
          <h2>本月概览</h2>
          <p>先看本月收入、开支与净额；还差几单够本、离月目标还有多远也在这一区。</p>
        </div>

        <section className="admin-stats" aria-label="本月收支概览">
          {stats.map((item) => (
            <div className="admin-stat" key={item.label}>
              <span className="admin-stat-icon" aria-hidden="true">
                <Icon name={item.icon} size={18} />
              </span>
              <div>
                <strong>{item.value}</strong>
                <span>{item.label}</span>
              </div>
            </div>
          ))}
        </section>

        <section className="panel" aria-label="本月目标">
          <div className="panel-heading">
            <div>
              <h2>本月目标</h2>
              <p>
                目标 {formatFen(analysis.monthlyTargetFen)}，已做 {formatFen(analysis.revenueFen)}。
                {analysis.ordersToTarget === null
                  ? "还没有成交，所以算不出还差几单。"
                  : `按当前均价 ${formatFen(analysis.avgOrderFen ?? 0)}，还差 ${analysis.ordersToTarget} 单。`}
                本月还剩 {analysis.daysLeft} 天。
              </p>
            </div>
          </div>
        </section>
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="delivery-channels"
        aria-label="销售渠道"
      >
        <div className="panel-heading">
          <div>
            <h2>销售渠道</h2>
            <p>
              在用 {overview.activeCount} 个，计划中 {overview.plannedCount} 个。加新渠道只改
              <code> logic/channels.ts </code>，不动数据库。
            </p>
          </div>
        </div>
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
                  <td>{item.capabilities.map(capabilityLabel).join(" / ")}</td>
                  <td>{item.mediums.map((id) => mediumName.get(id) ?? id).join(" / ")}</td>
                  <td>{item.operator}</td>
                  <td>{item.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="delivery-mediums"
        aria-label="交付方式"
      >
        <div className="panel-heading">
          <div>
            <h2>交付方式</h2>
            <p>卖出去以后，东西以什么形式到买家手里。</p>
          </div>
        </div>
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
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="delivery-orders"
        aria-label="订单归因"
      >
        <div className="panel-heading">
          <div>
            <h2>订单归因</h2>
            <p>
              已归因 {attribution.attributed} 笔，待确认 {attribution.pending} 笔，未匹配{" "}
              {attribution.unmatched} 笔
              {attribution.manual > 0 ? `，手工记账 ${attribution.manual} 笔` : ""}
              。只加归因状态，收入金额与口径不变；待确认的单不猜，留给你确认。
            </p>
          </div>
        </div>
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
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有同步订单</strong>
              <p>本机工具同步成交订单后，会在这里显示已归因 / 待确认 / 未匹配。</p>
            </div>
          </div>
        ) : (
          <details className="admin-inline-details">
            <summary>最近订单（{Math.min(attribution.items.length, 20)} 笔）</summary>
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
                  {attribution.items.slice(0, 20).map((item) => (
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
          </details>
        )}

        <div className="panel-heading">
          <div>
            <h3>按资产</h3>
            <p>
              只计已经关联到资产的商品；没有关联的订单保持原状，不猜测。
              订单统计口径为{listingAssets.orderWindow}。
            </p>
          </div>
        </div>
        {listingAssets.assetTotals.length === 0 ? (
          <p className="form-hint">
            还没有商品关联资产。到下面的「商品↔资产」把卖出去的商品指到一个资产后，
            这里会出现该资产的订单数与成交额。
          </p>
        ) : (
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
                {listingAssets.assetTotals.map((item) => (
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
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="delivery-listing-assets"
        aria-label="商品与资产关联"
      >
        <div className="panel-heading">
          <div>
            <h2>商品 ↔ 资产</h2>
            <p>
              卖的就是资产。一个闲鱼商品最多关联一个资产；关联只影响归因展示，
              不改商品、订单金额与收入看板。解除关联只清空映射，不删除商品记录。
            </p>
          </div>
        </div>
        <ListingAssetLinks
          rows={listingAssets.rows}
          canWrite={canWrite}
          onSaleReason={listingAssets.onSale.ok ? null : listingAssets.onSale.reason}
          orderWindow={listingAssets.orderWindow}
        />
      </section>

      <section className="admin-zone admin-anchor" id="delivery-costs" aria-label="经营开支">
        <div className="admin-zone-head">
          <h2>经营开支</h2>
          <p>只记为了卖东西实际花出去的钱；开支写在这里，收入看板口径不变。</p>
        </div>
        {canWrite ? (
          <DeliveryCostForm today={localDateKey(now)} costs={overview.costs} />
        ) : (
          <p>当前账号只能看经营数据，不能记开支。</p>
        )}
      </section>

      <section
        className="admin-zone admin-anchor"
        id="delivery-model-cost"
        aria-label="模型成本"
      >
        <div className="admin-zone-head">
          <h2>模型成本</h2>
          <p>
            DeepSeek 当前余额与逐日用量自动归集。只在这里展示，不进入收入看板，也不自动写成经营开支。
            余额读官方接口；逐日费用由本机桥接只读打开用量页，读不到就记跳过。
          </p>
        </div>

        <section className="admin-stats" aria-label="模型成本概览">
          <div className="admin-stat">
            <span className="admin-stat-icon" aria-hidden="true">
              <Icon name="database" size={18} />
            </span>
            <div>
              <strong>
                {modelCost.latestBalance?.balanceFen !== null &&
                modelCost.latestBalance?.balanceFen !== undefined
                  ? formatFen(modelCost.latestBalance.balanceFen)
                  : "还没有余额"}
              </strong>
              <span>
                当前余额
                {modelCost.latestBalance
                  ? `（${modelCost.latestBalance.currency}）`
                  : ""}
              </span>
            </div>
          </div>
          <div className="admin-stat">
            <span className="admin-stat-icon" aria-hidden="true">
              <Icon name="sparkles" size={18} />
            </span>
            <div>
              <strong>{modelCost.monthDays > 0 ? formatFen(modelCost.monthCostFen) : "—"}</strong>
              <span>本月模型费用（{modelCost.monthDays} 天有数据）</span>
            </div>
          </div>
          <div className="admin-stat">
            <span className="admin-stat-icon" aria-hidden="true">
              <Icon name="clock" size={18} />
            </span>
            <div>
              <strong>
                {formatDateTime(
                  modelCost.lastSnapshot?.updatedAt ?? modelCost.latestRun?.finishedAt,
                )}
              </strong>
              <span>
                最后更新
                {modelCost.lastSnapshot
                  ? `（${MODEL_COST_SOURCE_LABELS[modelCost.lastSnapshot.source]}）`
                  : ""}
              </span>
            </div>
          </div>
          <div className="admin-stat">
            <span className="admin-stat-icon" aria-hidden="true">
              <Icon name="settings" size={18} />
            </span>
            <div>
              <strong>
                {modelCost.settings.enabled
                  ? `每天 ${String(modelCost.settings.syncHour).padStart(2, "0")}:00 后`
                  : "已关闭"}
              </strong>
              <span>自动采集</span>
            </div>
          </div>
        </section>

        {modelCost.latestRun &&
        (modelCost.latestRun.status === "skipped" || modelCost.latestRun.status === "failed") ? (
          <p className="form-hint">
            上次采集：{MODEL_COST_STATUS_LABELS[modelCost.latestRun.status]} ·{" "}
            {modelCost.latestRun.reason ?? "没有可读原因"}（余额{" "}
            {MODEL_COST_SOURCE_STATUS_LABELS[modelCost.latestRun.balanceStatus]}，用量{" "}
            {MODEL_COST_SOURCE_STATUS_LABELS[modelCost.latestRun.usageStatus]}）
          </p>
        ) : null}

        <section className="panel admin-table-panel" aria-label="最近 7 天模型费用">
          <div className="panel-heading">
            <div>
              <h2>最近 7 天每日费用</h2>
              <p>
                费用按 DeepSeek 用量页显示的金额记，单位元；token 读不到时显示「—」。
                本月合计只累加已采集到的日期。
              </p>
            </div>
          </div>
          {modelCost.recentDays.length === 0 ? (
            <div className="empty-state">
              <div className="empty-copy">
                <strong>还没有模型费用数据</strong>
                <p>
                  到点自动采集，或点下方「立即采集一次」。没配置 DeepSeek Key /
                  本机桥接未启动 / 用量页需要登录时会记跳过，不写假数。
                </p>
              </div>
            </div>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    <th scope="col">费用</th>
                    <th scope="col">输入 tokens</th>
                    <th scope="col">输出 tokens</th>
                    <th scope="col">合计 tokens</th>
                    <th scope="col">来源</th>
                    <th scope="col">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {modelCost.recentDays.map((day) => (
                    <tr key={day.id}>
                      <td>{day.snapshotDate}</td>
                      <td>{day.dailyCostFen === null ? "—" : formatFen(day.dailyCostFen)}</td>
                      <td>
                        {day.dailyInputTokens === null
                          ? "—"
                          : day.dailyInputTokens.toLocaleString("zh-CN")}
                      </td>
                      <td>
                        {day.dailyOutputTokens === null
                          ? "—"
                          : day.dailyOutputTokens.toLocaleString("zh-CN")}
                      </td>
                      <td>
                        {day.dailyTotalTokens === null
                          ? "—"
                          : day.dailyTotalTokens.toLocaleString("zh-CN")}
                      </td>
                      <td>{MODEL_COST_SOURCE_LABELS[day.source]}</td>
                      <td>{MODEL_COST_STATUS_LABELS[day.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {canWrite ? (
          <ModelCostControls settings={modelCost.settings} />
        ) : (
          <p>当前账号只能看模型成本，不能改自动采集开关。</p>
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="delivery-daily"
        aria-label="本月每日收支"
      >
        <div className="panel-heading">
          <div>
            <h2>本月每日收支</h2>
            <p>
              按本地日期汇总，没有数就显示「—」。开支按分类记，最多的是
              {analysis.costByCategory.length > 0
                ? ` ${COST_CATEGORY_LABELS[analysis.costByCategory[0].category as keyof typeof COST_CATEGORY_LABELS] ?? analysis.costByCategory[0].category}。`
                : "还没有。"}
            </p>
          </div>
        </div>
        <details className="admin-inline-details">
          <summary>每日明细（{analysis.daily.length} 天）</summary>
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
        </details>
      </section>
    </AdminPageShell>
  );
}
