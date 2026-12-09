"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  buildTemplateAdvice,
  STRUCTURE_KIND_LABEL,
  STRUCTURE_PLATFORM_LABEL,
  STRUCTURE_SAMPLE_STATUS_LABEL,
  STRUCTURE_SECTION_ROLE_LABEL,
  STRUCTURE_SOURCE_TYPE_LABEL,
  STRUCTURE_TEMPLATE_ADVICE_LABEL,
  STRUCTURE_TEMPLATE_ORIGIN_LABEL,
  STRUCTURE_TEMPLATE_STATUS_LABEL,
  STRUCTURE_TEXT_TYPE_LABEL,
  type StructureKind,
  type StructurePlatformId,
} from "@/lib/structures";
import type { VideoTemplateUsageStat } from "@/modules/video";
import {
  VIDEO_PLATFORM_IDS,
  VIDEO_PLATFORM_LABEL,
  type VideoPlatformId,
} from "@/lib/video";
import type {
  StructureCollectReport,
  StructureRunPlatformResult,
  StructureRunView,
  StructureSampleView,
  StructureSettingsView,
  StructureTemplateView,
} from "@/modules/structure";

/**
 * 结构模板库的客户端控件（ADR-091）。
 *
 * 只调本项目 JSON 接口；采集走本机桥接，页面不碰平台账号。
 */

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function featureSummary(sample: StructureSampleView): string {
  if (sample.kind === "video") {
    const draft = sample.videoDraft;
    if (!draft) return "视频字段不完整";
    const duration = draft.durationSec === null ? "时长待补" : `${draft.durationSec} 秒`;
    const shots = draft.shotCount === null ? "分镜待补" : `${draft.shotCount} 镜`;
    const hook = draft.hookType ?? "钩子待补";
    const subtitle = draft.subtitleStyle ?? "字幕待补";
    const cta = draft.cta ?? "CTA 待补";
    return `${duration} · ${shots} · ${hook} · ${subtitle} · ${cta}`;
  }
  const features = sample.structure;
  if (!features) return "结构统计不可用";
  const path = `${STRUCTURE_TEXT_TYPE_LABEL[features.openingType]} → ${STRUCTURE_TEXT_TYPE_LABEL[features.endingType]}`;
  return `${path} · ${features.paragraphCount} 段 / 均 ${features.avgParagraphChars} 字 · ${features.imageCount} 图 · ${features.listItemCount} 个清单项`;
}

function kindSummary(sample: StructureSampleView): string {
  if (sample.kind === "video" && sample.videoDraft?.shotCount != null) {
    return `视频 · ${sample.videoDraft.shotCount} 镜`;
  }
  return STRUCTURE_KIND_LABEL[sample.kind];
}

function sampleSourceLabel(sample: StructureSampleView): string {
  return STRUCTURE_SOURCE_TYPE_LABEL[sample.sourceType] ?? "公开采集";
}

function skeletonSummary(template: StructureTemplateView): string {
  if (template.kind === "video" && template.video) {
    return `${template.video.durationSec} 秒 · 钩子 ${template.video.hookType} · ${template.video.shotCount} 镜 · ${template.video.subtitleStyle} · CTA ${template.video.cta}`;
  }
  const skeleton = template.skeleton;
  if (!skeleton) return "骨架不可用";
  const roles = skeleton.sections
    .map((section) => STRUCTURE_SECTION_ROLE_LABEL[section.role])
    .join(" → ");
  return `${STRUCTURE_TEXT_TYPE_LABEL[skeleton.hook.type]} → ${roles} → ${STRUCTURE_TEXT_TYPE_LABEL[skeleton.ending.type]}`;
}

function platformResultsSummary(results: StructureRunPlatformResult[]): string {
  if (results.length === 0) return "没有来源记录";
  return results
    .map((result) => {
      const label = STRUCTURE_PLATFORM_LABEL[result.platform];
      if (result.status === "ok") {
        return `${label} 新增 ${result.inserted} / 读到 ${result.found}`;
      }
      return `${label} ${result.status === "skipped" ? "跳过" : "失败"}${result.rateLimited ? "（限速）" : ""}`;
    })
    .join("；");
}

function runSummary(run: StructureRunView): string {
  return platformResultsSummary(run.results);
}

