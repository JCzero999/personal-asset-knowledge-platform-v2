"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  VIDEO_JOB_STATUS_LABEL,
  VIDEO_MATERIAL_KIND_LABEL,
  VIDEO_PLATFORM_IDS,
  VIDEO_PLATFORM_LABEL,
  VIDEO_SOURCE_KIND_LABEL,
  type VideoJobStatus,
  type VideoPlatformId,
  type VideoSourceKind,
} from "@/lib/video";
import type {
  ExportVideoResult,
  VideoJobView,
  VideoSourceOptions,
} from "@/modules/video";

/**
 * 视频工位客户端控件（ADR-099 第一期）。
 *
 * 只调本项目 JSON 接口：新建、重生成、标记已审、导出素材包。
 * 没有发布、上传或剪映工程按钮。
 */

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function jobSourceLabel(job: VideoJobView): string {
  return VIDEO_SOURCE_KIND_LABEL[job.sourceKind];
}

export function VideoWorkstation({
  jobs,
  sources,
  canWrite,
}: {
  jobs: VideoJobView[];
  sources: VideoSourceOptions;
  canWrite: boolean;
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

  const sourceOptions = sourceKind === "pack" ? sources.packs : sources.demands;
  const selectedJob = jobs.find((job) => job.id === selectedId) ?? jobs[0] ?? null;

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
    setTitle("");
    setMessage(
      call.data.qa.status === "ok"
        ? "已生成脚本与分镜。看完可以标记已审，再导出素材包。"
        : `已记录，但这次没有生成：${call.data.qa.reason ?? "原因未知"}。可以稍后重生成。`,
    );
    router.refresh();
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
        ? "已重生成，状态退回草稿。"
        : `重生成失败：${call.data.qa.reason ?? "原因未知"}。上一版脚本仍保留。`,
    );
    router.refresh();
  }

  async function markReviewed(job: VideoJobView) {
    if (!canWrite || busy) return;
    setBusy(`review:${job.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<VideoJobView>(
      `/api/admin/media/video-jobs/${job.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "reviewed" }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已标记为已审，现在可以导出素材包。");
    router.refresh();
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
                    <td>{formatTime(job.updatedAt)}</td>
                    <td>
                      <button
                        className="text-button"
                        type="button"
                        onClick={() => setSelectedId(job.id)}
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
                  disabled={busy !== null || selectedJob.status !== "draft"}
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
