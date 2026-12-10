"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { callJson } from "@/lib/api-fetch";
import {
  type DemandListFilter,
  type DemandTopicCounts,
  type DemandTopicView,
} from "@/lib/demand-topic";

import { DEMAND_TOPICS_CHANGED_EVENT } from "./demand-events";
import { DemandTopicsFilterList } from "./list-views";

export interface DemandQueueData {
  items: DemandTopicView[];
  counts: DemandTopicCounts;
}

const FILTERS: Array<{ value: DemandListFilter; label: string }> = [
  { value: "pending", label: "待审核" },
  { value: "approved", label: "已通过" },
  { value: "rejected", label: "已拒绝" },
  { value: "all", label: "全部" },
];

function emptyCopy(filter: DemandListFilter): string {
  if (filter === "pending") return "没有待审核的题目";
  if (filter === "approved") return "没有已通过的题目";
  if (filter === "rejected") return "没有已拒绝的题目";
  return "还没有需求主题";
}

/**
 * 需求主题队列。
 *
 * 状态筛选在浏览器里 fetch 后只重渲染这一块，不整页刷新、不跳回顶部；
 * 可分享的 URL 状态用 history.replaceState 保留（与 Next 的路由状态同步）。
 */
export function DemandQueue({
  initial,
  initialFilter,
  canWrite,
}: {
  initial: DemandQueueData;
  initialFilter: DemandListFilter;
  canWrite: boolean;
}) {
  const [filter, setFilter] = useState<DemandListFilter>(initialFilter);
  const [data, setData] = useState<DemandQueueData>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const loadedFilter = useRef<DemandListFilter>(initialFilter);

  const load = useCallback(async (next: DemandListFilter): Promise<boolean | null> => {
    const id = ++requestId.current;
    setBusy(true);
    setError(null);
    const call = await callJson<DemandQueueData>(`/api/admin/demand-topics?status=${next}`);
    if (id !== requestId.current) return null;
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return false;
    }
    setData(call.data);
    loadedFilter.current = next;
    return true;
  }, []);

  useEffect(() => {
    function onChanged() {
      void load(filter);
    }
    window.addEventListener(DEMAND_TOPICS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DEMAND_TOPICS_CHANGED_EVENT, onChanged);
  }, [filter, load]);

  function writeUrl(next: DemandListFilter) {
    const url = new URL(window.location.href);
    if (next === "pending") {
      url.searchParams.delete("status");
    } else {
      url.searchParams.set("status", next);
    }
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  async function changeFilter(next: DemandListFilter) {
    if (next === filter) return;
    setFilter(next);
    writeUrl(next);
    const loaded = await load(next);
    if (loaded === false) {
      // 不把下拉留在失败的状态上；退回最近一次成功加载的筛选与 URL。
      setFilter(loadedFilter.current);
      writeUrl(loadedFilter.current);
    }
  }

  function countFor(value: DemandListFilter): number {
    if (value === "all") {
      return data.counts.pending + data.counts.approved + data.counts.rejected;
    }
    return data.counts[value];
  }

  return (
    <div className="admin-queue" aria-busy={busy} aria-label="需求主题队列">
      <div className="admin-filters">
        <label className="admin-filter">
          <span>更多筛选 · 状态</span>
          <select
            name="status"
            value={filter}
            onChange={(event) => void changeFilter(event.target.value as DemandListFilter)}
          >
            {FILTERS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}（{countFor(item.value)}）
              </option>
            ))}
          </select>
        </label>
        {busy ? <p className="admin-toolbar-count">正在刷新…</p> : null}
      </div>

      {error ? (
        <p className="admin-action-note is-error" role="alert">
          {error}
        </p>
      ) : null}

      <section className="panel admin-table-panel" aria-label="需求主题队列">
        <DemandTopicsFilterList
          items={data.items}
          canWrite={canWrite}
          onChanged={() => void load(filter)}
          emptyTitle={emptyCopy(filter)}
          emptyHint="自己补一条，或等每天的收集任务。收集到的题目都会先出现在待审核。"
          filterLabel="按来源、状态与题目筛选"
        />
      </section>
    </div>
  );
}
