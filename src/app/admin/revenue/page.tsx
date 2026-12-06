import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import { RevenueEntryForm } from "@/components/revenue-entry-form";
import { Icon } from "@/components/icon";
import {
  formatFen,
  localDateKey,
  type CommerceListingView,
} from "@/lib/commerce";
import { listCommerceListings, listRevenueEntries, revenueSummary } from "@/modules/studio";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function RevenuePage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="收入看板" permission="system:read" />;
  }

  const db = getDb();
  const now = new Date();
  const summary = revenueSummary(db, session.sub, now);
  const entries = listRevenueEntries(db, session.sub, 50);
  const canWrite = hasPermission(session, "settings:write");
  const listings = listCommerceListings(db, session.sub);
  const linkable: CommerceListingView[] = listings.filter(
    (item) => item.state === "listed" || item.state === "delisted",
  );
  const vocabulary = listVocabulary(db);

  const stats = [
    { label: "今日收入", value: summary.todayFen, icon: "clock" as const },
    { label: "近 7 天", value: summary.last7Fen, icon: "database" as const },
    { label: "近 30 天", value: summary.last30Fen, icon: "book" as const },
    { label: "累计", value: summary.totalFen, icon: "sparkles" as const },
  ];

  return (
    <AdminPageShell
      session={session}
      active="/admin/revenue"
      kicker="系统 · 收入"
      title="收入看板"
      description="这一期只记闲鱼每天的收入。AI 成本和其他开支先不放进这块看板。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
    >
      <section className="admin-stats" aria-label="收入概览">
        {stats.map((item) => (
          <div className="admin-stat" key={item.label}>
            <span className="admin-stat-icon" aria-hidden="true">
              <Icon name={item.icon} size={18} />
            </span>
            <div>
              <strong>{formatFen(item.value)}</strong>
              <span>{item.label}</span>
            </div>
          </div>
        ))}
      </section>

      {canWrite ? (
        <RevenueEntryForm
          today={localDateKey(now)}
          listings={linkable.map((item) => ({
            id: item.id,
            label: `${item.packTitle} · ${formatFen(item.priceFen)}`,
          }))}
        />
      ) : (
        <p>当前账号只能看收入，不能记账。</p>
      )}

      <section className="panel admin-table-panel" aria-label="最近 30 天每日收入">
        <div className="panel-heading">
          <div>
            <h2>最近 30 天</h2>
            <p>按本地日期汇总。没有收入的日子显示「—」。</p>
          </div>
          <div className="panel-heading-actions">
            <Link className="text-button" href="/admin/generated-packs">去生成知识包</Link>
          </div>
        </div>
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">日期</th>
                <th scope="col">收入</th>
              </tr>
            </thead>
            <tbody>
              {[...summary.days].reverse().map((day) => (
                <tr key={day.date}>
                  <td>{day.date}</td>
                  <td>{day.amountFen > 0 ? formatFen(day.amountFen) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel admin-table-panel" aria-label="最近收入记录">
        <div className="panel-heading">
          <div>
            <h2>最近记录</h2>
            <p>共 {summary.entryCount} 笔。一条记录就是一笔收入，不在这里记支出。</p>
          </div>
        </div>
        {entries.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有收入记录</strong>
              <p>卖出后在上面记一笔；有订单号可以顺手填上，防止重复入账。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">日期</th>
                  <th scope="col">金额</th>
                  <th scope="col">订单号</th>
                  <th scope="col">关联知识包</th>
                  <th scope="col">备注</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const listing = listings.find((item) => item.id === entry.listingId);
                  return (
                    <tr key={entry.id}>
                      <td>{entry.entryDate}</td>
                      <td>{formatFen(entry.amountFen)}</td>
                      <td>{entry.externalOrderId ?? "—"}</td>
                      <td>{listing ? listing.packTitle : "—"}</td>
                      <td>{entry.note ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AdminPageShell>
  );
}
