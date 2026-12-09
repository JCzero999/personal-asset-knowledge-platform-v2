"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  CAPTURE_PLATFORM_LABEL,
  CAPTURE_PLATFORM_POLICY,
  CAPTURE_PLATFORMS,
  describeContentFetchReport,
  type CapturePlatform,
  type ContentConvertReport,
  type ContentFetchReport,
} from "@/lib/content-capture";

/**
 * 内容抓取的两个动作（ADR-107）。
 *
 * 关键词只对 B站开放；链接接受公众号单篇与 B站视频 / 专栏。平台不可用时
 * 接口返回 skipped + 原因，页面原样显示，不把它当成功。
 */

export function CaptureFetchForm({ onChanged }: { onChanged?: () => void }) {
  const router = useRouter();
  const [mode, setMode] = useState<"keyword" | "url">("keyword");
  const [platform, setPlatform] = useState<CapturePlatform>("bilibili");
  const [keyword, setKeyword] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const policy = CAPTURE_PLATFORM_POLICY[platform];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<ContentFetchReport>("/api/admin/capture/fetch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        platform,
        mode,
        keyword: mode === "keyword" ? keyword.trim() : undefined,
        url: mode === "url" ? url.trim() : undefined,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(describeContentFetchReport(call.data));
    if (call.data.status === "ok" || call.data.status === "partial") {
      setKeyword("");
      setUrl("");
    }
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <form className="panel admin-form-panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-heading">
        <div>
          <h2>抓一条</h2>
          <p>
            按关键词只对 B站开放；公众号请粘贴单篇文章链接，会由本机 ego 浏览器打开。
            抓到的内容先进待处理素材，不会自动发布。
          </p>
        </div>
      </div>

      <div className="llm-fields">
        <label className="field">
          <span className="field-label">方式</span>
          <select
            className="select"
            name="mode"
            value={mode}
            onChange={(event) => setMode(event.target.value === "url" ? "url" : "keyword")}
          >
            <option value="keyword">按关键词抓取</option>
            <option value="url">粘贴链接抓取</option>
          </select>
        </label>

        <label className="field">
          <span className="field-label">平台</span>
          <select
            className="select"
            name="platform"
            value={platform}
            onChange={(event) => setPlatform(event.target.value as CapturePlatform)}
          >
            {CAPTURE_PLATFORMS.map((value) => (
              <option key={value} value={value}>
                {CAPTURE_PLATFORM_LABEL[value]}
              </option>
            ))}
          </select>
        </label>

        {mode === "keyword" ? (
          <label className="field">
            <span className="field-label">关键词</span>
            <input
              className="text-input"
              name="keyword"
              value={keyword}
              maxLength={60}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="例如：简历 初筛"
            />
          </label>
        ) : (
          <label className="field">
            <span className="field-label">链接</span>
            <input
              className="text-input"
              name="url"
              value={url}
              maxLength={1000}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://mp.weixin.qq.com/s/… 或 https://www.bilibili.com/video/BV…"
            />
          </label>
        )}
      </div>

      <p className="admin-details-note">{policy.note}</p>

      <div className="panel-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "抓取中…" : "开始抓取"}
        </button>
        {message ? <span className="admin-action-note">{message}</span> : null}
        {error ? (
          <span className="admin-action-note is-error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

export function CaptureWechatForm({ onChanged }: { onChanged?: () => void }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<ContentFetchReport>("/api/admin/capture/fetch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        platform: "wechat_mp",
        mode: "url",
        url: url.trim(),
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(describeContentFetchReport(call.data));
    if (call.data.status === "ok" || call.data.status === "partial") setUrl("");
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <form className="panel admin-form-panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-heading">
        <div>
          <h2>粘贴公众号链接</h2>
          <p>
            只读这一篇你主动粘贴的公开文章：由本机 ego 浏览器在真实登录态下正常打开，
            等页面渲染后取标题、作者、发布时间和正文。不做自动搜索、不每日抓取，
            桥接没启动或页面失效时如实跳过。
          </p>
        </div>
      </div>

      <div className="llm-fields">
        <label className="field">
          <span className="field-label">文章链接</span>
          <input
            className="text-input"
            name="wechatUrl"
            value={url}
            maxLength={1000}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://mp.weixin.qq.com/s/…"
          />
        </label>
      </div>

      <div className="panel-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "打开并读取中…" : "用 ego 浏览器读取"}
        </button>
        {message ? <span className="admin-action-note">{message}</span> : null}
        {error ? (
          <span className="admin-action-note is-error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

export function CaptureConvertButton({
  id,
  disabled = false,
  onChanged,
}: {
  id: string;
  disabled?: boolean;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function convert() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<ContentConvertReport>(
      `/api/admin/capture/items/${id}/draft`,
      { method: "POST" },
    );
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      call.data.alreadyConverted
        ? "这份内容已经转过草稿"
        : call.data.objectId
          ? "已生成知识包和外库草稿"
          : "已生成知识包；草稿创建失败，可到生成知识包页重试",
    );
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <span className="admin-action-buttons">
      <button
        className="btn btn-secondary"
        type="button"
        disabled={busy || disabled}
        onClick={() => void convert()}
      >
        {busy ? "生成中…" : disabled ? "已转草稿" : "转为草稿"}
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
