"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  VIDEO_DRAFT_STATUS_LABEL,
  VIDEO_JOB_STATUS_LABEL,
  VIDEO_MATERIAL_KIND_LABEL,
  VIDEO_PLATFORM_IDS,
  VIDEO_PLATFORM_LABEL,
  VIDEO_RENDER_STATUS_LABEL,
  VIDEO_SOURCE_KIND_LABEL,
  type VideoDraftStatus,
  type VideoJobStatus,
  type VideoPlatformId,
  type VideoSourceKind,
} from "@/lib/video";
import type {
  ExportVideoResult,
  VideoJobView,
  VideoQaCheckStatus,
  VideoSourceOptions,
} from "@/modules/video";
import type { StructureSampleView } from "@/modules/structure";

/**
 * 视频工位客户端控件（ADR-099 / ADR-100）。
 *
 * 只调本项目 JSON 接口：新建、重生成、运行质检、标记已审、导出素材包、
 * 登记成片、上传平台草稿箱。草稿箱只填不发布；视频号 / 公众号永远人点发布。
 */

const QA_STATUS_LABEL: Record<VideoQaCheckStatus, string> = {
  pass: "通过",
  warn: "注意",
  fail: "未通过",
};

const QA_REVIEW_LABEL = {
  pending: "未运行质检",
  passed: "质检通过",
  failed: "质检未通过",
} as const;

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function toLocalInput(iso: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function metricNumber(value: number | null): string {
  return value === null ? "—" : String(value);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function metricLine(job: VideoJobView): string {
  const metric = job.latestMetric;
  if (!metric) {
    if (!job.publishedAt) return "未登记发布";
    if (job.lastCollect?.status === "skipped") {
      return `采不到：${job.lastCollect.reason ?? "跳过"}`;
    }
    if (job.lastCollect?.status === "failed") {
      return `采集失败：${job.lastCollect.reason ?? "未知原因"}`;
    }
    return "还没有数据";
  }
  const completion =
    metric.completionRate === null
      ? "—"
      : `${Math.round(metric.completionRate * 1000) / 10}%`;
  return `播 ${metricNumber(metric.views)} · 赞 ${metricNumber(metric.likes)} · 评 ${metricNumber(
    metric.comments,
  )} · 藏 ${metricNumber(metric.collects)} · 享 ${metricNumber(metric.shares)} · 完播 ${completion}`;
}

function jobSourceLabel(job: VideoJobView): string {
  return VIDEO_SOURCE_KIND_LABEL[job.sourceKind];
}

const RENDER_STALE_MS = 20 * 60 * 1000;

function renderStillRunning(job: VideoJobView): boolean {
  if (job.renderStatus !== "rendering") return false;
  const started = job.renderStartedAt ? new Date(job.renderStartedAt).getTime() : 0;
  if (!Number.isFinite(started) || started <= 0) return false;
  return Date.now() - started < RENDER_STALE_MS;
}

export function VideoWorkstation({
  jobs,
  sources,
  recordings,
  canWrite,
  onChanged,
}: {
  jobs: VideoJobView[];
  sources: VideoSourceOptions;
  recordings: StructureSampleView[];
  canWrite: boolean;
  /** 河系抽屉里使用时，写操作成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const initialKind: VideoSourceKind =
    sources.packs.length > 0 || sources.demands.length === 0 ? "pack" : "demand";
  const [sourceKind, setSourceKind] = useState<VideoSourceKind>(initialKind);
  const [sourceId, setSourceId] = useState(
    initialKind === "pack" ? (sources.packs[0]?.id ?? "") : (sources.demands[0]?.id ?? ""),
  );
  const [platform, setPlatform] = useState<VideoPlatformId>("douyin");
  const [title, setTitle] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(jobs[0]?.id ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const firstJob = jobs[0] ?? null;
  const [overrideReason, setOverrideReason] = useState("");
  const [videoPath, setVideoPath] = useState(firstJob?.finalVideoPath ?? "");
  const [draftTitle, setDraftTitle] = useState(
    firstJob?.script?.titleCandidates[0] ?? firstJob?.title ?? "",
  );
  const [draftTags, setDraftTags] = useState(firstJob?.script?.hashtags.join(" ") ?? "");
  const [publishAt, setPublishAt] = useState(toLocalInput(firstJob?.publishedAt ?? null));
  const [publishTitle, setPublishTitle] = useState(
    firstJob?.publishedTitle ?? firstJob?.title ?? "",
  );
  const [publishUrl, setPublishUrl] = useState(firstJob?.externalUrl ?? "");
  /** 合成中的实时进度；轮询拿到后覆盖这一条，直到下次整页刷新。 */
  const [liveJobs, setLiveJobs] = useState<Record<string, VideoJobView>>({});
  /** 每条任务的录屏勾选草稿；未改过的任务回落到已保存值。 */
  const [recordingDrafts, setRecordingDrafts] = useState<Record<string, string[]>>({});
  const pollTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const sourceOptions = sourceKind === "pack" ? sources.packs : sources.demands;
  const selectedJob =
    (selectedId ? liveJobs[selectedId] : null) ??
    jobs.find((job) => job.id === selectedId) ??
    jobs[0] ??
    null;
  const recordingIds = selectedJob
    ? recordingDrafts[selectedJob.id] ?? selectedJob.renderRecordingIds
    : [];

  useEffect(() => {
    const timers = pollTimers.current;
    return () => {
      Object.values(timers).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  function selectJob(job: VideoJobView) {
    setSelectedId(job.id);
    setOverrideReason("");
    setVideoPath(job.finalVideoPath ?? "");
    setDraftTitle(job.script?.titleCandidates[0] ?? job.title);
    setDraftTags(job.script?.hashtags.join(" ") ?? "");
    setPublishAt(toLocalInput(job.publishedAt));
    setPublishTitle(job.publishedTitle ?? job.title);
    setPublishUrl(job.externalUrl ?? "");
  }

  function changeSourceKind(next: VideoSourceKind) {
    setSourceKind(next);
    setSourceId(
      next === "pack" ? (sources.packs[0]?.id ?? "") : (sources.demands[0]?.id ?? ""),
    );
  }

  async function createJob() {
    if (!canWrite || busy) return;
    if (!sourceId) {
      setError("先从下拉里选一个来源");
      return;
    }
    setBusy("create");
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>("/api/admin/media/video-jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceKind, sourceId, platform, title }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setSelectedId(call.data.id);
    setVideoPath(call.data.finalVideoPath ?? "");
    setDraftTitle(call.data.script?.titleCandidates[0] ?? call.data.title);
    setDraftTags(call.data.script?.hashtags.join(" ") ?? "");
    setPublishAt(toLocalInput(call.data.publishedAt));
    setPublishTitle(call.data.publishedTitle ?? call.data.title);
    setPublishUrl(call.data.externalUrl ?? "");
    setTitle("");
    setMessage(
      call.data.qa.status === "ok"
        ? call.data.qa.review.status === "passed"
          ? "已生成脚本与分镜，质检通过。看完可以标记已审。"
          : `已生成，但质检未通过：${call.data.qa.review.checks
              .filter((item) => item.status === "fail")
              .map((item) => item.label)
              .join("、")}。修正后重生成，或填理由覆盖。`
        : `已记录，但这次没有生成：${call.data.qa.reason ?? "原因未知"}。可以稍后重生成。`,
    );
    router.refresh();
    onChanged?.();
  }

  async function regenerate(job: VideoJobView) {
    if (!canWrite || busy) return;
    setBusy(`regenerate:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}/regenerate`,
      { method: "POST" },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      call.data.qa.status === "ok"
        ? call.data.qa.review.status === "passed"
          ? "已重生成，质检通过，可以标记已审。"
          : "已重生成，但质检未通过；看下方检查项，或填理由覆盖。"
        : `重生成失败：${call.data.qa.reason ?? "原因未知"}。上一版脚本仍保留。`,
    );
    router.refresh();
    onChanged?.();
  }

  async function markReviewed(job: VideoJobView) {
    if (!canWrite || busy) return;
    if (job.qa.review.status === "failed" && !overrideReason.trim()) {
      setError("质检未通过，先填覆盖理由，再标记已审。");
      return;
    }
    setBusy(`review:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status: "reviewed",
          overrideReason: overrideReason.trim() || undefined,
        }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      job.qa.review.status === "failed"
        ? "质检未通过，已按填写的理由人工覆盖，标记为已审。"
        : "已标记为已审，现在可以导出素材包或传草稿箱。",
    );
    router.refresh();
    onChanged?.();
  }

  async function runQa(job: VideoJobView) {
    if (!canWrite || busy) return;
    setBusy(`qa:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}/qa`,
      { method: "POST" },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const failures = call.data.qa.review.checks.filter((item) => item.status === "fail");
    setMessage(
      call.data.qa.review.status === "passed"
        ? "质检通过，可以标记已审。"
        : `质检未通过：${failures.map((item) => item.label).join("、")}。修正后重生成，或填理由覆盖。`,
    );
    router.refresh();
    onChanged?.();
  }

  async function saveVideoPath(job: VideoJobView) {
    if (!canWrite || busy) return;
    if (!videoPath.trim()) {
      setError("先填剪映导出的成片路径，或直接上传 mp4。");
      return;
    }
    setBusy(`path:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}/video-file`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: videoPath.trim() }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("成片路径已登记。换文件后需要重新传草稿箱。");
    router.refresh();
    onChanged?.();
  }

  async function uploadVideoFile(job: VideoJobView, file: File | null) {
    if (!canWrite || busy || !file) return;
    setBusy(`upload:${job.id}`);
    setError(null);
    setMessage(null);
    const form = new FormData();
    form.append("file", file);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}/video-file`,
      { method: "POST", body: form },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("成片已上传并登记。");
    router.refresh();
    onChanged?.();
  }

  async function uploadDraft(job: VideoJobView) {
    if (!canWrite || busy) return;
    setBusy(`draft:${job.id}`);
    setError(null);
    setMessage(null);
    const tags = draftTags
      .split(/[,\s，]+/)
      .map((tag) => tag.replace(/^#+/, "").trim())
      .filter(Boolean);
    const call = await callJson<{ draftStatus: VideoDraftStatus; note: string | null }>(
      `/api/admin/media/video-jobs/${job.id}/draft`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: draftTitle.trim() || undefined,
          tags,
        }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const label = VIDEO_DRAFT_STATUS_LABEL[call.data.draftStatus] ?? call.data.draftStatus;
    setMessage(`${label}${call.data.note ? `：${call.data.note}` : ""}`);
    router.refresh();
    onChanged?.();
  }

  async function registerPublish(job: VideoJobView) {
    if (!canWrite || busy) return;
    if (!publishAt) {
      setError("先填平台实际发布时间。");
      return;
    }
    const date = new Date(publishAt);
    if (Number.isNaN(date.getTime())) {
      setError("发布时间格式不对。");
      return;
    }
    setBusy(`publish:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          publishedAt: date.toISOString(),
          publishedTitle: publishTitle.trim() || job.title,
          externalUrl: publishUrl.trim() || undefined,
        }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setPublishTitle(call.data.publishedTitle ?? publishTitle);
    setPublishUrl(call.data.externalUrl ?? "");
    setMessage("已登记发布。之后每天的数据采集窗口会尝试读取这个视频的数据。");
    router.refresh();
    onChanged?.();
  }

  async function exportJob(job: VideoJobView) {
    if (!canWrite || busy) return;
    setBusy(`export:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<ExportVideoResult>(
      `/api/admin/media/video-jobs/${job.id}/export`,
      { method: "POST" },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      `素材包已写到 ${call.data.exportPath}/：${call.data.files.join("、")}。素材文件仍是占位。`,
    );
    router.refresh();
    onChanged?.();
  }

  function scheduleRenderPoll(id: string) {
    const existing = pollTimers.current[id];
    if (existing) clearTimeout(existing);
    pollTimers.current[id] = setTimeout(async () => {
      const call = await callJson<VideoJobView>(
        `/api/admin/media/video-jobs/${id}/render`,
      );
      if (!call.ok) {
        setError(call.message);
        return;
      }
      setLiveJobs((prev) => ({ ...prev, [id]: call.data }));
      if (call.data.renderStatus === "rendering") {
        scheduleRenderPoll(id);
      } else {
        router.refresh();
    onChanged?.();
      }
    }, 2000);
  }

  async function saveRecordingSelection(job: VideoJobView) {
    if (!canWrite || busy) return;
    setBusy(`recordings:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ renderRecordingIds: recordingIds }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setLiveJobs((prev) => ({ ...prev, [job.id]: call.data }));
    setRecordingDrafts((current) => {
      const next = { ...current };
      delete next[job.id];
      return next;
    });
    setMessage(
      recordingIds.length > 0
        ? "已保存本地录屏素材选择；重新合成时按选的顺序循环用作画面。"
        : "已清空本地录屏素材选择。",
    );
  }

  async function startRender(job: VideoJobView) {
    if (!canWrite || busy) return;
    setBusy(`render:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}/render`,
      { method: "POST" },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setLiveJobs((prev) => ({ ...prev, [job.id]: call.data }));
    setMessage("已开始本地合成。停在这一页可以看进度，完成后直接预览或去草稿箱。");
    scheduleRenderPoll(job.id);
  }

  return (
    <div className="video-workstation">
      <section className="panel" aria-label="新建视频工位">
        <div className="panel-heading">
          <div>
            <h2>新建一条视频</h2>
            <p>
              来源只接受生成知识包或已通过的需求主题。生成会注入同平台启用中的视频结构模板；
              模型不可用时记录失败原因，不编内容。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">来源类型</span>
            <select
              className="text-input"
              value={sourceKind}
              disabled={!canWrite}
              onChange={(event) => changeSourceKind(event.target.value as VideoSourceKind)}
            >
              <option value="pack">生成知识包</option>
              <option value="demand">已通过需求</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">
              {sourceKind === "pack" ? "生成知识包" : "已通过需求"}
            </span>
            <select
              className="text-input"
              value={sourceId}
              disabled={!canWrite}
              onChange={(event) => setSourceId(event.target.value)}
            >
              {sourceOptions.length === 0 ? (
                <option value="">
                  {sourceKind === "pack" ? "还没有生成知识包" : "还没有已通过的需求"}
                </option>
              ) : (
                sourceOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="field">
            <span className="field-label">平台</span>
            <select
              className="text-input"
              value={platform}
              disabled={!canWrite}
              onChange={(event) => setPlatform(event.target.value as VideoPlatformId)}
            >
              {VIDEO_PLATFORM_IDS.map((item) => (
                <option key={item} value={item}>
                  {VIDEO_PLATFORM_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">标题（可空，默认用来源标题）</span>
            <input
              className="text-input"
              maxLength={120}
              value={title}
              disabled={!canWrite}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null || sourceOptions.length === 0}
            onClick={() => void createJob()}
          >
            {busy === "create" ? "生成中…" : "生成脚本与分镜"}
          </button>
        </div>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </section>

      <section className="panel admin-table-panel" aria-label="视频工位列表">
        <div className="panel-heading">
          <div>
            <h2>视频列表</h2>
            <p>按最近更新时间倒序。状态只在本机流转，不会自动发布到任何平台。</p>
          </div>
        </div>
        {jobs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有视频</strong>
              <p>先从知识包或已通过需求生成一条。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">平台</th>
                  <th scope="col">标题</th>
                  <th scope="col">状态</th>
                  <th scope="col">时长</th>
                  <th scope="col">最新数据</th>
                  <th scope="col">最近更新</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>{VIDEO_PLATFORM_LABEL[job.platform]}</td>
                    <td>{job.title}</td>
                    <td>{VIDEO_JOB_STATUS_LABEL[job.status as VideoJobStatus]}</td>
                    <td>{job.durationSec ? `${job.durationSec} 秒` : "—"}</td>
                    <td className="form-hint">{metricLine(job)}</td>
                    <td>{formatTime(job.updatedAt)}</td>
                    <td>
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => selectJob(job)}
                      >
                        查看
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedJob ? (
        <section className="panel" aria-label="视频详情">
          <div className="panel-heading">
            <div>
              <h2>{selectedJob.title}</h2>
              <p>
                {VIDEO_PLATFORM_LABEL[selectedJob.platform]} · {jobSourceLabel(selectedJob)} ·{" "}
                {VIDEO_JOB_STATUS_LABEL[selectedJob.status as VideoJobStatus]}
                {selectedJob.exportPath ? ` · ${selectedJob.exportPath}/` : ""}
              </p>
              <p className="form-hint">
                结构模板：
                {selectedJob.structureTemplates.length > 0
                  ? selectedJob.structureTemplates
                      .map((template) => `${template.name} v${template.version}`)
                      .join("、")
                  : selectedJob.structureTemplateIds.length > 0
                    ? "引用的模板版本已不可用（仍保留旧 id）"
                    : "生成时没有启用中的视频模板"}
              </p>
            </div>
            {canWrite ? (
              <div className="llm-actions">
                <button
                  className="text-button"
                  type="button"
                  disabled={busy !== null || selectedJob.status === "exported"}
                  onClick={() => void regenerate(selectedJob)}
                >
                  {busy === `regenerate:${selectedJob.id}` ? "重生成中…" : "重生成"}
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={
                    busy !== null ||
                    !selectedJob.script ||
                    selectedJob.status === "reviewed" ||
                    selectedJob.status === "exported"
                  }
                  onClick={() => void runQa(selectedJob)}
                >
                  {busy === `qa:${selectedJob.id}` ? "质检中…" : "运行质检"}
                </button>
                <button
                  className="text-button"
                  type="button"
                  disabled={
                    busy !== null ||
                    (selectedJob.qa.review.status !== "passed" &&
                      selectedJob.qa.review.status !== "failed") ||
                    selectedJob.status === "reviewed" ||
                    selectedJob.status === "exported"
                  }
                  onClick={() => void markReviewed(selectedJob)}
                >
                  {busy === `review:${selectedJob.id}` ? "标记中…" : "标记已审"}
                </button>
                <button
                  className="primary-button"
                  type="button"
                  disabled={
                    busy !== null ||
                    (selectedJob.status !== "reviewed" && selectedJob.status !== "exported")
                  }
                  onClick={() => void exportJob(selectedJob)}
                >
                  {busy === `export:${selectedJob.id}`
                    ? "导出中…"
                    : selectedJob.status === "exported"
                      ? "重新导出素材包"
                      : "导出素材包"}
                </button>
              </div>
            ) : null}
          </div>

          <div
            className={`operations-health${selectedJob.qa.status === "failed" ? " health-warn" : ""}`}
          >
            <span>
              生成检查：{selectedJob.qa.status === "ok" ? "通过" : "未通过"}
              {selectedJob.qa.model ? ` · ${selectedJob.qa.model}` : ""}
            </span>
            {selectedJob.qa.reason ? (
              <>
                <span className="health-sep">·</span>
                <span>{selectedJob.qa.reason}</span>
              </>
            ) : null}
          </div>
          {selectedJob.qa.checks.length > 0 ? (
            <p className="form-hint">{selectedJob.qa.checks.join("；")}</p>
          ) : null}
          {selectedJob.qa.warnings.length > 0 ? (
            <p className="form-hint">注意：{selectedJob.qa.warnings.join("；")}</p>
          ) : null}

          <h3>质检</h3>
          <div
            className={`operations-health${
              selectedJob.qa.review.status === "failed" ? " health-warn" : ""
            }`}
          >
            <span>
              质检结果：{QA_REVIEW_LABEL[selectedJob.qa.review.status]}
              {selectedJob.qa.review.runAt
                ? ` · ${formatTime(selectedJob.qa.review.runAt)}`
                : ""}
            </span>
            {selectedJob.qa.review.override ? (
              <>
                <span className="health-sep">·</span>
                <span>
                  人工覆盖：{selectedJob.qa.review.override.reason}
                  {selectedJob.qa.review.override.at
                    ? `（${formatTime(selectedJob.qa.review.override.at)}）`
                    : ""}
                </span>
              </>
            ) : null}
          </div>
          {selectedJob.qa.review.checks.length > 0 ? (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">检查项</th>
                    <th scope="col">结果</th>
                    <th scope="col">说明</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedJob.qa.review.checks.map((item) => (
                    <tr key={item.id}>
                      <td>{item.label}</td>
                      <td
                        className={
                          item.status === "fail"
                            ? "health-warn"
                            : item.status === "warn"
                              ? "form-hint"
                              : undefined
                        }
                      >
                        {QA_STATUS_LABEL[item.status]}
                      </td>
                      <td>{item.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="form-hint">还没有运行质检。生成成功会自动跑一次，也可以点上面的「运行质检」。</p>
          )}
          {selectedJob.qa.review.status === "failed" &&
          selectedJob.status !== "reviewed" &&
          selectedJob.status !== "exported" &&
          canWrite ? (
            <label className="field">
              <span className="field-label">质检未通过，要人工覆盖请填理由（会写进 qa_json）</span>
              <input
                className="text-input"
                maxLength={500}
                value={overrideReason}
                onChange={(event) => setOverrideReason(event.target.value)}
                placeholder="例如：字速偏快是有意为之，已按实际配音调整"
              />
            </label>
          ) : null}

          <h3>本地合成成片</h3>
          <p className="form-hint">
            本地低成本合成：Windows 中文 TTS 配音 + ffmpeg 按分镜拼图并烧字幕，输出 1080×1920
            的 mp4。画面朴素，适合先把一条片子跑出来；要精修请走上面的剪映导入包。不接云渲染，
            不上传自动发布。
          </p>
          <div
            className={`operations-health${
              selectedJob.renderStatus === "failed" ? " health-warn" : ""
            }`}
          >
            <span>
              合成状态：{VIDEO_RENDER_STATUS_LABEL[selectedJob.renderStatus]}
              {selectedJob.renderStatus === "rendering" && selectedJob.renderStartedAt
                ? ` · 开始于 ${formatTime(selectedJob.renderStartedAt)}`
                : ""}
              {selectedJob.renderStatus === "ready" &&
              selectedJob.renderDurationSec !== null
                ? ` · ${selectedJob.renderDurationSec.toFixed(1)} 秒 · ${
                    selectedJob.renderWidth ?? 1080
                  }×${selectedJob.renderHeight ?? 1920}`
                : ""}
            </span>
            {selectedJob.renderNote ? (
              <>
                <span className="health-sep">·</span>
                <span>{selectedJob.renderNote}</span>
              </>
            ) : null}
          </div>
          {selectedJob.renderStatus === "rendering" ? (
            <p className="form-hint">
              正在合成：{selectedJob.renderNote ?? "准备中"}。配音、拼图和烧字幕依次进行，这条
              可能要几分钟；离开页面合成仍会继续。
            </p>
          ) : null}
          {selectedJob.renderError ? (
            <p className="form-error">合成失败：{selectedJob.renderError}</p>
          ) : null}
          {selectedJob.renderStatus === "failed" ? (
            <p className="form-hint">
              失败前完成到「{selectedJob.renderNote ?? "准备中"}」。音频、分镜和报告留在
              data/exports/video-{selectedJob.id}/render/，修好原因后可以重新合成，不会产出半成品。
            </p>
          ) : null}
          {selectedJob.renderStatus === "ready" && selectedJob.finalVideoPath ? (
            <>
              <p className="form-hint">
                成片：{selectedJob.finalVideoPath}
                {selectedJob.renderReport
                  ? ` · ${formatBytes(selectedJob.renderReport.output.bytes)} · ${selectedJob.renderReport.output.durationSec.toFixed(1)} 秒`
                  : ""}
              </p>
              <video
                controls
                preload="metadata"
                src={`/api/admin/media/video-jobs/${selectedJob.id}/video-file`}
                style={{
                  width: "100%",
                  maxWidth: 360,
                  borderRadius: 12,
                  backgroundColor: "#000",
                  display: "block",
                  marginBottom: 12,
                }}
              />
              <div className="llm-actions">
                <a className="text-button" href="#video-draft-controls">
                  去草稿箱
                </a>
                <a
                  className="text-button"
                  href={`/api/admin/media/video-jobs/${selectedJob.id}/video-file`}
                  target="_blank"
                  rel="noreferrer"
                >
                  单独打开成片
                </a>
              </div>
              {selectedJob.renderReport && selectedJob.renderReport.warnings.length > 0 ? (
                <p className="form-hint">
                  合成提示：{selectedJob.renderReport.warnings.join("；")}
                </p>
              ) : null}
              {selectedJob.renderReport ? (
                <p className="form-hint">
                  配音：{selectedJob.renderReport.ttsEngine}
                  {selectedJob.renderReport.ttsVoice
                    ? `（${selectedJob.renderReport.ttsVoice}）`
                    : ""}
                  · 字幕 {selectedJob.renderReport.subtitleCount} 条
                  {selectedJob.renderReport.sync.retimed
                    ? ` · 已按音频重排（最大差 ${selectedJob.renderReport.sync.maxDriftSec.toFixed(2)} 秒）`
                    : " · 与脚本时间码一致"}
                  · 占位 {selectedJob.renderReport.placeholders} 镜
                </p>
              ) : null}
            </>
          ) : null}
          <h3>本地录屏素材</h3>
          {recordings.length === 0 ? (
            <p className="form-hint">
              还没有导入录屏。到下方「结构模板」区点「导入本地录屏」，导入后可以在这里勾选。
            </p>
          ) : (
            <>
              <div className="llm-fields">
                {recordings.map((recording) => {
                  const duration = recording.videoDraft?.durationSec;
                  const shots = recording.videoDraft?.shotCount;
                  return (
                    <label className="check-row" key={recording.id}>
                      <input
                        type="checkbox"
                        disabled={!canWrite || busy !== null}
                        checked={recordingIds.includes(recording.id)}
                        onChange={(event) => {
                          if (!selectedJob) return;
                          const jobId = selectedJob.id;
                          const checked = event.target.checked;
                          setRecordingDrafts((current) => {
                            const base = current[jobId] ?? selectedJob.renderRecordingIds;
                            return {
                              ...current,
                              [jobId]: checked
                                ? [...base, recording.id]
                                : base.filter((id) => id !== recording.id),
                            };
                          });
                        }}
                      />
                      <span>
                        {recording.title}
                        {duration ? ` · ${duration} 秒` : ""}
                        {shots ? ` · ${shots} 镜` : ""}
                      </span>
                    </label>
                  );
                })}
              </div>
              {canWrite ? (
                <div className="llm-actions">
                  <button
                    className="text-button"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void saveRecordingSelection(selectedJob)}
                  >
                    {busy === `recordings:${selectedJob.id}` ? "保存中…" : "保存素材选择"}
                  </button>
                  <span className="form-hint">
                    重新合成时按勾选顺序循环作画面；不勾选则仍用知识包视觉图或渐变占位。
                  </span>
                </div>
              ) : null}
              <p className="form-hint">
                录屏只在本机读取，不上传第三方；素材选择变化后需要重新合成才会生效。
              </p>
            </>
          )}

          {canWrite ? (
            <div className="llm-actions">
              <button
                className="primary-button"
                type="button"
                disabled={
                  busy !== null ||
                  (selectedJob.status !== "reviewed" && selectedJob.status !== "exported") ||
                  renderStillRunning(selectedJob)
                }
                onClick={() => void startRender(selectedJob)}
              >
                {busy === `render:${selectedJob.id}`
                  ? "启动中…"
                  : renderStillRunning(selectedJob)
                    ? "合成中…"
                    : selectedJob.renderStatus === "ready"
                      ? "重新合成"
                      : "生成成片"}
              </button>
              {selectedJob.renderStatus === "rendering" && !renderStillRunning(selectedJob) ? (
                <span className="form-hint">上次合成超过 20 分钟没有结果，可以重新发起。</span>
              ) : null}
              {selectedJob.status !== "reviewed" && selectedJob.status !== "exported" ? (
                <span className="form-hint">先把脚本标记已审，才能本地合成成片。</span>
              ) : null}
            </div>
          ) : null}

          <h3>成片与草稿箱</h3>
          <p className="form-hint">
            成片：{selectedJob.finalVideoPath ?? "还没登记。可以本地合成，也可以从剪映导出 mp4 后上传，或填写本机路径。"}
          </p>
          {canWrite ? (
            <>
              <div className="llm-fields">
                <label className="field">
                  <span className="field-label">成片路径（剪映导出后的 mp4）</span>
                  <input
                    className="text-input"
                    maxLength={500}
                    value={videoPath}
                    onChange={(event) => setVideoPath(event.target.value)}
                    placeholder="D:/.../成片.mp4 或 data/uploads/videos/..."
                  />
                </label>
                <label className="field">
                  <span className="field-label">或直接上传 mp4（≤500 MB）</span>
                  <input
                    className="text-input"
                    type="file"
                    accept=".mp4,.mov,.m4v,video/mp4,video/quicktime"
                    disabled={busy !== null}
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      void uploadVideoFile(selectedJob, file);
                      event.target.value = "";
                    }}
                  />
                </label>
              </div>
              <div className="llm-actions">
                <button
                  className="text-button"
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void saveVideoPath(selectedJob)}
                >
                  {busy === `path:${selectedJob.id}` ? "登记中…" : "登记成片路径"}
                </button>
                {busy === `upload:${selectedJob.id}` ? <span className="form-hint">上传中…</span> : null}
              </div>

              <div id="video-draft-controls" />
              <div className="llm-fields">
                <label className="field">
                  <span className="field-label">草稿箱标题（默认第一标题候选）</span>
                  <input
                    className="text-input"
                    maxLength={80}
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">话题（空格或逗号分隔）</span>
                  <input
                    className="text-input"
                    maxLength={200}
                    value={draftTags}
                    onChange={(event) => setDraftTags(event.target.value)}
                  />
                </label>
              </div>
              <div className="llm-actions">
                <button
                  className="primary-button"
                  type="button"
                  disabled={
                    busy !== null ||
                    !selectedJob.finalVideoPath ||
                    (selectedJob.platform !== "douyin" &&
                      selectedJob.platform !== "wechat_channels") ||
                    (selectedJob.status !== "reviewed" && selectedJob.status !== "exported")
                  }
                  onClick={() => void uploadDraft(selectedJob)}
                >
                  {busy === `draft:${selectedJob.id}` ? "上传中…" : "传到草稿箱（不发布）"}
                </button>
              </div>
            </>
          ) : null}
          <p className="form-hint">
            草稿箱状态：{VIDEO_DRAFT_STATUS_LABEL[selectedJob.draftStatus]}
            {selectedJob.draftUploadedAt
              ? ` · ${formatTime(selectedJob.draftUploadedAt)}`
              : ""}
            {selectedJob.draftNote ? ` · ${selectedJob.draftNote}` : ""}
            {selectedJob.draftUrl ? (
              <>
                {" · "}
                <a href={selectedJob.draftUrl} target="_blank" rel="noreferrer">
                  平台链接
                </a>
              </>
            ) : null}
          </p>
          <p className="form-hint">
            抖音 / 视频号只上传并填写，停在发布前；视频号与公众号永远由人点发布。小红书与
            B站 这一期不传草稿箱。
          </p>

          <h3>发布与数据</h3>
          <p className="form-hint">
            {selectedJob.publishedAt
              ? `已登记发布：${formatTime(selectedJob.publishedAt)} · ${
                  selectedJob.publishedTitle ?? selectedJob.title
                }`
              : "还没登记发布。人工在平台发布后在这里登记，之后才会自动采集视频数据。"}
            {selectedJob.externalUrl ? (
              <>
                {" · "}
                <a href={selectedJob.externalUrl} target="_blank" rel="noreferrer">
                  公开链接
                </a>
              </>
            ) : null}
          </p>
          <p className="form-hint">
            最新数据：{metricLine(selectedJob)}
            {selectedJob.latestMetric
              ? ` · 采集于 ${selectedJob.latestMetric.collectedAt}（${selectedJob.latestMetric.source === "auto" ? "自动" : "人工"}）${
                  selectedJob.latestMetric.note ? ` · ${selectedJob.latestMetric.note}` : ""
                }`
              : ""}
          </p>
          {selectedJob.lastCollect ? (
            <p className="form-hint">
              最近采集：{selectedJob.lastCollect.status === "ok" ? "成功" : selectedJob.lastCollect.status === "skipped" ? "跳过" : "失败"}
              {" · "}
              {formatTime(selectedJob.lastCollect.startedAt)}
              {selectedJob.lastCollect.reason ? ` · ${selectedJob.lastCollect.reason}` : ""}
            </p>
          ) : null}
          <p className="form-hint">
            抖音读创作中心内容管理列表；小红书有公开链接时读公开页；视频号与 B站 本期没有
            只读数据入口，会如实记「跳过」。完播率列表不给就保持空，不估算。
          </p>
          {canWrite ? (
            <>
              <div className="llm-fields">
                <label className="field">
                  <span className="field-label">平台实际发布时间</span>
                  <input
                    className="text-input"
                    type="datetime-local"
                    value={publishAt}
                    disabled={busy !== null}
                    onChange={(event) => setPublishAt(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">平台实际标题（抖音按它对回列表）</span>
                  <input
                    className="text-input"
                    maxLength={120}
                    value={publishTitle}
                    disabled={busy !== null}
                    onChange={(event) => setPublishTitle(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">公开链接（可选；小红书采集需要）</span>
                  <input
                    className="text-input"
                    maxLength={500}
                    value={publishUrl}
                    disabled={busy !== null}
                    onChange={(event) => setPublishUrl(event.target.value)}
                    placeholder="https://..."
                  />
                </label>
              </div>
              <div className="llm-actions">
                <button
                  className="text-button"
                  type="button"
                  disabled={
                    busy !== null ||
                    (selectedJob.status !== "reviewed" && selectedJob.status !== "exported")
                  }
                  onClick={() => void registerPublish(selectedJob)}
                >
                  {busy === `publish:${selectedJob.id}` ? "登记中…" : "登记发布"}
                </button>
              </div>
            </>
          ) : null}

          {selectedJob.script ? (
            <>
              <h3>标题候选</h3>
              <ol>
                {selectedJob.script.titleCandidates.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ol>
              <h3>3 秒钩子</h3>
              <p>{selectedJob.script.hook3s}</p>
              <h3>口播稿</h3>
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">段时间</th>
                      <th scope="col">段落</th>
                      <th scope="col">口播</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedJob.script.segments.map((segment) => (
                      <tr key={segment.index}>
                        <td>
                          {segment.start}–{segment.end}
                        </td>
                        <td>{segment.section}</td>
                        <td>{segment.line}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3>逐行字幕</h3>
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">时间</th>
                      <th scope="col">字幕</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedJob.script.subtitles.map((line) => (
                      <tr key={line.index}>
                        <td>
                          {line.start}–{line.end}
                        </td>
                        <td>{line.text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3>封面与话题</h3>
              <p>封面：{selectedJob.script.coverText}</p>
              <p>
                标签：
                {selectedJob.script.hashtags.length > 0
                  ? selectedJob.script.hashtags.map((tag) => `#${tag}`).join(" ")
                  : "（无）"}
              </p>
            </>
          ) : (
            <p className="form-hint">还没有可用脚本；先重生成，失败原因见上方。</p>
          )}

          {selectedJob.storyboard ? (
            <>
              <h3>分镜表</h3>
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">镜号</th>
                      <th scope="col">时长</th>
                      <th scope="col">画面</th>
                      <th scope="col">素材</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedJob.storyboard.shots.map((shot) => (
                      <tr key={shot.shot}>
                        <td>{shot.shot}</td>
                        <td>{shot.durationSec} 秒</td>
                        <td>{shot.visual}</td>
                        <td>{shot.material}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3>素材清单</h3>
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">编号</th>
                      <th scope="col">类型</th>
                      <th scope="col">名称</th>
                      <th scope="col">占位路径</th>
                      <th scope="col">备注</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedJob.storyboard.materials.map((material) => (
                      <tr key={material.id}>
                        <td>{material.id}</td>
                        <td>{VIDEO_MATERIAL_KIND_LABEL[material.kind]}</td>
                        <td>{material.label}</td>
                        <td>{material.path}</td>
                        <td>{material.note ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
