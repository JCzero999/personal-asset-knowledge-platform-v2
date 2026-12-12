import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import type { AdminTocItem } from "@/components/admin-toc";
import { Icon } from "@/components/icon";
import { IngestToggle } from "@/components/ingest-controls";
import { formatDateTime } from "@/lib/content-format";
import {
  INGEST_SOURCE_HOME,
  INGEST_SOURCE_LABEL,
  INGEST_SOURCES,
  type IngestItemView,
} from "@/lib/ingest";
import {
  ingestCollectTriggerLabel,
  ingestSummary,
  latestIngestRun,
  listIngestItems,
  listIngestRuns,
  listIngestVocabularyChanges,
  parseIngestCollectTime,
  readIngestEnabled,
  type IngestVocabularyChange,
} from "@/modules/ingest";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 页内目录（ADR-128）：与其余运营列表页同一套右侧目录版式。 */
const TOC: readonly AdminTocItem[] = [
  { id: "ingest-overview", label: "运行概览" },
  { id: "ingest-last-run", label: "最近一次运行" },
  { id: "ingest-items", label: "最近入库条目" },
  { id: "ingest-news", label: "新闻池" },
  { id: "ingest-vocabulary", label: "词表变更" },
  { id: "ingest-source", label: "三个固定源" },
];

function shortTime(value: string | null): string {
  if (!value) return "还没有";
  return formatDateTime(value).slice(5);
}

