"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  describeRadarReport,
  RADAR_PLATFORM_LABEL,
  RADAR_PLATFORMS,
  type RadarCollectReport,
  type RadarSettingsView,
} from "@/lib/radar";

import { notifyDemandTopicsChanged } from "./demand-events";

/** 选题雷达的开关与「立即采集」。 */
export function RadarSettingsControls({
  settings,
  prefillKeyword,
  onChanged,
}: {
  settings: RadarSettingsView;
  /** 从河系词云点词跳转过来时，把词预先填进关键词。 */
  prefillKeyword?: string;
  /** 抽屉里传入：保存或采集成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const incoming = (prefillKeyword ?? "").normalize("NFKC").trim();
  const mergedKeywords = incoming
    && !settings.keywords.some(
      (keyword) => keyword.normalize("NFKC").toLowerCase() === incoming.toLowerCase(),
    )
    ? [...settings.keywords, incoming]
    : settings.keywords;
  const prefillApplied = Boolean(
    incoming
    && mergedKeywords.length > settings.keywords.length,
  );
  const [enabled, setEnabled] = useState(settings.enabled);
  const [sources, setSources] = useState(settings.sources);
  const [keywords, setKeywords] = useState(mergedKeywords.join("，"));
  const [busy, setBusy] = useState<"save" | "collect" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 从河系词云点词过来时，路由 push 不会自动把 #demand-radar 滚进视口。
  useEffect(() => {
    if (!incoming) return;
    const timer = window.setTimeout(() => {
      document.getElementById("demand-radar")?.scrollIntoView({ block: "start" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [incoming]);

  async function save() {
    if (busy) return;
    setBusy("save");
    setMessage(null);
    setError(null);
    const call = await callJson<RadarSettingsView>("/api/admin/radar", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled, sources, keywords }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("开关已保存");
    if (onChanged) onChanged();
    else router.refresh();
  }

  async function collect() {
    if (busy) return;
    setBusy("collect");
    setMessage(null);
    setError(null);
    const call = await callJson<RadarCollectReport>("/api/admin/radar/collect", {
      method: "POST",
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(describeRadarReport(call.data));
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <div className="radar-controls">
      <label className="radar-toggle">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        <span>选题雷达总开关</span>
      </label>
      <div className="radar-sources">
        {RADAR_PLATFORMS.map((platform) => (
          <label className="radar-toggle" key={platform}>
            <input
              type="checkbox"
              checked={sources[platform]}
              disabled={!enabled}
              onChange={(event) =>
                setSources((current) => ({
                  ...current,
                  [platform]: event.target.checked,
                }))
              }
            />
            <span>{RADAR_PLATFORM_LABEL[platform]}</span>
          </label>
        ))}
      </div>
      <div className="field">
        <label className="field-label" htmlFor="radar-keywords">
          领域关键词 <span className="field-note">逗号 / 空格分隔</span>
        </label>
        <input
          id="radar-keywords"
          className="text-input"
          type="text"
          value={keywords}
          disabled={!enabled}
          placeholder="简历，求职，转行，面试，应届"
          onChange={(event) => setKeywords(event.target.value)}
        />
        <p className="field-note">
          每个来源每轮只搜一个词，按顺序轮换；留空则退回公开首页 / 热点 feed。
        </p>
        {prefillApplied ? (
          <p className="admin-action-note">
            已把词云里的「{incoming}」带进关键词；点「保存开关」后下一轮抓取生效。
          </p>
        ) : null}
      </div>
      <div className="panel-actions">
        <button className="btn btn-secondary" type="button" disabled={busy !== null} onClick={() => void save()}>
          {busy === "save" ? "保存中…" : "保存开关"}
        </button>
        <button className="btn btn-primary" type="button" disabled={busy !== null} onClick={() => void collect()}>
          {busy === "collect" ? "抓取中…" : "立即采集"}
        </button>
        {message ? <p className="admin-action-note">{message}</p> : null}
        {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}

/** 单条候选的「通过 → 生成需求」与「忽略」。 */
export function RadarCandidateActions({
  id,
  onChanged,
}: {
  id: string;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDismiss, setConfirmDismiss] = useState(false);

  async function run(action: "approve" | "dismiss") {
    if (busy) return;
    setBusy(action);
    setError(null);
    setConfirmDismiss(false);
    const call = await callJson(`/api/admin/radar/candidates/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (action === "approve") {
      // 通过候选会生成一条 pending 需求，队列按当前筛选即时重拉。
      notifyDemandTopicsChanged();
    }
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <div className="admin-action-buttons">
      <button
        className="btn btn-primary"
        type="button"
        disabled={busy !== null}
        onClick={() => void run("approve")}
      >
        {busy === "approve" ? "处理中…" : "通过，生成需求"}
      </button>
      {confirmDismiss ? (
        <>
          <button
            className="btn btn-secondary"
            type="button"
            disabled={busy !== null}
            onClick={() => void run("dismiss")}
          >
            {busy === "dismiss" ? "处理中…" : "确认忽略"}
          </button>
          <button
            className="text-button"
            type="button"
            disabled={busy !== null}
            onClick={() => setConfirmDismiss(false)}
          >
            取消
          </button>
        </>
      ) : (
        <button
          className="btn btn-secondary"
          type="button"
          disabled={busy !== null}
          onClick={() => setConfirmDismiss(true)}
        >
          忽略
        </button>
      )}
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
    </div>
  );
}
