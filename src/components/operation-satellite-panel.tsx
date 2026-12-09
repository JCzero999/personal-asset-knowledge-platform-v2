"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { callJson } from "@/lib/api-fetch";
import type { OperationPanelData } from "@/lib/operation-panel-data";
import {
  operationPanelNode,
  type OperationPanelId,
} from "@/lib/operation-panels";

import {
  AiNewsCandidatesSection,
  AiNewsListSection,
  AiNewsRefreshSection,
} from "./operation-panels/ai-news-panel";
import {
  CaptureItemsSection,
  CaptureRunsSection,
  CaptureWechatSection,
} from "./operation-panels/capture-panel";
import {
  CostSection,
  DeliveryCostsSection,
  DeliveryDailySection,
  DeliveryListingAssetsSection,
  DeliveryOrdersSection,
  DeliveryOverviewSection,
} from "./operation-panels/delivery-panel";
import {
  DemandCollectSection,
  DemandHistorySection,
  DemandManualSection,
  DemandPendingSection,
  KeywordCloudSection,
  KeywordRefreshSection,
  RadarCandidatesSection,
  RadarKeywordsSection,
} from "./operation-panels/demand-panel";
import {
  PacksApprovedSection,
  PacksExternalSection,
  PacksListSection,
} from "./operation-panels/packs-panel";

/**
 * 抽屉里的运营功能面板（ADR-120）。
 *
 * 按需加载：抽屉打开时才请求 `/api/admin/operations/panel?node=<节点>`，
 * 河系首屏不请求。面板内部沿用列表视图的功能区块；写操作成功后
 * `onChanged` 会重读一次数据，抽屉内即时反映，不依赖关闭重开。
 */
export function OperationSatellitePanel({
  panelId,
  canWrite,
}: {
  panelId: OperationPanelId;
  canWrite: boolean;
}) {
  const node = operationPanelNode(panelId);
  const [data, setData] = useState<OperationPanelData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    const call = await callJson<OperationPanelData>(`/api/admin/operations/panel?node=${node}`);
    if (!mounted.current || id !== requestId.current) return;
    setLoading(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setData(call.data);
  }, [node]);

  useEffect(() => {
    mounted.current = true;
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      mounted.current = false;
    };
  }, [load]);

  if (error) {
    return (
      <div className="og-panel-state" role="alert">
        <p>面板读取失败：{error}</p>
        <button type="button" className="og-tool-button" onClick={() => void load()}>
          重试
        </button>
      </div>
    );
  }

  if (!data || data.node !== node) {
    return (
      <div className="og-panel-state" role="status">
        <span className="og-entry-wait-ring" aria-hidden="true" />
        <p>正在加载功能面板…</p>
      </div>
    );
  }

  const onChanged = () => void load();

  return (
    <div className="og-panel-section" data-panel={panelId} aria-busy={loading}>
      {loading ? <p className="og-panel-refreshing">正在更新…</p> : null}

      {data.node === "demand" && panelId === "demand-pending" ? (
        <DemandPendingSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "demand" && panelId === "demand-history" ? (
        <DemandHistorySection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "demand" && panelId === "radar-candidates" ? (
        <RadarCandidatesSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "demand" && panelId === "radar-keywords" ? (
        <RadarKeywordsSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "demand" && panelId === "keyword-cloud" ? (
        <KeywordCloudSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "demand" && panelId === "keyword-refresh" ? (
        <KeywordRefreshSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "demand" && panelId === "demand-collect" ? (
        <DemandCollectSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "demand" && panelId === "demand-manual" ? (
        <DemandManualSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}

      {data.node === "ai-news" && panelId === "ai-news-featured" ? (
        <AiNewsListSection
          data={data.data}
          mode="featured"
          canWrite={canWrite}
          onChanged={onChanged}
        />
      ) : null}
      {data.node === "ai-news" && panelId === "ai-news-hot" ? (
        <AiNewsListSection data={data.data} mode="hot" canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "ai-news" && panelId === "ai-news-candidates" ? (
        <AiNewsCandidatesSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "ai-news" && panelId === "ai-news-refresh" ? (
        <AiNewsRefreshSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}

      {data.node === "capture" && panelId === "capture-items" ? (
        <CaptureItemsSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "capture" && panelId === "capture-wechat" ? (
        <CaptureWechatSection canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "capture" && panelId === "capture-runs" ? (
        <CaptureRunsSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}

      {data.node === "packs" && panelId === "packs-approved" ? (
        <PacksApprovedSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "packs" && panelId === "packs-list" ? (
        <PacksListSection data={data.data} onChanged={onChanged} />
      ) : null}
      {data.node === "packs" && panelId === "packs-external" ? (
        <PacksExternalSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}

      {data.node === "delivery" && panelId === "delivery-overview" ? (
        <DeliveryOverviewSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "delivery" && panelId === "delivery-daily" ? (
        <DeliveryDailySection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "delivery" && panelId === "delivery-orders" ? (
        <DeliveryOrdersSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "delivery" && panelId === "delivery-listing-assets" ? (
        <DeliveryListingAssetsSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "delivery" && panelId === "delivery-operating-costs" ? (
        <DeliveryCostsSection data={data.data} canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "delivery" && panelId === "cost-balance" ? (
        <CostSection data={data.data} mode="balance" canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "delivery" && panelId === "cost-today" ? (
        <CostSection data={data.data} mode="today" canWrite={canWrite} onChanged={onChanged} />
      ) : null}
      {data.node === "delivery" && panelId === "cost-seven-day" ? (
        <CostSection data={data.data} mode="seven-day" canWrite={canWrite} onChanged={onChanged} />
      ) : null}
    </div>
  );
}
