import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import { DeliveryCostForm } from "@/components/delivery-cost-form";
import { Icon } from "@/components/icon";
import { formatFen, localDateKey } from "@/lib/commerce";
import { capabilityLabel, deliveryOverview } from "@/modules/delivery";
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

export default async function DeliveryPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="交付与经营" permission="system:read" />;
  }

  const db = getDb();
  const now = new Date();
  const overview = deliveryOverview(db, session.sub, now);
  const analysis = overview.analysis;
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
    >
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

      <section className="panel admin-table-panel" aria-label="渠道登记">
        <div className="panel-heading">
          <div>
            <h2>渠道</h2>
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

      <section className="panel admin-table-panel" aria-label="交付方式">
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

      {canWrite ? (
        <DeliveryCostForm today={localDateKey(now)} costs={overview.costs} />
      ) : (
        <p>当前账号只能看经营数据，不能记开支。</p>
      )}

      <section className="panel admin-table-panel" aria-label="本月每日收支">
        <div className="panel-heading">
          <div>
            <h2>本月每日</h2>
            <p>按本地日期汇总，没有数就显示「—」。开支按分类记，最多的是
              {analysis.costByCategory.length > 0
                ? ` ${COST_CATEGORY_LABELS[analysis.costByCategory[0].category as keyof typeof COST_CATEGORY_LABELS] ?? analysis.costByCategory[0].category}。`
                : "还没有。"}</p>
          </div>
        </div>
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
      </section>
    </AdminPageShell>
  );
}
