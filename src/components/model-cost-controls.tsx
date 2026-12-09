"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import type {
  ModelCostSettingsView,
  ModelCostUsageOutcome,
} from "@/modules/model-cost";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/**
 * 模型费用采集开关与手动采集。只调 /api/admin/model-cost/*，
 * 不碰收入表，也不点 DeepSeek 页面上的任何按钮。
 */
export function ModelCostControls({ settings }: { settings: ModelCostSettingsView }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [hour, setHour] = useState(String(settings.syncHour));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<ModelCostSettingsView>("/api/admin/model-cost/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled, syncHour: Number(hour) }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已保存。");
    router.refresh();
  }

  async function syncNow() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<ModelCostUsageOutcome>("/api/admin/model-cost/sync", {
      method: "POST",
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const outcome = call.data;
    setMessage(
      outcome.status === "skipped"
        ? `这次没有采集到：${outcome.reason ?? "环境不可用"}`
        : `已同步：余额 ${outcome.balanceFen ?? "—"} 分，累计 ${outcome.cumulativeCostFen ?? "—"} 分，近 30 天 ${outcome.periodCostFen ?? "—"} 分。`,
    );
    router.refresh();
  }

  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2>自动采集</h2>
          <p>
            默认开启，运营循环每 10 分钟通过本机桥接读取一次 DeepSeek 用量页
            （GMT+8，页面本身可能延迟 5 分钟）。余额、累计消费与近 30 天用量
            同一口径；不进收入看板，也不写成经营开支。
          </p>
        </div>
      </div>
      <div className="llm-fields">
        <label className="field">
          <span className="field-label">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />{" "}
            开启每日自动采集
          </span>
        </label>
        <label className="field">
          <span className="field-label">每天几点之后跑</span>
          <select
            className="text-input"
            value={hour}
            onChange={(event) => setHour(event.target.value)}
          >
            {HOURS.map((item) => (
              <option key={item} value={String(item)}>
                {String(item).padStart(2, "0")}:00
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="llm-actions">
        <button className="primary-button" type="button" onClick={() => void save()} disabled={busy}>
          保存设置
        </button>
        <button
          className="primary-button"
          type="button"
          onClick={() => void syncNow()}
          disabled={busy}
        >
          立即采集一次
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </div>
    </div>
  );
}
