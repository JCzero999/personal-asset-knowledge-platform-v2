"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";

interface GeneratedPackResponse {
  id: string;
  title: string;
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

/**
 * 已通过题目旁边的「生成知识包」。
 *
 * 生成可能调用大模型（本地 7B 会更慢），按钮在返回前保持禁用并显示进行中。
 * 生成物不进知识库，成功后直接进入详情页查看。
 */
export function GeneratePackButton({ demandTopicId }: { demandTopicId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const call = await callJson<GeneratedPackResponse>(
      `/api/admin/demand-topics/${demandTopicId}/generate`,
      { method: "POST" },
    );
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    router.push(`/admin/generated-packs/${call.data.id}`);
  }

  return (
    <div className="admin-action-buttons">
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void run()}>
        {busy ? "生成中…" : "生成知识包"}
      </button>
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
    </div>
  );
}

/** 生成知识包的下载按钮。正文自带「生成内容」标记，原样下载。 */
export function GeneratedPackDownloadButton({
  packId,
  title,
}: {
  packId: string;
  title: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<{ filename: string; markdown: string }>(
      `/api/admin/generated-packs/${packId}/export`,
    );
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    downloadTextFile(call.data.filename, call.data.markdown);
    setMessage(`已下载「${title}」，文件里带有生成内容标记。`);
  }

  return (
    <div className="admin-action-buttons">
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void run()}>
        {busy ? "下载中…" : "下载 Markdown"}
      </button>
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
      {message ? <p className="admin-action-note">{message}</p> : null}
    </div>
  );
}

/**
 * 把一份生成知识包存进知识库（ADR-067）。
 *
 * 只写外库、只入库一次；已入库时只显示去向，不重复提供按钮。
 */
export function PromotePackButton({
  packId,
  promotedObjectId,
  onChanged,
}: {
  packId: string;
  promotedObjectId: string | null;
  /** 抽屉里传入：入库成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (promotedObjectId) {
    return (
      <div className="admin-action-buttons">
        <p className="admin-action-note">
          已存进知识库：
          <a className="text-button" href={`/admin/objects/${promotedObjectId}`}>
            打开这条资产
          </a>
        </p>
      </div>
    );
  }

  async function run() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<{ objectId: string }>(
      `/api/admin/generated-packs/${packId}/promote`,
      { method: "POST" },
    );
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已存进知识库，正文在解析中。");
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <div className="admin-action-buttons">
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void run()}>
        {busy ? "入库中…" : "存进知识库"}
      </button>
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
      {message ? <p className="admin-action-note">{message}</p> : null}
    </div>
  );
}
