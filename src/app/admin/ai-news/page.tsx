import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import type { AdminTocItem } from "@/components/admin-toc";
import { AiNewsRefreshButton } from "@/components/ai-news-controls";
import { Icon } from "@/components/icon";
import { AiNewsFilterList } from "@/components/list-views";
import {
  AI_NEWS_SITE_URL,
  aiNewsCategoryText,
  type AiNewsRunStatus,
} from "@/lib/ai-news";
import { formatDateTime } from "@/lib/content-format";
import {
  aiNewsCollectTriggerLabel,
  listAiNews,
  parseAiNewsCollectTime,
} from "@/modules/ai-news";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RUN_STATUS_LABEL: Record<AiNewsRunStatus, string> = {
  ok: "成功",
  partial: "部分成功",
  skipped: "跳过",
  failed: "失败",
};

/** 页内目录（ADR-128）：与其余运营列表页同一套右侧目录版式。 */
const TOC: readonly AdminTocItem[] = [
  { id: "ai-news-overview", label: "今日概览" },
  { id: "ai-news-list", label: "今日精选与热点" },
];

function shortTime(value: string | null): string {
  if (!value) return "还没有";
  return formatDateTime(value).slice(5);
}

export default async function AiNewsPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return (
      <AdminForbidden
        session={session}
        area="AI 热点"
        permission="system:read"
        active="/admin/ai-news"
      />
    );
  }

  const db = getDb();
  const data = listAiNews(db, { limit: 60 });
  const canWrite = hasPermission(session, "settings:write");
  const trigger = aiNewsCollectTriggerLabel(
    parseAiNewsCollectTime(process.env.AI_NEWS_COLLECT_TIME),
  );
  const categories = data.summary.todayCategories;
  const lastRun = data.lastRun;

  return (
    <AdminPageShell
      session={session}
      active="/admin/ai-news"
      kicker="运营 · 热点"
      title="AI 热点"
      description="AIHOT 的今日精选与热点。只做素材池：标题打开原文，通过后只生成待审核需求。"
      actions={
        <div className="admin-action-buttons">
          <a
            className="btn btn-secondary"
            href={AI_NEWS_SITE_URL}
            target="_blank"
            rel="noreferrer"
          >
            去 aihot.news
          </a>
          <Link className="btn btn-secondary" href="/admin/capture">
            内容抓取
          </Link>
          {canWrite ? <AiNewsRefreshButton /> : null}
        </div>
      }
      toc={TOC}
      layoutClassName="operations-list-dashboard"
    >
      <section
        className="admin-stats admin-anchor"
        id="ai-news-overview"
        aria-label="AI 热点概览"
      >
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="inbox" size={18} />
          </span>
          <div>
            <strong>{data.summary.todayCount}</strong>
            <span>今日抓取条数</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="clock" size={18} />
          </span>
          <div>
            <strong>{shortTime(data.summary.lastFetchedAt)}</strong>
            <span>
              上次抓取
              {lastRun ? ` · ${RUN_STATUS_LABEL[lastRun.status]}` : ""}
            </span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="grid" size={18} />
          </span>
          <div>
            <strong>{categories.length > 0 ? `${categories.length} 类` : "—"}</strong>
            <span>{aiNewsCategoryText(categories)}</span>
          </div>
        </div>
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="ai-news-list"
        aria-labelledby="ai-news-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="ai-news-heading">今日精选与热点</h2>
            <p>
              每天 {trigger} 后自动抓一次，手动刷新最短间隔 5 分钟。列表按时间倒序，
              标题在新窗口打开原文。
              {lastRun?.reason ? ` 最近一次：${lastRun.reason}` : ""}
            </p>
          </div>
          <span className="meta-chip">{data.items.length} 条</span>
        </div>

        {data.items.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有抓取到条目</strong>
              <p>
                到点会自动抓一次；也可以点右上角「立即刷新」。接口失败只记原因，
                不会写假条目。
              </p>
            </div>
          </div>
        ) : (
          <AiNewsFilterList items={data.items} canWrite={canWrite} />
        )}
      </section>

      <p className="admin-details-note">
        数据来自{" "}
        <a href={AI_NEWS_SITE_URL} target="_blank" rel="noreferrer">
          AIHOT
        </a>
        （公开只读接口），仅作个人非商业素材使用；原文版权归各来源。抓取遵守站点频控：
        每天自动一次，手动刷新最短间隔 5 分钟，不抓正文全文、不下载图片、不存作者账号。
      </p>
    </AdminPageShell>
  );
}
