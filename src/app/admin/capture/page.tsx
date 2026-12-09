import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import { CaptureConvertButton, CaptureFetchForm, CaptureWechatForm } from "@/components/capture-controls";
import { Icon } from "@/components/icon";
import { formatDateTime } from "@/lib/content-format";
import {
  CAPTURE_PLATFORM_POLICY,
  CAPTURE_PLATFORMS,
  contentItemExcerpt,
} from "@/lib/content-capture";
import {
  captureCollectTriggerLabel,
  contentFetchSummary,
  listContentFetchRuns,
  listContentItems,
  parseCaptureCollectTime,
} from "@/modules/capture";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function shortTime(value: string | null): string {
  if (!value) return "还没有";
  return formatDateTime(value).slice(5);
}

export default async function CapturePage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return (
      <AdminForbidden
        session={session}
        area="内容抓取"
        permission="system:read"
        active="/admin/capture"
      />
    );
  }

  const db = getDb();
  const items = listContentItems(db, session.sub, { limit: 60 });
  const summary = contentFetchSummary(db, session.sub);
  const runs = listContentFetchRuns(db, session.sub, 12);
  const canWrite = hasPermission(session, "settings:write");
  const trigger = captureCollectTriggerLabel(
    parseCaptureCollectTime(process.env.CAPTURE_COLLECT_TIME),
  );
  const lastRun = runs[0] ?? null;

  return (
    <AdminPageShell
      session={session}
      active="/admin/capture"
      kicker="运营 · 素材"
      title="内容抓取"
      description="把公众号文章与 B站公开视频 / 专栏抓成内部素材，看过再转草稿。公众号只读你粘贴的单篇链接，由本机 ego 浏览器正常打开；不自动搜索，不整篇搬运，不自动发文。"
      actions={
        <div className="admin-action-buttons">
          <Link className="btn btn-secondary" href="/admin/ai-news">
            看 AI 热点
          </Link>
        </div>
      }
    >
      <section className="admin-stats" aria-label="内容抓取概览">
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="inbox" size={18} />
          </span>
          <div>
            <strong>{summary.total}</strong>
            <span>素材总数</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="sparkles" size={18} />
          </span>
          <div>
            <strong>{summary.todayFetched}</strong>
            <span>今天抓取</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="grid" size={18} />
          </span>
          <div>
            <strong>{summary.draft}</strong>
            <span>已转草稿</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="clock" size={18} />
          </span>
          <div>
            <strong>{shortTime(summary.lastFetchedAt)}</strong>
            <span>
              上次抓到
              {lastRun ? ` · ${lastRun.statusLabel}` : ""}
            </span>
          </div>
        </div>
      </section>

      <div className="admin-anchor" id="capture-wechat">
        {canWrite ? <CaptureWechatForm /> : null}
      </div>
      {canWrite ? <CaptureFetchForm /> : null}

      <section
        className="panel admin-table-panel admin-anchor"
        id="capture-list"
        aria-labelledby="capture-list-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="capture-list-heading">待处理素材</h2>
            <p>
              每天 {trigger} 后按雷达关键词自动抓一次 B站；公众号不自动搜索，只读你粘贴的单篇链接
              （由本机 ego 浏览器打开）。标题在新窗口打开原文。
              {lastRun?.reason ? ` 最近一次：${lastRun.reason}` : ""}
            </p>
          </div>
          <span className="meta-chip">{items.length} 条</span>
        </div>

        {items.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有抓取到内容</strong>
              <p>
                可以粘贴一篇公众号文章或 B站视频链接试试。平台不可用时会写明原因，
                不会写假条目。
              </p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">平台</th>
                  <th scope="col">标题</th>
                  <th scope="col">来源</th>
                  <th scope="col">时间</th>
                  <th scope="col">状态</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.platformLabel}</td>
                    <td>
                      <a href={item.url} target="_blank" rel="noreferrer">
                        {item.title}
                      </a>
                      <span className="field-note">
                        {item.author ? `${item.author} · ` : ""}
                        {item.via === "ego" ? "via ego · " : ""}
                        {contentItemExcerpt(item) || "（没有摘要）"}
                      </span>
                    </td>
                    <td>{item.sourceLabel}</td>                    <td>
                      <time dateTime={item.fetchedAt}>
                        {formatDateTime(item.fetchedAt)}
                      </time>
                    </td>
                    <td>
                      {item.statusLabel}
                      {item.failReason ? (
                        <span className="field-note">{item.failReason}</span>
                      ) : null}
                    </td>
                    <td>
                      {canWrite ? (
                        <CaptureConvertButton
                          id={item.id}
                          disabled={item.status === "draft"}
                        />
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="capture-runs"
        aria-labelledby="capture-runs-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="capture-runs-heading">最近抓取记录</h2>
            <p>成功、部分成功、跳过和失败都留原因；公众号每天会有一条跳过记录。</p>
          </div>
          <span className="meta-chip">{runs.length} 条</span>
        </div>
        {runs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有抓取记录</strong>
              <p>手动抓一次或等到每日调度时间后，这里会出现记录。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">平台</th>
                  <th scope="col">方式</th>
                  <th scope="col">结果</th>
                  <th scope="col">条数</th>
                  <th scope="col">原因</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <time dateTime={run.startedAt}>
                        {formatDateTime(run.startedAt)}
                      </time>
                    </td>
                    <td>{run.platformLabel}</td>
                    <td>{run.mode === "keyword" ? run.keyword ?? "关键词" : "链接"}</td>
                    <td>{run.statusLabel}</td>
                    <td>
                      抓 {run.fetched} / 新增 {run.inserted} / 重复 {run.duplicates}
                    </td>
                    <td>{run.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="capture-platform"
        aria-labelledby="capture-platform-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="capture-platform-heading">平台能力与边界</h2>
            <p>v1 先把公众号与 B站跑通，其余平台如实降级，不硬闯风控。</p>
          </div>
        </div>
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">平台</th>
                <th scope="col">按关键词</th>
                <th scope="col">粘贴链接</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {CAPTURE_PLATFORMS.map((platform) => {
                const policy = CAPTURE_PLATFORM_POLICY[platform];
                return (
                  <tr key={platform}>
                    <td>{policy.label}</td>
                    <td>{policy.search ? "可用" : "不支持"}</td>
                    <td>
                      {policy.url ? (platform === "wechat_mp" ? "ego 浏览器" : "可用") : "不支持"}
                    </td>
                    <td>{policy.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <p className="admin-details-note">
        版权归原作者，抓取内容只作内部素材与二次创作参考；页面保留原文链接，不整篇搬运发布，
        不自动发文。公众号单篇由本机 ego 浏览器按你平时的登录态正常打开，不做自动搜索、
        不每日抓取、不绕验证码；B站只读公开页面与公开元数据；AI 热点已有的内容不重复导入。
      </p>
    </AdminPageShell>
  );
}
