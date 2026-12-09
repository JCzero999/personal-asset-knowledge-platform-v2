"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import { describeAiNewsReport, type AiNewsCollectReport } from "@/lib/ai-news";

import { notifyDemandTopicsChanged } from "./demand-events";

/**
 * AI 热点的两个小动作（ADR-102）。
 *
 * 刷新与每日调度共用同一采集服务，受 5 分钟冷却；通过只生成 pending
 * 需求主题，复用现有需求审核 / 装配链路。
 */

export function AiNewsRefreshButton({
  disabled = false,
  onChanged,
}: {
  disabled?: boolean;
  /** 抽屉里传入：刷新成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<AiNewsCollectReport>("/api/admin/ai-news/refresh", {
      method: "POST",
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(describeAiNewsReport(call.data));
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <span className="ai-news-refresh">
      <button
        className="btn btn-primary"
        type="button"
        disabled={busy || disabled}
        onClick={() => void refresh()}
      >
        {busy ? "抓取中…" : "立即刷新"}
      </button>
      {message ? <span className="admin-action-note">{message}</span> : null}
      {error ? (
        <span className="admin-action-note is-error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}

export function AiNewsApproveButton({
  id,
  onChanged,
}: {
  id: string;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function approve() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const call = await callJson(`/api/admin/ai-news/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "approve" }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    notifyDemandTopicsChanged();
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <span className="admin-action-buttons">
      <button
        className="btn btn-secondary"
        type="button"
        disabled={busy}
        onClick={() => void approve()}
      >
        {busy ? "处理中…" : "通过，生成需求"}
      </button>
      {error ? (
        <span className="admin-action-note is-error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
