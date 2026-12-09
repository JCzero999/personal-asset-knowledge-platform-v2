"use client";

import { aiNewsHeatLabel } from "@/lib/ai-news";
import { formatDateTime } from "@/lib/content-format";
import type { AiNewsPanelData } from "@/lib/operation-panel-data";
import type { AiNewsItemView } from "@/lib/ai-news";

import { AiNewsApproveButton, AiNewsRefreshButton } from "../ai-news-controls";

const RUN_STATUS_LABEL = {
  ok: "成功",
  partial: "部分成功",
  skipped: "跳过",
  failed: "失败",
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

function ItemTable({ items }: { items: AiNewsItemView[] }) {
  return (
    <div className="admin-table-scroll">
      <table className="admin-table">
        <thead>
          <tr>
            <th scope="col">标题</th>
            <th scope="col">来源</th>
            <th scope="col">分类</th>
            <th scope="col">时间</th>
            <th scope="col">热度</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                <a href={item.url} target="_blank" rel="noreferrer">
                  {item.title}
                </a>
              </td>
              <td>{item.sourceName ?? "—"}</td>
              <td>
                {item.categoryLabel}
                {item.categoryInferred ? "（推断）" : ""}
              </td>
              <td>
                <time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time>
              </td>
              <td>{aiNewsHeatLabel(item)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AiNewsListSection({
  data,
  mode,
  canWrite,
  onChanged,
}: {
  data: AiNewsPanelData;
  mode: "featured" | "hot";
  canWrite: boolean;
  onChanged: () => void;
}) {
  const items = data.list.items.filter((item) =>
    mode === "featured"
      ? item.isSelected
      : item.isHot || item.hotRank !== null,
  );
  if (mode === "hot") {
    items.sort((a, b) => (a.hotRank ?? 999) - (b.hotRank ?? 999));
  }

  return (
    <div className="og-panel-table">
      <PanelNote>
        {mode === "featured"
          ? `今天抓取 ${data.list.summary.todayCount} 条，精选 ${items.length} 条。`
          : `热榜 ${items.length} 条，按名次排列。`}
        标题在新窗口打开原文；只做素材池，不自动写成需求。
        {data.list.lastRun?.reason ? ` 最近一次：${data.list.lastRun.reason}` : ""}
      </PanelNote>

      {items.length === 0 ? (
        <Empty
          title={mode === "featured" ? "今天还没有精选条目" : "今天还没有热榜条目"}
          hint="等每天自动抓取，或点下面的「立即刷新」；接口失败只记原因，不会写假条目。"
        />
      ) : (
        <ItemTable items={items} />
      )}

      <div className="og-panel-actions">
        {canWrite ? <AiNewsRefreshButton onChanged={onChanged} /> : null}
        <a className="text-button" href="/admin/ai-news#ai-news-list">
          在列表视图查看全部
        </a>
      </div>
    </div>
  );
}

export function AiNewsCandidatesSection({
  data,
  canWrite,
  onChanged,
}: {
  data: AiNewsPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const items = data.list.items
    .filter((item) => item.promotedTopicId === null)
    .slice(0, 20);

  return (
    <div className="og-panel-table">
      <PanelNote>
        取最近 {items.length} 条还没进需求的 AIHOT 条目。通过只生成待审核需求，
        不自动通过、不自动装配。
      </PanelNote>
      {items.length === 0 ? (
        <Empty
          title="没有可转需求的 AI 热点"
          hint="等每天抓取新条目，或到「今日精选 / 分类热榜」里先刷新一次。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">候选</th>
                <th scope="col">分类</th>
                <th scope="col">时间</th>
                {canWrite ? <th scope="col">操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <a href={item.url} target="_blank" rel="noreferrer">
                      {item.title}
                    </a>
                  </td>
                  <td>
                    {item.categoryLabel}
                    {item.categoryInferred ? "（推断）" : ""}
                  </td>
                  <td>
                    <time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time>
                  </td>
                  {canWrite ? (
                    <td>
                      <AiNewsApproveButton id={item.id} onChanged={onChanged} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!canWrite ? (
        <p className="og-drawer-empty">当前账号只能看，不能通过候选。</p>
      ) : null}
    </div>
  );
}

export function AiNewsRefreshSection({
  data,
  canWrite,
  onChanged,
}: {
  data: AiNewsPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const summary = data.list.summary;
  const lastRun = data.list.lastRun;

  return (
    <div className="og-panel-table">
      <PanelNote>
        每天 {data.trigger} 后自动抓一次；手动刷新最短间隔 5 分钟。
        抓取失败只记原因，不会写假条目。
      </PanelNote>
      <section className="og-stat-grid" aria-label="AI 热点抓取状态">
        <div className="og-stat">
          <strong>{summary.todayCount}</strong>
          <span>今日抓取条数</span>
        </div>
        <div className="og-stat">
          <strong>{summary.lastFetchedAt ? formatDateTime(summary.lastFetchedAt) : "还没有"}</strong>
          <span>上次抓取</span>
        </div>
        <div className="og-stat">
          <strong>{lastRun ? RUN_STATUS_LABEL[lastRun.status] : "—"}</strong>
          <span>上次结果</span>
        </div>
        <div className="og-stat">
          <strong>{data.list.items.length}</strong>
          <span>当前列表条数</span>
        </div>
      </section>
      {lastRun ? (
        <p className="admin-details-note">
          精选 {lastRun.itemsFetched} 条、热榜 {lastRun.hotFetched} 条，新增 {lastRun.inserted}、
          更新 {lastRun.updated}
          {lastRun.reason ? `。原因：${lastRun.reason}` : "。"}
        </p>
      ) : null}
      <div className="og-panel-actions">
        {canWrite ? <AiNewsRefreshButton onChanged={onChanged} /> : null}
        <span className="field-note">
          {canWrite ? "刷新只读 AIHOT 公开接口，不抓正文全文。" : "当前账号只能看。"}
        </span>
      </div>
    </div>
  );
}
