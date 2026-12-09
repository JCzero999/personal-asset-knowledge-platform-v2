import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import { LoginStatusRefresh } from "@/components/login-status-refresh";
import { formatLocalStamp, latestLoginStatuses, listRecentLoginSnapshots } from "@/modules/media";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCE_LABEL: Record<string, string> = {
  "ops-loop": "运营循环每日检测",
  manual: "页面立即刷新",
  "pre-publish": "发布前预检",
};

export default async function MediaLoginStatusPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return (
      <AdminForbidden
        session={session}
        area="登录状态"
        permission="system:read"
        active="/admin/media/login-status"
      />
    );
  }

  const db = getDb();
  const canWrite = hasPermission(session, "settings:write");
  const statuses = latestLoginStatuses(db, session.sub);
  const snapshots = listRecentLoginSnapshots(db, session.sub, 60);
  const missing = statuses.filter(
    (item) => item.kind === "account" && item.status === "missing",
  );

  return (
    <AdminPageShell
      session={session}
      active="/admin/media/login-status"
      kicker="系统 · 运营"
      title="登录状态"
      description="抖音、小红书、视频号、公众号、闲鱼、DeepSeek 平台与本机 RAGFlow / LightRAG 的最新登录或可用状态。只做只读探活：不自动扫码、不存 Cookie 或 token、不绕过平台风控；拿不到就标「未知」并写原因。"
    >
      <p className="operations-health" aria-label="登录状态概况">
        {missing.length > 0 ? (
          <span className="health-warn">
            有 {missing.length} 个平台未登录：{missing.map((item) => item.label).join("、")}
          </span>
        ) : (
          <span>账号类平台当前没有检测到未登录。</span>
        )}
        <span className="health-sep">·</span>
        <Link className="text-button" href="/admin/media#media-login-status">
          回到自媒体运营
        </Link>
      </p>

      <section className="admin-zone" aria-label="最新登录状态">
        <div className="admin-zone-head">
          <h2>最新状态</h2>
          <p>
            「立即刷新」会一次检测八个平台 / 服务并写一条快照；60 秒冷却，请求会合并。
            账号类平台要运行 <code>npm run media:login</code> 在 ego lite 的 media-publish
            Space 扫码；闲鱼用 <code>npm run xianyu:auth</code> 写本机登录态。
          </p>
        </div>
        <LoginStatusRefresh initialItems={statuses} canWrite={canWrite} />
      </section>

      <section className="panel admin-table-panel" aria-label="检测历史">
        <div className="panel-heading">
          <div>
            <h2>检测历史</h2>
            <p>
              只增不删，最多显示最近 60 条。运营循环每天检测一次；页面刷新与发布前预检
              也都留痕，方便对照「什么时候开始要求登录」。
            </p>
          </div>
        </div>
        {snapshots.length === 0 ? (
          <p className="form-hint">
            还没有快照。运营循环跑完一轮或点「立即刷新」后出现在这里。
          </p>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">平台 / 服务</th>
                  <th scope="col">状态</th>
                  <th scope="col">来源</th>
                  <th scope="col">说明</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((snapshot) => (
                  <tr key={snapshot.id}>
                    <td>
                      {formatLocalStamp(snapshot.checkedAt) ?? snapshot.checkedAt}
                    </td>
                    <td>{snapshot.label}</td>
                    <td>
                      <span className={`login-status-chip is-${snapshot.status}`}>
                        {snapshot.statusText}
                      </span>
                    </td>
                    <td>{SOURCE_LABEL[snapshot.source] ?? snapshot.source}</td>
                    <td>
                      <span className="login-status-detail">
                        {snapshot.detail ?? "—"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AdminPageShell>
  );
}