function vocabularyDetail(change: IngestVocabularyChange): string {
  const detail = change.detail ?? {};
  const createdCategories = Array.isArray(detail.categoryCreated)
    ? detail.categoryCreated
    : [];
  const createdTags = Array.isArray(detail.tagsCreated) ? detail.tagsCreated : [];
  const merges = Array.isArray(detail.similarityMerges) ? detail.similarityMerges : [];
  const parts: string[] = [];

  if (createdCategories.length > 0) {
    parts.push(
      `新分类：${createdCategories
        .map((item: unknown) =>
          typeof item === "object" && item !== null && "label" in item
            ? String((item as { label: unknown }).label)
            : "",
        )
        .filter(Boolean)
        .join("、")}`,
    );
  }
  if (createdTags.length > 0) parts.push(`新标签：${createdTags.join("、")}`);
  if (merges.length > 0) {
    parts.push(
      `复用：${merges
        .map((item: unknown) => {
          if (typeof item !== "object" || item === null) return "";
          const record = item as Record<string, unknown>;
          return `${String(record.from ?? "")}→${String(record.to ?? "")}`;
        })
        .filter(Boolean)
        .join("、")}`,
    );
  }
  if (typeof detail.previousCategoryCode === "string" || detail.previousCategoryCode === null) {
    if ("previousCategoryCode" in detail) {
      parts.push(
        `历史分类：${detail.previousCategoryCode ?? "未分类"}→${String(
          detail.categoryCode ?? "",
        )}`,
      );
    }
  }
  if (typeof detail.label === "string" && parts.length === 0) parts.push(detail.label);
  if (typeof detail.source === "string" && parts.length === 0) {
    parts.push(`来源：${detail.source}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "—";
}

function signalText(item: IngestItemView): string {
  const entries = Object.entries(item.signals).filter(([, value]) => value !== null && value !== "");
  if (entries.length === 0) return "—";
  return entries
    .slice(0, 4)
    .map(([key, value]) => `${key} ${value}`)
    .join(" · ");
}

export default async function IngestPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return (
      <AdminForbidden
        session={session}
        area="内容入库"
        permission="system:read"
        active="/admin/ingest"
      />
    );
  }

  const db = getDb();
  const items = listIngestItems(db, session.sub, { limit: 80 });
  const newsItems = listIngestItems(db, session.sub, {
    destination: "news",
    limit: 30,
  });
  const vocabularyChanges = listIngestVocabularyChanges(db, session.sub, 10);
  const summary = ingestSummary(db, session.sub, new Date());
  const runs = listIngestRuns(db, session.sub, 10);
  const lastRun = latestIngestRun(db, session.sub) ?? runs[0] ?? null;
  const enabled = readIngestEnabled(db);
  const canWrite = hasPermission(session, "settings:write");
  const trigger = ingestCollectTriggerLabel(
    parseIngestCollectTime(process.env.INGEST_COLLECT_TIME),
  );

  return (
    <AdminPageShell
      session={session}
      active="/admin/ingest"
      kicker="运营 · 资产化"
      title="内容入库"
      description="每天从 AI Hot、GitHub Trending、Hugging Face Papers 抓公开内容，去重后由 AI 初判内容类型与价值：新闻/动态只进新闻池存档，方法论 / 工作系统 / 科普才转成外库资产草稿，交给既有生命周期打分沉淀。不发布、不碰闲鱼。"
      actions={
        <div className="admin-action-buttons">
          <Link className="btn btn-secondary" href="/admin/ai-news">
            看 AI 热点
          </Link>
          <Link className="btn btn-secondary" href="/admin/capture">
            内容抓取
          </Link>
        </div>
      }
      toc={TOC}
      layoutClassName="operations-list-dashboard"
    >
      <section className="admin-stats admin-anchor" id="ingest-overview" aria-label="内容入库概览">
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="inbox" size={18} />
          </span>
          <div>
            <strong>{summary.total}</strong>
            <span>入库总数</span>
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
            <Icon name="archive" size={18} />
          </span>
          <div>
            <strong>{summary.news}</strong>
            <span>新闻池（只存档）</span>
          </div>
        </div>
        <div className="admin-stat">
          <span className="admin-stat-icon" aria-hidden="true">
            <Icon name="clock" size={18} />
          </span>
          <div>
            <strong>{shortTime(summary.lastRunAt)}</strong>
            <span>
              上次运行
              {lastRun ? ` · ${lastRun.statusLabel}` : ""}
            </span>
          </div>
        </div>
      </section>

      {canWrite ? (
        <section className="panel admin-anchor" id="ingest-settings" aria-label="每日调度">
          <div className="panel-heading">
            <div>
              <h2>每日调度</h2>
              <p>
                运营循环每 10 分钟一轮，每天 {trigger} 后跑一次；手工可运行
                <code> npm run ingest:run -- --dry-run</code>。关闭只停自动调度，手工仍可跑。
              </p>
            </div>
          </div>
          <IngestToggle enabled={enabled} collectTime={trigger} />
        </section>
      ) : null}

      <section
        className="panel admin-table-panel admin-anchor"
        id="ingest-last-run"
        aria-labelledby="ingest-last-run-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="ingest-last-run-heading">最近一次运行</h2>
            <p>
              抓取、去重、初判、转草稿与失败都留原因；某个源不可用不会拖垮其它源。
            </p>
          </div>
          <span className="meta-chip">{lastRun ? lastRun.statusLabel : "还没有"}</span>
        </div>

        {!lastRun ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有运行记录</strong>
              <p>等到每天 {trigger} 后，或运行 npm run ingest:run -- --dry-run 验证三个源。</p>
            </div>
          </div>
        ) : (
          <>
            <div className="field-note">
              <p>
                抓取 {lastRun.fetched} · 新增 {lastRun.inserted} · 去重 {lastRun.duplicates} ·
                通过 {lastRun.passed} · 新闻池 {lastRun.news} · 只存档 {lastRun.rejected} ·
                转草稿 {lastRun.drafted} · 失败 {lastRun.failed}
              </p>
              <p>
                开始 {formatDateTime(lastRun.startedAt)} · 用时 {lastRun.durationMs}ms
                {lastRun.reason ? ` · ${lastRun.reason}` : ""}
              </p>
            </div>
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">来源</th>
                    <th scope="col">状态</th>
                    <th scope="col">抓取</th>
                    <th scope="col">新增</th>
                    <th scope="col">去重</th>
                    <th scope="col">新闻池</th>
                    <th scope="col">原因</th>
                  </tr>
                </thead>
                <tbody>
                  {lastRun.sources.map((source) => (
                    <tr key={source.source}>
                      <td>{INGEST_SOURCE_LABEL[source.source] ?? source.source}</td>
                      <td>{source.status}</td>
                      <td>{source.fetched}</td>
                      <td>{source.inserted}</td>
                      <td>{source.duplicates}</td>
                      <td>{source.news}</td>
                      <td>{source.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="ingest-items"
        aria-labelledby="ingest-items-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="ingest-items-heading">最近入库条目</h2>
            <p>
              AI 先分 news / evergreen：只有 evergreen 且达到阈值才变成外库资产草稿，
              再由既有生命周期打分；news 进新闻池，低分 evergreen 只存档。标题在新窗口打开原文。
            </p>
          </div>
          <span className="meta-chip">{items.length} 条</span>
        </div>

        {items.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有入库条目</strong>
              <p>三个源每天各抓一次；第一次运行后会在这里看到条目与初判理由。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">来源</th>
                  <th scope="col">标题</th>
                  <th scope="col">初判</th>
                  <th scope="col">去向 / 状态</th>
                  <th scope="col">抓取时间</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.sourceLabel}</td>
                    <td>
                      <a href={item.url} target="_blank" rel="noreferrer">
                        {item.title}
                      </a>
                      <p className="field-note">
                        {item.aiReason ?? item.summary ?? "—"}
                      </p>
                      <p className="field-note">{signalText(item)}</p>
                    </td>
                    <td>
                      {item.aiScore === null ? "—" : `${item.aiScore} 分`}
                      <p className="field-note">{item.aiStatusLabel}</p>
                      {item.aiKindLabel ? (
                        <p className="field-note">{item.aiKindLabel}</p>
                      ) : null}
                      {item.aiKindReason ? (
                        <p className="field-note">{item.aiKindReason}</p>
                      ) : null}
                    </td>
                    <td>
                      {item.destinationLabel ?? item.statusLabel}
                      {item.status === "draft" ? (
                        <p className="field-note">资产草稿 · 等生命周期打分</p>
                      ) : null}
                      {item.tags.length > 0 ? (
                        <p className="field-note">{item.tags.join(" / ")}</p>
                      ) : null}
                      {item.failReason ? (
                        <p className="field-note is-error">{item.failReason}</p>
                      ) : null}
                    </td>
                    <td>{formatDateTime(item.fetchedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="ingest-news"
        aria-labelledby="ingest-news-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="ingest-news-heading">新闻池（只存档）</h2>
            <p>
              模型判为 news 的条目只进这里，不转资产、不打生命周期分。等自媒体流程开通后，
              可作为新闻类合集的素材；现在不发布、不操作任何发布页。
            </p>
          </div>
          <span className="meta-chip">{summary.news} 条</span>
        </div>
        {newsItems.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>新闻池还是空的</strong>
              <p>模型判定为新闻/动态的条目会集中到这里，与 evergreen 资产草稿分开。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">来源</th>
                  <th scope="col">新闻 / 动态</th>
                  <th scope="col">为什么算新闻</th>
                  <th scope="col">时间</th>
                </tr>
              </thead>
              <tbody>
                {newsItems.map((item) => (
                  <tr key={item.id}>
                    <td>{item.sourceLabel}</td>
                    <td>
                      <a href={item.url} target="_blank" rel="noreferrer">
                        {item.title}
                      </a>
                      <p className="field-note">{item.aiReason ?? item.summary ?? "—"}</p>
                    </td>
                    <td>{item.aiKindReason ?? "—"}</td>
                    <td>{formatDateTime(item.fetchedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="ingest-vocabulary"
        aria-labelledby="ingest-vocabulary-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="ingest-vocabulary-heading">词表变更（可查）</h2>
            <p>
              新建前先复用 / 合并相近词条；新建分类后按共同标签回溯已有入库草稿。
              每条动作都带来源与旧值，撤销走现有词表管理页。
            </p>
          </div>
          <Link className="btn btn-secondary" href="/admin/vocabulary">
            打开词表管理
          </Link>
        </div>
        {vocabularyChanges.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有词表变更</strong>
              <p>入库新建 / 复用分类或标签、回溯改类后，这里会留下可查记录。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">动作</th>
                  <th scope="col">对象</th>
                  <th scope="col">详情</th>
                </tr>
              </thead>
              <tbody>
                {vocabularyChanges.map((change) => (
                  <tr key={change.id}>
                    <td>{formatDateTime(change.createdAt)}</td>
                    <td>{change.actionLabel}</td>
                    <td>{change.targetType ?? "—"}</td>
                    <td>{vocabularyDetail(change)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="panel admin-table-panel admin-anchor"
        id="ingest-source"
        aria-labelledby="ingest-source-heading"
      >
        <div className="panel-heading">
          <div>
            <h2 id="ingest-source-heading">三个固定源</h2>
            <p>每个源每天各一次；只读公开页面，不登录、不点赞、不关注、不评论。</p>
          </div>
        </div>
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">来源</th>
                <th scope="col">地址</th>
                <th scope="col">取什么</th>
                <th scope="col">边界</th>
              </tr>
            </thead>
            <tbody>
              {INGEST_SOURCES.map((source) => (
                <tr key={source}>
                  <td>{INGEST_SOURCE_LABEL[source]}</td>
                  <td>
                    <a href={INGEST_SOURCE_HOME[source]} target="_blank" rel="noreferrer">
                      {INGEST_SOURCE_HOME[source]}
                    </a>
                  </td>
                  <td>
                    {source === "aihot"
                      ? "精选与热榜标题、摘要、来源、评分"
                      : source === "github_trending"
                        ? "当日涨星项目、简介、语言、star"
                        : "当日论文标题、摘要、点赞、作者"}
                  </td>
                  <td>
                    {source === "aihot"
                      ? "公开 JSON 接口，每次 2 个请求"
                      : "本机 ego 浏览器只读公开页；桥接不可用时跳过"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="admin-details-note">
        版权归原作者，抓取内容只作内部资产草稿与二次创作参考；每一条都保留来源与公开链接，
        不整篇搬运发布、不自动发文。新闻只进新闻池，evergreen 才转资产；低分内容只存档，
        不删除数据。分类一次运行最多新建 1 个，标签每篇最多新建 3 个、每轮安全上限 12 个；
        先复用相近词条，所有变更都在审计里标注来源并保留旧值。
      </p>
    </AdminPageShell>
  );
}
