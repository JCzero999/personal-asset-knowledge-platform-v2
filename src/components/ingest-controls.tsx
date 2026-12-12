"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";

/** 内容入库的每日开关（ADR-136）。关闭只停自动调度，手工 CLI 仍可跑。 */
export function IngestToggle({
  enabled,
  collectTime,
}: {
  enabled: boolean;
  collectTime: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(next: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<{ enabled: boolean }>("/api/admin/ingest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setValue(next);
    setMessage(next ? "已开启每日入库" : "已关闭每日自动入库");
    router.refresh();
  }

  return (
    <div className="radar-controls">
      <label className="radar-toggle">
        <input
          type="checkbox"
          checked={value}
          disabled={busy}
          onChange={(event) => void save(event.target.checked)}
        />
        <span>每天 {collectTime} 自动抓取并转草稿</span>
      </label>
      {message ? <p className="admin-action-note">{message}</p> : null}
      {error ? (
        <p className="admin-action-note is-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
