"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  describeDemandReport,
  type DemandCollectReport,
  type DemandTopicView,
} from "@/lib/demand-topic";

import { notifyDemandTopicsChanged } from "./demand-events";

export function DemandTopicForm({ onChanged }: { onChanged?: () => void }) {
  const [topicText, setTopicText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceTopicId, setSourceTopicId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const call = await callJson<DemandTopicView>("/api/admin/demand-topics", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        topicText,
        sourceUrl: sourceUrl.trim() || undefined,
        sourceTopicId: sourceTopicId.trim() || undefined,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setTopicText("");
    setSourceUrl("");
    setSourceTopicId("");
    // 列表在下方客户端组件里，按当前筛选即时重拉，不整页刷新。
    notifyDemandTopicsChanged();
    if (onChanged) onChanged();
  }

  return (
    <form className="panel admin-form-panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-heading">
        <div>
          <h2>自己补一条</h2>
          <p>只写题目。不要写评论者的名字、账号或头像。链接里如果带账号，系统会拒绝。</p>
        </div>
      </div>
      <div className="llm-fields">
        <label className="field">
          <span className="field-label">题目</span>
          <textarea
            className="textarea"
            name="topicText"
            required
            rows={3}
            maxLength={200}
            value={topicText}
            onChange={(event) => setTopicText(event.target.value)}
            placeholder="例如：新手怎么把笔记整理成能复用的资料"
          />
        </label>
        <label className="field">
          <span className="field-label">公开链接 <span className="field-note">选填</span></span>
          <input
            className="text-input"
            name="sourceUrl"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
            placeholder="不带账号的公开地址"
          />
        </label>
        <label className="field">
          <span className="field-label">来源编号 <span className="field-note">选填</span></span>
          <input
            className="text-input"
            name="sourceTopicId"
            value={sourceTopicId}
            onChange={(event) => setSourceTopicId(event.target.value)}
            placeholder="平台给题目的公开编号，没有就留空"
          />
        </label>
      </div>
      <div className="panel-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "保存中…" : "放入待审核"}
        </button>
        {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
      </div>
    </form>
  );
}

export function DemandReviewButtons({
  id,
  onChanged,
}: {
  id: string;
  /** 队列按当前筛选重拉；没有传时保留旧的整页刷新行为。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approved" | "rejected" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);

  async function review(status: "approved" | "rejected") {
    if (busy) return;
    setBusy(status);
    setError(null);
    setConfirmReject(false);
    const call = await callJson<DemandTopicView>(`/api/admin/demand-topics/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (onChanged) {
      onChanged();
      return;
    }
    router.refresh();
  }

  return (
    <div className="admin-action-buttons">
      <button
        className="btn btn-primary"
        type="button"
        disabled={busy !== null}
        onClick={() => void review("approved")}
      >
        {busy === "approved" ? "处理中…" : "通过"}
      </button>
      {confirmReject ? (
        <>
          <button
            className="btn btn-secondary"
            type="button"
            disabled={busy !== null}
            onClick={() => void review("rejected")}
          >
            {busy === "rejected" ? "处理中…" : "确认拒绝"}
          </button>
          <button
            className="text-button"
            type="button"
            disabled={busy !== null}
            onClick={() => setConfirmReject(false)}
          >
            取消
          </button>
        </>
      ) : (
        <button
          className="btn btn-secondary"
          type="button"
          disabled={busy !== null}
          onClick={() => setConfirmReject(true)}
        >
          拒绝
        </button>
      )}
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
    </div>
  );
}

export function DemandCollectButton({ onChanged }: { onChanged?: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<DemandCollectReport>("/api/admin/demand-topics/collect", {
      method: "POST",
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(describeDemandReport(call.data));
    notifyDemandTopicsChanged();
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <div className="panel-actions">
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void run()}>
        {busy ? "收集中…" : "立即收集"}
      </button>
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
      {message ? <p className="admin-action-note">{message}</p> : null}
    </div>
  );
}