export function StructureTemplatePanel({
  settings,
  samples,
  templates,
  runs,
  templateStats,
  templateBaseline,
  sampleBatchCounts,
  canWrite,
  onChanged,
}: {
  settings: StructureSettingsView;
  samples: StructureSampleView[];
  templates: StructureTemplateView[];
  runs: StructureRunView[];
  templateStats: Record<string, VideoTemplateUsageStat>;
  templateBaseline: VideoTemplateUsageStat;
  sampleBatchCounts: Record<string, number>;
  canWrite: boolean;
  /** 河系抽屉里使用时，写操作成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [minLikes, setMinLikes] = useState(String(settings.minLikes));
  const [minPlays, setMinPlays] = useState(String(settings.minPlays));
  const [articleUrl, setArticleUrl] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | StructureKind>("all");
  const [videoTitle, setVideoTitle] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [videoPlatform, setVideoPlatform] = useState<VideoPlatformId>("douyin");
  const [videoDuration, setVideoDuration] = useState("45");
  const [videoHookType, setVideoHookType] = useState("问题开场");
  const [videoShotCount, setVideoShotCount] = useState("8");
  const [videoSubtitleStyle, setVideoSubtitleStyle] = useState("逐行大字");
  const [videoCta, setVideoCta] = useState("评论区说说你的做法");
  const [videoBreakdown, setVideoBreakdown] = useState(
    '{\n  "hook": "先给结果",\n  "body": ["步骤一", "步骤二"],\n  "cta": "评论区说说你的做法"\n}',
  );
  const [recordingPlatform, setRecordingPlatform] = useState<VideoPlatformId>("douyin");
  const [recordingTitle, setRecordingTitle] = useState("");
  const [recordingPath, setRecordingPath] = useState("");
  const [recordingFile, setRecordingFile] = useState<File | null>(null);
  const [collectPlatform, setCollectPlatform] = useState<VideoPlatformId>("douyin");
  const [collectKeyword, setCollectKeyword] = useState("");
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [completeHook, setCompleteHook] = useState("");
  const [completeSubtitle, setCompleteSubtitle] = useState("");
  const [completeCta, setCompleteCta] = useState("");
  const [completeShots, setCompleteShots] = useState("");
  const [versionSourceId, setVersionSourceId] = useState(templates[0]?.id ?? "");
  const [versionName, setVersionName] = useState(templates[0]?.name ?? "");
  const [versionHook, setVersionHook] = useState(templates[0]?.video?.hookType ?? "");
  const [versionSubtitle, setVersionSubtitle] = useState(
    templates[0]?.video?.subtitleStyle ?? "",
  );
  const [versionCta, setVersionCta] = useState(templates[0]?.video?.cta ?? "");
  const [versionShots, setVersionShots] = useState(
    templates[0]?.video ? String(templates[0].video.shotCount) : "",
  );
  const [versionDuration, setVersionDuration] = useState(
    templates[0]?.video ? String(templates[0].video.durationSec) : "",
  );
  const [versionSkeleton, setVersionSkeleton] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const pendingByPlatform = samples.reduce<Record<string, number>>((acc, sample) => {
    if (sample.status === "pending") {
      const key = `${sample.kind}:${sample.platform}`;
      acc[key] = (acc[key] ?? 0) + 1;
    }
    return acc;
  }, {});
  const visibleSamples =
    kindFilter === "all" ? samples : samples.filter((sample) => sample.kind === kindFilter);
  const templateRows = templates.map((template) => {
    const stat = templateStats[template.id];
    const sampleCount = template.sampleBatchId
      ? (sampleBatchCounts[template.sampleBatchId] ?? 0)
      : 0;
    const advice = stat
      ? buildTemplateAdvice(stat, templateBaseline)
      : {
          action: "insufficient" as const,
          label: STRUCTURE_TEMPLATE_ADVICE_LABEL.insufficient,
          basis: "还没有引用这条模板的视频任务指标",
        };
    return { template, stat, sampleCount, advice };
  });

  async function saveSettings() {
    if (!canWrite || busy) return;
    setBusy("settings");
    setError(null);
    setMessage(null);
    const call = await callJson<StructureSettingsView>("/api/admin/structures", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        enabled,
        minLikes: Number(minLikes || 0),
        minPlays: Number(minPlays || 0),
      }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已保存。开关与阈值只影响之后生成的文案，不改已有草稿。");
    router.refresh();
    onChanged?.();
  }

  async function collect() {
    if (!canWrite || busy) return;
    setBusy("collect");
    setError(null);
    setMessage(null);
    const call = await callJson<StructureCollectReport>("/api/admin/structures/collect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      `采集完成：新增 ${call.data.inserted} 条，重复 ${call.data.duplicates} 条，过滤 ${call.data.filtered} 条。${platformResultsSummary(call.data.platforms)}`,
    );
    router.refresh();
    onChanged?.();
  }

  async function scrapeArticle() {
    if (!canWrite || busy) return;
    const url = articleUrl.trim();
    if (!url) {
      setError("先粘贴一篇公开公众号文章链接");
      return;
    }
    setBusy("article");
    setError(null);
    setMessage(null);
    const call = await callJson<{
      ok: boolean;
      skipped: boolean;
      reason: string | null;
      sample: StructureSampleView | null;
    }>("/api/admin/structures/article", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (!call.data.ok) {
      setMessage(call.data.reason ?? "这篇没有读到可用结构");
    } else {
      setMessage(
        call.data.sample
          ? `已拆解：${call.data.sample.title}（${featureSummary(call.data.sample)}）`
          : "已拆解这篇公开文章",
      );
      setArticleUrl("");
    }
    router.refresh();
    onChanged?.();
  }

  async function generate(platform: StructurePlatformId, kind: StructureKind) {
    if (!canWrite || busy) return;
    setBusy(`generate:${kind}:${platform}`);
    setError(null);
    setMessage(null);
    const call = await callJson<{
      status: "ok" | "skipped" | "failed";
      reason: string | null;
      templates: StructureTemplateView[];
      usedSamples: number;
    }>("/api/admin/structures/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ platform, kind }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (call.data.status !== "ok") {
      setMessage(call.data.reason ?? "这次没有生成模板");
      return;
    }
    setMessage(
      `已生成 ${call.data.templates.length} 条${STRUCTURE_KIND_LABEL[kind]}草稿，使用 ${call.data.usedSamples} 条样本。启用后才会注入生成。`,
    );
    router.refresh();
    onChanged?.();
  }

  async function createVideoSample() {
    if (!canWrite || busy) return;
    let breakdown: unknown;
    try {
      breakdown = JSON.parse(videoBreakdown) as unknown;
    } catch {
      setError("结构拆解不是合法 JSON");
      return;
    }
    setBusy("sample:video");
    setError(null);
    setMessage(null);
    const call = await callJson<StructureSampleView>("/api/admin/structures/samples", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        platform: videoPlatform,
        title: videoTitle,
        url: videoUrl.trim() || undefined,
        video: {
          durationSec: Number(videoDuration),
          hookType: videoHookType,
          shotCount: Number(videoShotCount),
          subtitleStyle: videoSubtitleStyle,
          cta: videoCta,
        },
        breakdown,
      }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("视频样本已记录，等待归纳。");
    setVideoTitle("");
    setVideoUrl("");
    router.refresh();
    onChanged?.();
  }

  async function importRecording() {
    if (!canWrite || busy) return;
    if (!recordingFile && !recordingPath.trim()) {
      setError("先选择录屏文件或填写本机路径");
      return;
    }
    setBusy("recording");
    setError(null);
    setMessage(null);
    let call;
    if (recordingFile) {
      const form = new FormData();
      form.set("file", recordingFile);
      form.set("platform", recordingPlatform);
      if (recordingTitle.trim()) form.set("title", recordingTitle.trim());
      call = await callJson<StructureSampleView>("/api/admin/structures/recordings", {
        method: "POST",
        body: form,
      });
    } else {
      call = await callJson<StructureSampleView>("/api/admin/structures/recordings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          localPath: recordingPath.trim(),
          platform: recordingPlatform,
          title: recordingTitle.trim() || undefined,
        }),
      });
    }
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const duration = call.data.videoDraft?.durationSec;
    const shots = call.data.videoDraft?.shotCount;
    setMessage(
      `录屏已导入：${call.data.title}（${duration ?? "?"} 秒，${shots ?? "?"} 个镜头）。补全钩子 / 字幕风格 / CTA 并确认后才会参与模板归纳。`,
    );
    setRecordingFile(null);
    setRecordingPath("");
    setRecordingTitle("");
    router.refresh();
    onChanged?.();
  }

  async function collectVideo() {
    if (!canWrite || busy) return;
    setBusy("collect:video");
    setError(null);
    setMessage(null);
    const call = await callJson<StructureCollectReport>(
      "/api/admin/structures/video-collect",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          platform: collectPlatform,
          keyword: collectKeyword.trim() || undefined,
        }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const source = call.data.platforms[0];
    if (call.data.status === "skipped" || call.data.status === "failed") {
      setMessage(
        `${STRUCTURE_PLATFORM_LABEL[collectPlatform]} 没有采到样本：${
          source?.reason ?? "平台拦截或没有公开结果"
        }。可改用下图的手工录入样本。`,
      );
    } else {
      setMessage(
        `${STRUCTURE_PLATFORM_LABEL[collectPlatform]} 采集完成：新增 ${call.data.inserted} 条，重复 ${call.data.duplicates} 条，过滤 ${call.data.filtered} 条。样本需补全并确认后才会参与归纳。`,
      );
    }
    router.refresh();
    onChanged?.();
  }

  function startComplete(sample: StructureSampleView) {
    setCompletingId(sample.id);
    setCompleteHook(sample.videoDraft?.hookType ?? "");
    setCompleteSubtitle(sample.videoDraft?.subtitleStyle ?? "");
    setCompleteCta(sample.videoDraft?.cta ?? "");
    setCompleteShots(sample.videoDraft?.shotCount ? String(sample.videoDraft.shotCount) : "");
    setError(null);
    setMessage(null);
  }

  async function submitComplete(sample: StructureSampleView) {
    if (!canWrite || busy) return;
    const duration = sample.videoDraft?.durationSec;
    if (!duration) {
      setError("这条样本没有时长，先手工录入一条完整样本");
      return;
    }
    setBusy(`complete:${sample.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<StructureSampleView>(
      `/api/admin/structures/samples/${sample.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "complete",
          video: {
            durationSec: duration,
            hookType: completeHook,
            shotCount: Number(completeShots || sample.videoDraft?.shotCount || 0),
            subtitleStyle: completeSubtitle,
            cta: completeCta,
          },
        }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setCompletingId(null);
    setMessage("已补全并确认；这条视频样本现在可以参与模板归纳。");
    router.refresh();
    onChanged?.();
  }

  function selectVersionSource(id: string) {
    setVersionSourceId(id);
    const template = templates.find((item) => item.id === id);
    setVersionName(template?.name ?? "");
    setVersionHook(template?.video?.hookType ?? "");
    setVersionSubtitle(template?.video?.subtitleStyle ?? "");
    setVersionCta(template?.video?.cta ?? "");
    setVersionShots(template?.video ? String(template.video.shotCount) : "");
    setVersionDuration(template?.video ? String(template.video.durationSec) : "");
    setVersionSkeleton(template?.skeleton ? JSON.stringify(template.skeleton, null, 2) : "");
  }

  async function createVersion() {
    if (!canWrite || busy || !versionSourceId) return;
    const source = templates.find((item) => item.id === versionSourceId);
    if (!source) return;
    const body: Record<string, unknown> = { name: versionName };
    if (source.kind === "video") {
      body.video = {
        durationSec: Number(versionDuration),
        hookType: versionHook,
        shotCount: Number(versionShots),
        subtitleStyle: versionSubtitle,
        cta: versionCta,
      };
    } else {
      try {
        body.skeleton = JSON.parse(versionSkeleton) as unknown;
      } catch {
        setError("骨架不是合法 JSON");
        return;
      }
    }
    setBusy("version");
    setError(null);
    setMessage(null);
    const call = await callJson<StructureTemplateView>(
      `/api/admin/structures/templates/${versionSourceId}/versions`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      `已生成新版本 v${call.data.version}（${call.data.name}），旧任务仍指向旧版；启用新版本后才会注入生成。`,
    );
    setVersionSourceId(call.data.id);
    router.refresh();
    onChanged?.();
  }

  async function saveName(template: StructureTemplateView) {
    if (!canWrite || busy) return;
    const name = (names[template.id] ?? template.name).trim();
    if (name.length < 2) {
      setError("模板名称至少 2 个字");
      return;
    }
    setBusy(`name:${template.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<StructureTemplateView>(
      `/api/admin/structures/templates/${template.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("模板名称已保存。");
    router.refresh();
    onChanged?.();
  }

  async function setStatus(template: StructureTemplateView, status: "active" | "archived") {
    if (!canWrite || busy) return;
    setBusy(`status:${template.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<StructureTemplateView>(
      `/api/admin/structures/templates/${template.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(status === "active" ? "已启用，之后生成的文案会按它组织结构。" : "已停用。");
    router.refresh();
    onChanged?.();
  }

  async function dismissSample(sample: StructureSampleView) {
    if (!canWrite || busy) return;
    setBusy(`sample:${sample.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<StructureSampleView>(
      `/api/admin/structures/samples/${sample.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "dismissed" }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已忽略这条样本，数据保留。");
    router.refresh();
    onChanged?.();
  }

  return (
    <div className="structure-panel">
      <section className="panel" aria-label="结构模板开关">
        <div className="panel-heading">
          <div>
            <h2>开关与信号阈值</h2>
            <p>
              默认开启，但没有启用中的模板时等于不启用。阈值只用于采集时筛选「数据好的」样本；
              留 0 表示取各源列表里信号最高的一批。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">结构模板</span>
            <label className="check-row">
              <input
                type="checkbox"
                checked={enabled}
                disabled={!canWrite}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <span>生成文案时按平台注入 active 模板</span>
            </label>
          </label>
          <label className="field">
            <span className="field-label">最低点赞</span>
            <input
              className="text-input"
              type="number"
              min={0}
              step={1}
              value={minLikes}
              disabled={!canWrite}
              onChange={(event) => setMinLikes(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">最低播放</span>
            <input
              className="text-input"
              type="number"
              min={0}
              step={1}
              value={minPlays}
              disabled={!canWrite}
              onChange={(event) => setMinPlays(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void saveSettings()}
          >
            {busy === "settings" ? "保存中…" : "保存开关与阈值"}
          </button>
        </div>
      </section>

      <section className="panel" aria-label="采集结构样本">
        <div className="panel-heading">
          <div>
            <h2>采集公开样本</h2>
            <p>
              小红书 / 抖音 / B站走公开搜索页，公众号走公开搜索引擎与粘贴公开文章链接。
              每源每轮最多 3 条，同源 60 秒内只跑一次、每天最多 3 轮；读不到就记跳过，不伪造。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">粘贴公众号文章链接</span>
            <input
              className="text-input"
              placeholder="https://mp.weixin.qq.com/s/..."
              value={articleUrl}
              disabled={!canWrite}
              onChange={(event) => setArticleUrl(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void collect()}
          >
            {busy === "collect" ? "采集中…" : "立即采集公开样本"}
          </button>
          <button
            className="text-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void scrapeArticle()}
          >
            {busy === "article" ? "拆解中…" : "拆解这篇公众号文章"}
          </button>
        </div>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </section>

      <section className="panel" aria-label="采集爆款视频样本">
        <div className="panel-heading">
          <div>
            <h2>采集爆款视频样本</h2>
            <p>
              按雷达关键词在抖音 / 小红书 / B站公开搜索页找「低粉高赞」视频，只读标题、点赞、
              时长、链接等公开元数据；不下载视频、不登录他人账号、不高频请求。视频号没有公开搜索页，
              会如实记跳过并改用手工录入。采到的样本要补全并确认后才参与模板归纳。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">平台</span>
            <select
              className="text-input"
              value={collectPlatform}
              disabled={!canWrite}
              onChange={(event) => setCollectPlatform(event.target.value as VideoPlatformId)}
            >
              {VIDEO_PLATFORM_IDS.map((platform) => (
                <option key={platform} value={platform}>
                  {VIDEO_PLATFORM_LABEL[platform]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">关键词（可空，默认用雷达词）</span>
            <input
              className="text-input"
              maxLength={40}
              placeholder="例如：简历 转行"
              value={collectKeyword}
              disabled={!canWrite}
              onChange={(event) => setCollectKeyword(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void collectVideo()}
          >
            {busy === "collect:video" ? "采集中…" : "采集低粉高赞视频样本"}
          </button>
        </div>
      </section>

      <section className="panel" aria-label="导入本地录屏">
        <div className="panel-heading">
          <div>
            <h2>导入本地录屏</h2>
            <p>
              导入主人自己的录屏，本机用 ffprobe / ffmpeg 读时长、分辨率、帧率与音轨，
              按场景切换切镜头并抽 3 帧看字幕；不上传第三方、不公开。文件复制到
              `data/uploads/recordings/`（已在 .gitignore 覆盖），源文件不动。
              录屏同时作为成片合成可选的本地素材。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">平台</span>
            <select
              className="text-input"
              value={recordingPlatform}
              disabled={!canWrite}
              onChange={(event) => setRecordingPlatform(event.target.value as VideoPlatformId)}
            >
              {VIDEO_PLATFORM_IDS.map((platform) => (
                <option key={platform} value={platform}>
                  {VIDEO_PLATFORM_LABEL[platform]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">标题（可空，默认用文件名）</span>
            <input
              className="text-input"
              maxLength={200}
              value={recordingTitle}
              disabled={!canWrite}
              onChange={(event) => setRecordingTitle(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">选择本机录屏（≤2GB）</span>
            <input
              className="text-input"
              type="file"
              accept=".mp4,.mov,.m4v,.webm,video/*"
              disabled={!canWrite}
              onChange={(event) => setRecordingFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <label className="field">
            <span className="field-label">或填写本机绝对路径</span>
            <input
              className="text-input"
              placeholder="D:/recordings/demo.mp4"
              value={recordingPath}
              disabled={!canWrite}
              onChange={(event) => setRecordingPath(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void importRecording()}
          >
            {busy === "recording" ? "分析中…" : "导入并分析录屏"}
          </button>
        </div>
      </section>

      <section className="panel" aria-label="手工记录视频结构样本">
        <div className="panel-heading">
          <div>
            <h2>手工记录视频样本</h2>
            <p>
              视频样本只记标题、可选公开链接、时长、钩子类型、分镜数、字幕风格、CTA
              与结构拆解；不下载视频、不存作者。与图文样本共用审核区，可按类型筛选。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">平台</span>
            <select
              className="text-input"
              value={videoPlatform}
              disabled={!canWrite}
              onChange={(event) => setVideoPlatform(event.target.value as VideoPlatformId)}
            >
              {VIDEO_PLATFORM_IDS.map((platform) => (
                <option key={platform} value={platform}>
                  {VIDEO_PLATFORM_LABEL[platform]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">样本标题</span>
            <input
              className="text-input"
              maxLength={120}
              placeholder="这条视频讲什么"
              value={videoTitle}
              disabled={!canWrite}
              onChange={(event) => setVideoTitle(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">公开链接（可空）</span>
            <input
              className="text-input"
              placeholder="https://..."
              value={videoUrl}
              disabled={!canWrite}
              onChange={(event) => setVideoUrl(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">时长（秒）</span>
            <input
              className="text-input"
              type="number"
              min={1}
              max={3600}
              value={videoDuration}
              disabled={!canWrite}
              onChange={(event) => setVideoDuration(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">钩子类型</span>
            <input
              className="text-input"
              maxLength={20}
              value={videoHookType}
              disabled={!canWrite}
              onChange={(event) => setVideoHookType(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">分镜数</span>
            <input
              className="text-input"
              type="number"
              min={1}
              max={200}
              value={videoShotCount}
              disabled={!canWrite}
              onChange={(event) => setVideoShotCount(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">字幕风格</span>
            <input
              className="text-input"
              maxLength={40}
              value={videoSubtitleStyle}
              disabled={!canWrite}
              onChange={(event) => setVideoSubtitleStyle(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">结尾 CTA</span>
            <input
              className="text-input"
              maxLength={80}
              value={videoCta}
              disabled={!canWrite}
              onChange={(event) => setVideoCta(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">结构拆解（JSON 对象）</span>
            <textarea
              className="text-input"
              rows={5}
              value={videoBreakdown}
              disabled={!canWrite}
              onChange={(event) => setVideoBreakdown(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void createVideoSample()}
          >
            {busy === "sample:video" ? "记录中…" : "记录这条视频样本"}
          </button>
        </div>
      </section>

      <section className="panel admin-table-panel" aria-label="最近采集记录">
        <div className="panel-heading">
          <div>
            <h2>最近采集记录</h2>
            <p>每轮各来源的结果、新增条数与限速情况；跳过与失败都写原因。</p>
          </div>
        </div>
        {runs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有采集记录</strong>
              <p>先点「立即采集公开样本」，或粘贴一篇公开公众号文章。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">状态</th>
                  <th scope="col">各来源</th>
                  <th scope="col">限速</th>
                  <th scope="col">原因</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>{formatTime(run.startedAt)}</td>
                    <td>{run.status}</td>
                    <td>{runSummary(run)}</td>
                    <td>{run.rateLimited}</td>
                    <td>{run.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel admin-table-panel" aria-label="结构样本">
        <div className="panel-heading">
          <div>
            <h2>结构样本</h2>
            <p>
              只存标题、公开链接、列表信号与结构统计，不存正文、不下载图片、不存作者。
              待归纳的样本会被「生成模板」使用一次。
            </p>
          </div>
        </div>
        <div className="llm-actions structure-kind-filter" aria-label="样本类型筛选">
          {(["all", "article", "video"] as const).map((kind) => (
            <button
              className={kindFilter === kind ? "primary-button" : "text-button"}
              key={kind}
              type="button"
              onClick={() => setKindFilter(kind)}
            >
              {kind === "all" ? "全部" : STRUCTURE_KIND_LABEL[kind]}
              （
              {kind === "all"
                ? samples.length
                : samples.filter((sample) => sample.kind === kind).length}
              ）
            </button>
          ))}
        </div>
        {visibleSamples.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有样本</strong>
              <p>先采一轮，粘贴一篇公开公众号文章，或手工记一条视频样本。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">类型</th>
                  <th scope="col">平台</th>
                  <th scope="col">来源</th>
                  <th scope="col">标题</th>
                  <th scope="col">视频 / 结构</th>
                  <th scope="col">信号</th>
                  <th scope="col">低粉高赞</th>
                  <th scope="col">状态</th>
                  <th scope="col">采集时间</th>
                  {canWrite ? <th scope="col">操作</th> : null}
                </tr>
              </thead>
              <tbody>
                {visibleSamples.map((sample) => (
                  <tr key={sample.id}>
                    <td>{kindSummary(sample)}</td>
                    <td>{STRUCTURE_PLATFORM_LABEL[sample.platform]}</td>
                    <td>
                      {sampleSourceLabel(sample)}
                      {sample.sourceType === "local_recording" && sample.sourceFilePath ? (
                        <>
                          <br />
                          <a
                            href={`/api/admin/structures/recordings/${sample.id}/file`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            预览录屏
                          </a>
                        </>
                      ) : null}
                    </td>
                    <td>
                      {sample.url ? (
                        <a href={sample.url} target="_blank" rel="noreferrer">
                          {sample.title}
                        </a>
                      ) : (
                        sample.title
                      )}
                    </td>
                    <td>{featureSummary(sample)}</td>
                    <td>
                      {Object.entries(sample.signals)
                        .map(([key, value]) => `${key}:${value}`)
                        .join(" / ") || "—"}
                    </td>
                    <td>{sample.lowFollowerHighLike ? "是" : "—"}</td>
                    <td>
                      {STRUCTURE_SAMPLE_STATUS_LABEL[sample.status]}
                      {sample.kind === "video" ? (
                        <span className="form-hint">
                          {sample.confirmedAt ? " · 已确认" : " · 待确认"}
                        </span>
                      ) : null}
                    </td>
                    <td>{formatTime(sample.collectedAt)}</td>
                    {canWrite ? (
                      <td>
                        {sample.status === "pending" && sample.kind === "video" && !sample.confirmedAt ? (
                          <button
                            className="text-button"
                            type="button"
                            disabled={busy !== null}
                            onClick={() => startComplete(sample)}
                          >
                            补全
                          </button>
                        ) : null}{" "}
                        {sample.status === "pending" ? (
                          <button
                            className="text-button"
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void dismissSample(sample)}
                          >
                            忽略
                          </button>
                        ) : null}
                        {sample.status !== "pending" ? "—" : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {completingId ? (
        <section className="panel" aria-label="补全视频样本">
          <div className="panel-heading">
            <div>
              <h2>补全并确认视频样本</h2>
              <p>
                时长与分镜数来自采集 / 录屏分析；钩子类型、字幕风格与 CTA 需要人工补。
                确认后才会进入视频模板归纳。
              </p>
            </div>
          </div>
          <div className="llm-fields">
            <label className="field">
              <span className="field-label">钩子类型</span>
              <input
                className="text-input"
                maxLength={20}
                value={completeHook}
                onChange={(event) => setCompleteHook(event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">分镜数</span>
              <input
                className="text-input"
                type="number"
                min={1}
                max={200}
                value={completeShots}
                onChange={(event) => setCompleteShots(event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">字幕风格</span>
              <input
                className="text-input"
                maxLength={40}
                value={completeSubtitle}
                onChange={(event) => setCompleteSubtitle(event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">结尾 CTA</span>
              <input
                className="text-input"
                maxLength={80}
                value={completeCta}
                onChange={(event) => setCompleteCta(event.target.value)}
              />
            </label>
          </div>
          <div className="llm-actions">
            <button
              className="primary-button"
              type="button"
              disabled={busy !== null}
              onClick={() => {
                const sample = samples.find((item) => item.id === completingId);
                if (sample) void submitComplete(sample);
              }}
            >
              {busy?.startsWith("complete:") ? "保存中…" : "补全并确认"}
            </button>
            <button
              className="text-button"
              type="button"
              disabled={busy !== null}
              onClick={() => setCompletingId(null)}
            >
              取消
            </button>
          </div>
        </section>
      ) : null}

      <section className="panel admin-table-panel" aria-label="结构模板">
        <div className="panel-heading">
          <div>
            <h2>结构模板</h2>
            <p>
              由模型把待归纳样本总结成平台模板，先进草稿。启用后只作为「组织要求」注入生成，
              不改字数、话题与发布边界。
            </p>
          </div>
        </div>
        <div className="llm-actions structure-generate-row">
          {(["xiaohongshu", "douyin", "wechat_mp", "bilibili"] as const).map((platform) => (
            <button
              className="text-button"
              key={`article:${platform}`}
              type="button"
              disabled={
                !canWrite || busy !== null || (pendingByPlatform[`article:${platform}`] ?? 0) === 0
              }
              onClick={() => void generate(platform, "article")}
            >
              {busy === `generate:article:${platform}`
                ? "归纳中…"
                : `用待归纳样本生成${STRUCTURE_PLATFORM_LABEL[platform]}图文模板`}
              （{pendingByPlatform[`article:${platform}`] ?? 0}）
            </button>
          ))}
          {VIDEO_PLATFORM_IDS.map((platform) => (
            <button
              className="text-button"
              key={`video:${platform}`}
              type="button"
              disabled={
                !canWrite || busy !== null || (pendingByPlatform[`video:${platform}`] ?? 0) === 0
              }
              onClick={() => void generate(platform, "video")}
            >
              {busy === `generate:video:${platform}`
                ? "归纳中…"
                : `用待归纳样本生成${VIDEO_PLATFORM_LABEL[platform]}视频模板`}
              （{pendingByPlatform[`video:${platform}`] ?? 0}）
            </button>
          ))}
        </div>
        {templates.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有模板</strong>
              <p>先攒几篇同平台样本，再点上面的「生成模板」。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">类型</th>
                  <th scope="col">平台</th>
                  <th scope="col">名称</th>
                  <th scope="col">版本</th>
                  <th scope="col">骨架</th>
                  <th scope="col">技巧</th>
                  <th scope="col">样本 / 任务</th>
                  <th scope="col">均指标</th>
                  <th scope="col">建议</th>
                  <th scope="col">来源</th>
                  <th scope="col">状态</th>
                  {canWrite ? <th scope="col">操作</th> : null}
                </tr>
              </thead>
              <tbody>
                {templateRows.map(({ template, stat, sampleCount, advice }) => (
                  <tr key={template.id}>
                    <td>{STRUCTURE_KIND_LABEL[template.kind]}</td>
                    <td>{STRUCTURE_PLATFORM_LABEL[template.platform]}</td>
                    <td>
                      {canWrite ? (
                        <input
                          className="text-input"
                          maxLength={60}
                          value={names[template.id] ?? template.name}
                          onChange={(event) =>
                            setNames((current) => ({
                              ...current,
                              [template.id]: event.target.value,
                            }))
                          }
                        />
                      ) : (
                        template.name
                      )}
                    </td>
                    <td>v{template.version}</td>
                    <td>{skeletonSummary(template)}</td>
                    <td>{template.tricks.join("、") || "—"}</td>
                    <td>
                      样本 {sampleCount} / 任务 {stat?.taskCount ?? 0}
                      {stat?.publishedCount ? `（已发布 ${stat.publishedCount}）` : ""}
                    </td>
                    <td className="form-hint">
                      {stat && stat.metricWorks > 0
                        ? `播 ${stat.avgViews ?? "—"} · 赞 ${stat.avgLikes ?? "—"} · 完播 ${
                            stat.avgCompletionRate === null
                              ? "—"
                              : `${Math.round(stat.avgCompletionRate * 1000) / 10}%`
                          }`
                        : "还没有指标"}
                    </td>
                    <td>
                      {advice.label}
                      <br />
                      <span className="form-hint">{advice.basis}</span>
                    </td>
                    <td>
                      {template.sourceSummary ? (
                        template.sourceSummary.url ? (
                          <a
                            href={template.sourceSummary.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {template.sourceSummary.sampleTitle || "示例"}
                          </a>
                        ) : (
                          template.sourceSummary.sampleTitle || "示例"
                        )
                      ) : (
                        STRUCTURE_TEMPLATE_ORIGIN_LABEL[template.origin]
                      )}
                    </td>
                    <td>{STRUCTURE_TEMPLATE_STATUS_LABEL[template.status]}</td>
                    {canWrite ? (
                      <td>
                        <button
                          className="text-button"
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void saveName(template)}
                        >
                          保存名称
                        </button>{" "}
                        <button
                          className="text-button"
                          type="button"
                          disabled={busy !== null}
                          onClick={() => selectVersionSource(template.id)}
                        >
                          改出新版本
                        </button>{" "}
                        {template.status === "active" ? (
                          <button
                            className="text-button"
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void setStatus(template, "archived")}
                          >
                            停用
                          </button>
                        ) : (
                          <button
                            className="text-button"
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void setStatus(template, "active")}
                          >
                            启用
                          </button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canWrite && templates.length > 0 ? (
        <section className="panel" aria-label="模板版本编辑">
          <div className="panel-heading">
            <div>
              <h2>改出新版本</h2>
              <p>
                选一条模板，改字段后生成新版本；旧版本不删，旧视频任务仍指向旧版。
                新版本先进草稿，启用后才会注入生成，同一家族只注入最高版本。
              </p>
            </div>
          </div>
          <div className="llm-fields">
            <label className="field">
              <span className="field-label">基于哪条模板</span>
              <select
                className="text-input"
                value={versionSourceId}
                onChange={(event) => selectVersionSource(event.target.value)}
              >
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {STRUCTURE_PLATFORM_LABEL[template.platform]} · {template.name} · v
                    {template.version}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">新版本名称</span>
              <input
                className="text-input"
                maxLength={60}
                value={versionName}
                onChange={(event) => setVersionName(event.target.value)}
              />
            </label>
            {(() => {
              const source = templates.find((item) => item.id === versionSourceId);
              if (!source) return null;
              if (source.kind === "video") {
                return (
                  <>
                    <label className="field">
                      <span className="field-label">时长（秒）</span>
                      <input
                        className="text-input"
                        type="number"
                        min={1}
                        max={3600}
                        value={versionDuration}
                        onChange={(event) => setVersionDuration(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">钩子类型</span>
                      <input
                        className="text-input"
                        maxLength={20}
                        value={versionHook}
                        onChange={(event) => setVersionHook(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">分镜数</span>
                      <input
                        className="text-input"
                        type="number"
                        min={1}
                        max={200}
                        value={versionShots}
                        onChange={(event) => setVersionShots(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">字幕风格</span>
                      <input
                        className="text-input"
                        maxLength={40}
                        value={versionSubtitle}
                        onChange={(event) => setVersionSubtitle(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">结尾 CTA</span>
                      <input
                        className="text-input"
                        maxLength={80}
                        value={versionCta}
                        onChange={(event) => setVersionCta(event.target.value)}
                      />
                    </label>
                  </>
                );
              }
              return (
                <label className="field">
                  <span className="field-label">结构骨架（JSON）</span>
                  <textarea
                    className="text-input"
                    rows={6}
                    value={versionSkeleton}
                    onChange={(event) => setVersionSkeleton(event.target.value)}
                  />
                </label>
              );
            })()}
          </div>
          <div className="llm-actions">
            <button
              className="primary-button"
              type="button"
              disabled={busy !== null || !versionSourceId}
              onClick={() => void createVersion()}
            >
              {busy === "version" ? "生成中…" : "保存为新版本"}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
