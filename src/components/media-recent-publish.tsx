"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { callJson } from "@/lib/api-fetch";
import {
  MEDIA_COPY_STATUS_LABEL,
  MEDIA_DIVERGENCE_LABEL,
  MEDIA_PLATFORM_LABEL,
  type MediaCopyStatus,
  type MediaDivergence,
} from "@/lib/media";
import type {
  AssetRepublishResult,
  ContentManagementResult,
  PublishOutcome,
  RecentAssetPublish,
} from "@/modules/media";

/**
 * 最近发布记录（ADR-119）。
 *
 * 打开页面后自动轮询，不需要人手动刷新：
 * - 有排队中 / 发布中的记录时 5 秒一次；
 * - 空闲时 20 秒一次；
 * - 标签页隐藏时停止请求，回到页面立即补一次；
 * - 页面上显示「x 秒前更新」。
 *
 * 轮询只读 `/api/admin/media/asset-publish/recent`，与页面 / 面板同口径。
 * 失败的行可以按渠道重发：只重试这一条记录，同资产、同文案、同发散度。
 */

const ACTIVE_STATUSES: ReadonlySet<string> = new Set(["queued", "publishing"]);
const POLL_ACTIVE_MS = 5000;
const POLL_IDLE_MS = 20000;

const STATUS_TONE: Record<MediaCopyStatus, string> = {
  draft: "muted",
  queued: "info",
  publishing: "info",
  published: "ok",
  manual: "warn",
  failed: "error",
  paused: "warn",
};

function statusLabel(status: MediaCopyStatus): string {
  return MEDIA_COPY_STATUS_LABEL[status] ?? status;
}

function divergenceLabel(value: MediaDivergence | null): string {
  return value ? MEDIA_DIVERGENCE_LABEL[value] : "—";
}

function formatStamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function describeRepublish(result: AssetRepublishResult): string {
  if (result.total === 0) return "没有需要重发的失败记录。";
  return `已重发 ${result.total} 条：成功 ${result.published}，等你点发布 ${result.manual}，失败 ${result.failed}。`;
}

function describeDraft(outcome: PublishOutcome): string {
  const manual = outcome.manual ?? 0;
  const failed = outcome.failed ?? 0;
  const skipped = outcome.skipped ?? 0;
  const detail = outcome.reason ? ` ${outcome.reason}` : "";
  if (outcome.mode === "manual") {
    return `没有推送：${outcome.reason ?? "本机桥接不可用"}。`;
  }
  return `已推送到草稿 ${manual} 条，失败 ${failed} 条，跳过 ${skipped} 条。${detail}`;
}

