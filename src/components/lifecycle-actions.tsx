"use client";

import { useState } from "react";

import { callJson } from "@/lib/api-fetch";
import {
  lifecycleQueueNote,
  type LifecycleQueueStatus,
  type LifecycleScorePassResult,
} from "@/lib/lifecycle-score";

/**
 * 工作台与系统页共用的两个阶段 1 按钮。
 *
 * 「评分未打分」只推动现有六维打分；「导出知识包」只下载只读 Markdown。
 * 权限不够时不渲染，避免点下去才 403。
 */

interface KnowledgePackResponse {
  filename: string;
  markdown: string;
}

function downloadTextFile(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function scoreMessage(result: LifecycleScorePassResult): string {
  if (result.processed === 0 && result.enqueued === 0 && result.requeued === 0) {
    return "没有待评分的外库资产。";
  }

  const bits = [`本轮评分 ${result.scored} 条`];
  if (result.outcomes.auto_pass > 0) bits.push(`自动入库 ${result.outcomes.auto_pass}`);
  if (result.outcomes.needs_review > 0) bits.push(`待复核 ${result.outcomes.needs_review}`);
  if (result.outcomes.low_value > 0) bits.push(`低价值 ${result.outcomes.low_value}`);
  if (result.failed > 0) bits.push(`失败 ${result.failed}`);
  if (result.remaining > 0) bits.push(`队列还剩 ${result.remaining} 条`);
  return `${bits.join("，")}。`;
}

export function LifecycleActions({
  canScore,
  canExport,
  queue = null,
  variant = "inline",
}: {
  canScore: boolean;
  canExport: boolean;
  /** 服务端读到的本人评分队列。没有读到时不显示。 */
  queue?: LifecycleQueueStatus | null;
  variant?: "inline" | "stack" | "panel";
}) {
  const [busy, setBusy] = useState<"score" | "export" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canScore && !canExport) return null;

  async function score() {
    if (busy) return;
    setBusy("score");
    setMessage(null);
    setError(null);

    const call = await callJson<LifecycleScorePassResult>("/api/lifecycle/score", { method: "POST" });
    if (call.ok) {
      setMessage(scoreMessage(call.data));
    } else {
      setError(call.message);
    }
    setBusy(null);
  }

  async function exportPack() {
    if (busy) return;
    setBusy("export");
    setMessage(null);
    setError(null);

    const call = await callJson<KnowledgePackResponse>("/api/export/knowledge-pack?minLevel=A");
    if (call.ok) {
      downloadTextFile(call.data.filename, call.data.markdown);
      setMessage("已下载知识包。源资产没有被修改。");
    } else {
      setError(call.message);
    }
    setBusy(null);
  }

  const buttons = (
    <>
      {canScore ? (
        <button className="btn btn-secondary" type="button" disabled={busy !== null} onClick={() => void score()}>
          {busy === "score" ? "评分中…" : "评分未打分"}
        </button>
      ) : null}
      {canExport ? (
        <button className="btn btn-secondary" type="button" disabled={busy !== null} onClick={() => void exportPack()}>
          {busy === "export" ? "导出中…" : "导出知识包"}
        </button>
      ) : null}
    </>
  );

  const queueText = lifecycleQueueNote(queue);
  const queueNote = queueText ? (
    <p
      className={`lifecycle-actions-note${queue?.stopped ? " is-error" : ""}`}
      role={queue?.stopped ? "alert" : "status"}
    >
      {queueText}
    </p>
  ) : null;
  const note = message ? (
    <p className="lifecycle-actions-note" role="status">{message}</p>
  ) : error ? (
    <p className="lifecycle-actions-note is-error" role="alert">{error}</p>
  ) : null;
  const notes = queueNote || note ? (
    <>
      {queueNote}
      {note}
    </>
  ) : null;

  if (variant === "stack") {
    return (
      <div className="lifecycle-actions is-stack">
        {buttons}
        {notes}
      </div>
    );
  }

  if (variant === "panel") {
    return (
      <section className="panel" id="lifecycle-export" aria-labelledby="lifecycle-export-heading">
        <div className="panel-heading">
          <div>
            <h2 id="lifecycle-export-heading">评分与知识包</h2>
            <p>
              未打分的外库资产会按现有六维规则自动或在这里补评。等级不低于 A 的内库资产可以导出成知识包，只读，不上架。
            </p>
          </div>
        </div>
        <div className="lifecycle-actions">{buttons}</div>
        {notes}
      </section>
    );
  }

  return (
    <div className="lifecycle-actions">
      {buttons}
      {notes}
    </div>
  );
}
