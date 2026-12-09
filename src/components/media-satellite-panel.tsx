"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { callJson } from "@/lib/api-fetch";
import type { MediaPanelData } from "@/lib/media-panel-data";
import type { MediaPanelId } from "@/lib/media-panels";

import {
  MediaAssetPublishSection,
  MediaDataSection,
  MediaEpisodesSection,
  MediaFeedbackSection,
  MediaHealthSection,
  MediaLeadsSection,
  MediaLoginStatusSection,
  MediaOverviewSection,
  MediaPlatformsSection,
  MediaRulesSection,
  MediaStructuresSection,
  MediaVideoSection,
} from "./media-sections";

/**
 * 抽屉里的自媒体运营面板（ADR-115）。
 *
 * 按需加载：抽屉打开时才请求 `/api/admin/media/panel`，河系首屏不请求。
 * 面板内部沿用列表视图的 12 个功能区块组件；写操作成功后 `onChanged`
 * 会让这里重读一次数据，抽屉内即时反映，不依赖关闭重开。
 */
/**
 * 只读状态面板的刷新入口（ADR-120）。
 *
 * 运行状态 / 平台能力本身没有写操作，但抽屉里仍要有一个能立即
 * 重新读取的控件，避免看起来像静态空壳。只调用本面板已有的重载。
 */
function ReadOnlyRefresh({
  label,
  busy,
  onChanged,
}: {
  label: string;
  busy: boolean;
  onChanged: () => void;
}) {
  return (
    <div className="og-panel-actions">
      <button
        type="button"
        className="btn btn-secondary"
        disabled={busy}
        onClick={onChanged}
      >
        {busy ? "读取中…" : label}
      </button>
      <span className="field-note">只重新读取，不修改任何设置。</span>
    </div>
  );
}

export function MediaSatellitePanel({
  panelId,
  canWrite,
}: {
  panelId: MediaPanelId;
  canWrite: boolean;
}) {
  const [data, setData] = useState<MediaPanelData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    const call = await callJson<MediaPanelData>("/api/admin/media/panel");
    if (!mounted.current || id !== requestId.current) return;
    setLoading(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setData(call.data);
  }, []);

  useEffect(() => {
    mounted.current = true;
    // 放到下一拍再取：首帧先稳定渲染加载态，也避免在 effect 里同步 setState。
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

  if (!data) {
    return (
      <div className="og-panel-state" role="status">
        <span className="og-entry-wait-ring" aria-hidden="true" />
        <p>正在加载功能面板…</p>
      </div>
    );
  }

  const shared = { data, canWrite, onChanged: () => void load() };

  return (
    <div className="og-panel-section" data-panel={panelId} aria-busy={loading}>
      {loading ? <p className="og-panel-refreshing">正在更新…</p> : null}
      {panelId === "media-overview" ? <MediaOverviewSection data={data} /> : null}
      {panelId === "media-asset-publish" ? (
        <MediaAssetPublishSection {...shared} />
      ) : null}
      {panelId === "media-login-status" ? (
        <MediaLoginStatusSection {...shared} />
      ) : null}
      {panelId === "media-health" ? (
        <>
          <MediaHealthSection data={data} />
          <ReadOnlyRefresh
            label="重新读取运行状态"
            busy={loading}
            onChanged={shared.onChanged}
          />
        </>
      ) : null}
      {panelId === "media-episodes" ? <MediaEpisodesSection {...shared} /> : null}
      {panelId === "media-video" ? <MediaVideoSection {...shared} /> : null}
      {panelId === "media-structures" ? <MediaStructuresSection {...shared} /> : null}
      {panelId === "media-data" ? <MediaDataSection {...shared} /> : null}
      {panelId === "media-feedback" ? <MediaFeedbackSection {...shared} /> : null}
      {panelId === "media-leads" ? <MediaLeadsSection {...shared} /> : null}
      {panelId === "media-rules" ? <MediaRulesSection {...shared} /> : null}
      {panelId === "media-platforms" ? (
        <>
          <MediaPlatformsSection data={data} />
          <ReadOnlyRefresh
            label="重新读取平台能力"
            busy={loading}
            onChanged={shared.onChanged}
          />
        </>
      ) : null}
    </div>
  );
}