function ErrorNote({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 36;
  return (
    <div className="media-publish-error">
      <p className={expanded || !long ? undefined : "is-clamped"}>{text}</p>
      {long ? (
        <button
          type="button"
          className="text-button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "收起" : "展开"}
        </button>
      ) : null}
    </div>
  );
}

/** 发布记录里的内容管理摘要：合集选中没有、补了哪些、哪些留空（ADR-135）。 */
function ContentManagementNote({ result }: { result: ContentManagementResult }) {
  const collection = result.collectionSelected && result.collectionName
    ? `合集：${result.collectionName}`
    : result.collectionName
      ? `合集未选中：${result.collectionName}`
      : "合集缺失";
  const filled = result.filledFields.filter((field) => field !== "合集");
  return (
    <div className="media-publish-cm">
      <span
        className={`media-publish-sub${
          result.collectionSelected ? "" : " is-warn"
        }`}
      >
        {collection}
      </span>
      {filled.length > 0 ? (
        <span className="media-publish-sub">已补：{filled.join("、")}</span>
      ) : null}
      {result.topicCount ? (
        <span className="media-publish-sub">话题 {result.topicCount} 个</span>
      ) : null}
      {result.missingFields.length > 0 ? (
        <span className="media-publish-sub">留空：{result.missingFields.join("、")}</span>
      ) : null}
    </div>
  );
}

export function MediaRecentPublishPanel({
  initialItems,
  canWrite,
  onChanged,
}: {
  initialItems: RecentAssetPublish[];
  canWrite: boolean;
  /** 河系抽屉里使用时，状态变化后重读整块面板数据。 */
  onChanged?: () => void;
}) {
  const [items, setItems] = useState(initialItems);
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [hidden, setHidden] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const mounted = useRef(true);
  const activeRef = useRef(false);

  const active = items.some((item) => ACTIVE_STATUSES.has(item.status));

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    const call = await callJson<{ items: RecentAssetPublish[] }>(
      "/api/admin/media/asset-publish/recent?limit=12",
    );
    if (!mounted.current) return;
    setRefreshing(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setItems(call.data.items);
    setLoadedAt(Date.now());
    setError(null);
  }, []);

  // 每秒刷新「x 秒前更新」。
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // 轮询：进行中 5 秒、空闲 20 秒；页面隐藏时暂停请求。
  useEffect(() => {
    mounted.current = true;
    let timer = 0;
    let stopped = false;

    async function loop() {
      if (stopped) return;
      if (!document.hidden) await refresh();
      if (stopped) return;
      timer = window.setTimeout(loop, activeRef.current ? POLL_ACTIVE_MS : POLL_IDLE_MS);
    }

    timer = window.setTimeout(loop, activeRef.current ? POLL_ACTIVE_MS : POLL_IDLE_MS);

    function onVisibility() {
      setHidden(document.hidden);
      window.clearTimeout(timer);
      if (!document.hidden) void loop();
    }
    function onExternalChange() {
      window.clearTimeout(timer);
      void loop();
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("media-publish-changed", onExternalChange);
    return () => {
      stopped = true;
      mounted.current = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("media-publish-changed", onExternalChange);
    };
  }, [refresh]);

  async function republish(copyId: string, platform: string) {
    if (rowBusy || batchBusy) return;
    setRowBusy(copyId);
    setError(null);
    setNote(null);
    // 先乐观地显示「排队中」，真实状态以服务端回写为准。
    setItems((current) =>
      current.map((item) =>
        item.copyId === copyId
          ? { ...item, status: "queued", error: null, updatedAt: new Date().toISOString() }
          : item,
      ),
    );
    const call = await callJson<AssetRepublishResult>(
      "/api/admin/media/asset-publish/republish",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ copyId, channel: platform }),
      },
    );
    setRowBusy(null);
    if (!call.ok) {
      setError(call.message);
      await refresh();
      return;
    }
    setNote(describeRepublish(call.data));
    await refresh();
    onChanged?.();
  }

  async function pushDraft(copyId: string) {
    if (rowBusy || batchBusy) return;
    setRowBusy(copyId);
    setError(null);
    setNote(null);
    // 草稿要开浏览器，可能排在其他工单后面；先显示进行中，结果以服务端为准。
    setItems((current) =>
      current.map((item) =>
        item.copyId === copyId
          ? { ...item, status: "publishing", error: null, updatedAt: new Date().toISOString() }
          : item,
      ),
    );
    const call = await callJson<PublishOutcome>(
      `/api/admin/media/copies/${encodeURIComponent(copyId)}/draft`,
      { method: "POST" },
    );
    setRowBusy(null);
    if (!call.ok) {
      setError(call.message);
      await refresh();
      return;
    }
    setNote(describeDraft(call.data));
    await refresh();
    onChanged?.();
  }

  async function republishAllFailed() {
    if (rowBusy || batchBusy) return;
    setBatchBusy(true);
    setError(null);
    setNote(null);
    const call = await callJson<AssetRepublishResult>(
      "/api/admin/media/asset-publish/republish",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ allFailed: true }),
      },
    );
    setBatchBusy(false);
    if (!call.ok) {
      setError(call.message);
      await refresh();
      return;
    }
    setNote(describeRepublish(call.data));
    await refresh();
    onChanged?.();
  }

  const failedCount = items.filter((item) => item.status === "failed").length;
  const seconds = Math.max(0, Math.floor((nowTick - loadedAt) / 1000));
  const updatedText = refreshing
    ? "更新中…"
    : hidden
      ? "页面不可见，已暂停自动刷新"
      : seconds < 3
        ? "刚刚更新"
        : `${seconds} 秒前更新`;

  return (
    <section
      className="panel admin-table-panel media-publish-recent"
      aria-label="最近发布记录"
    >
      <div className="panel-heading media-publish-recent-head">
        <div>
          <h2>最近发布记录</h2>
          <p>
            来自现有发布记录，每条资产在每个平台各一行。状态会自动刷新；待发的行可以先
            点「推送到草稿」，把图片、标题、正文、标签和封面填好并停在发布按钮前；
            失败的渠道可以只重发这一条，复用同一资产、同一文案与同一发散度。
          </p>
        </div>
        <div className="media-publish-toolbar">
          <span className="media-publish-updated" aria-live="polite">
            {updatedText}
          </span>
          {canWrite && failedCount > 0 ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void republishAllFailed()}
              disabled={batchBusy || rowBusy !== null}
            >
              {batchBusy ? "重发中…" : `重发全部失败（${failedCount}）`}
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className="form-error media-publish-message">{error}</p> : null}
      {note ? <p className="form-hint media-publish-message">{note}</p> : null}

      {items.length === 0 ? (
        <p className="form-hint media-publish-empty">
          还没有从资产直接提交的发布记录。
        </p>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table media-publish-table">
            <thead>
              <tr>
                <th scope="col">资产</th>
                <th scope="col">平台</th>
                <th scope="col">发散度</th>
                <th scope="col">状态</th>
                <th scope="col">内容管理</th>
                <th scope="col">链接</th>
                <th scope="col">最近更新</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const busy = rowBusy === item.copyId;
                return (
                  <tr key={item.copyId}>
                    <td className="media-publish-asset-cell" data-label="资产">
                      <strong>{item.assetTitle}</strong>
                      {item.publishAt ? (
                        <span className="media-publish-sub">
                          排期 {formatStamp(item.publishAt)}
                        </span>
                      ) : null}
                    </td>
                    <td className="media-publish-platform" data-label="平台">
                      {MEDIA_PLATFORM_LABEL[item.platform] ?? item.platform}
                    </td>
                    <td className="media-publish-divergence" data-label="发散度">
                      {divergenceLabel(item.divergence)}
                    </td>
                    <td className="media-publish-status-cell" data-label="状态">
                      <span
                        className={`media-publish-badge is-${
                          STATUS_TONE[item.status] ?? "muted"
                        }`}
                      >
                        {statusLabel(item.status)}
                      </span>
                      {item.error ? <ErrorNote text={item.error} /> : null}
                    </td>
                    <td className="media-publish-cm-cell" data-label="内容管理">
                      {item.contentManagement ? (
                        <ContentManagementNote result={item.contentManagement} />
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="media-publish-link" data-label="链接">
                      {item.externalUrl ? (
                        <a href={item.externalUrl} target="_blank" rel="noreferrer">
                          打开
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="media-publish-time" data-label="最近更新">{formatStamp(item.updatedAt)}</td>
                    <td className="media-publish-actions" data-label="操作">
                      <div className="llm-actions">
                        {canWrite && item.status !== "published" ? (
                          <button
                            type="button"
                            className="btn btn-secondary media-publish-draft"
                            onClick={() => void pushDraft(item.copyId)}
                            disabled={batchBusy || rowBusy !== null}
                          >
                            {busy ? "推送中…" : "推送到草稿"}
                          </button>
                        ) : null}
                        {canWrite && item.status === "failed" ? (
                          <button
                            type="button"
                            className="btn btn-secondary media-publish-retry"
                            onClick={() => void republish(item.copyId, item.platform)}
                            disabled={batchBusy || rowBusy !== null}
                          >
                            {busy ? "重发中…" : "重发"}
                          </button>
                        ) : null}
                        {!canWrite || (item.status === "published" && !busy) ? "—" : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
