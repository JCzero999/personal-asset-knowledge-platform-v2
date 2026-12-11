"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import { localDateKey } from "@/lib/commerce";
import {
  MEDIA_LEAD_CHANNEL_LABEL,
  MEDIA_LEAD_CHANNELS,
  MEDIA_PLATFORM_LABEL,
  MEDIA_PUBLISH_MODE_LABEL,
  type MediaLeadChannel,
} from "@/lib/media";
import type {
  AutoReviewSettingsView,
  CollectionView,
  CommentSyncView,
  CopyView,
  FeedbackRunView,
  MediaSettingsView,
  PublishedWorkStatus,
  PublishOutcome,
} from "@/modules/media";

/**
 * 自媒体运营的客户端控件。
 *
 * 只调本项目的 JSON 接口；不直接碰浏览器、不碰平台账号。
 */

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function MediaSettingsForm({
  settings,
  autoReview,
  onChanged,
}: {
  settings: MediaSettingsView;
  autoReview: AutoReviewSettingsView;
  /** 河系抽屉在同一个面板里使用时，保存成功后立即重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [publishMode, setPublishMode] = useState(settings.publishMode);
  const [dailyLimit, setDailyLimit] = useState(String(settings.dailyLimit));
  const [commentsEnabled, setCommentsEnabled] = useState(settings.commentsEnabled);
  const [demandDailyAssembly, setDemandDailyAssembly] = useState(
    settings.demandDailyAssembly,
  );
  const [leadAutoDemand, setLeadAutoDemand] = useState(settings.leadAutoDemand);
  const [autoScheduleEnabled, setAutoScheduleEnabled] = useState(
    settings.autoScheduleEnabled,
  );
  const [autoScheduleTime, setAutoScheduleTime] = useState(settings.autoScheduleTime);
  const [metricsAutoEnabled, setMetricsAutoEnabled] = useState(
    settings.metricsAutoEnabled,
  );
  const [feedbackAutoEnabled, setFeedbackAutoEnabled] = useState(
    settings.feedbackAutoEnabled,
  );
  const [feedbackWeekday, setFeedbackWeekday] = useState(String(settings.feedbackWeekday));
  const [feedbackTime, setFeedbackTime] = useState(settings.feedbackTime);
  const [autoEnabled, setAutoEnabled] = useState(autoReview.enabled);
  const [channels, setChannels] = useState<string[]>(autoReview.channels);
  const [keywordText, setKeywordText] = useState(autoReview.keywords.join("，"));
  const [autoLimit, setAutoLimit] = useState(String(autoReview.dailyLimit));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function toggleChannel(channel: string) {
    setChannels((current) =>
      current.includes(channel)
        ? current.filter((item) => item !== channel)
        : [...current, channel],
    );
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const mediaCall = await callJson<MediaSettingsView>("/api/admin/media/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          publishMode,
          dailyLimit: Number(dailyLimit),
          commentsEnabled,
          demandDailyAssembly,
          leadAutoDemand,
          autoScheduleEnabled,
          autoScheduleTime,
          metricsAutoEnabled,
          feedbackAutoEnabled,
          feedbackWeekday: Number(feedbackWeekday),
          feedbackTime,
        }),
      });
      if (!mediaCall.ok) {
        setError(mediaCall.message);
        return;
      }

      const keywords = keywordText
        .split(/[，,\n]/)
        .map((item) => item.trim())
        .filter(Boolean);
      const autoCall = await callJson<AutoReviewSettingsView>(
        "/api/admin/demand-topics/auto-review",
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            enabled: autoEnabled,
            channels,
            keywords,
            dailyLimit: Number(autoLimit),
          }),
        },
      );
      if (!autoCall.ok) {
        setError(autoCall.message);
        return;
      }
      setMessage("已保存。自动发布只影响之后到期的期；自动排期与只读评论与自动装配下一轮生效；线索转需求对之后写入的线索生效。数据反馈按新时间每周跑一次。");
      router.refresh();
      onChanged?.();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="panel-heading">
        <div>
          <h2>运营规则</h2>
          <p>
            默认「平台准备草稿，你点发布」：点「推送到草稿」后，桥接会把图片、标题、
            正文、标签和封面填好并停在发布按钮前，由你自己点发布。打开自动发布后，
            到期的一期才交给本机桥接自动提交；桥接没起就退回等你点，不会伪造成功。自动排期默认开启：新一期生成后
            排到下一个可用发布日的 20:00，每天最多 1 期，可改时间或关闭。自动装配
            默认关闭，打开后每天最多把 1 条已通过需求生成知识包并起一期，不自动发布、
            不打分。线索自动转需求也默认关闭，只生成待审核需求，不会自动通过。
            作品数据自动采集默认开启：每天固定窗口只读自己已发布的小红书作品公开页，
            每次最多 5 个，每个作品每天一次；当天已人工登记的不覆盖。
          </p>
        </div>
      </div>
      <div className="llm-fields">
        <label className="field">
          <span className="field-label">发布模式</span>
          <select
            className="text-input"
            value={publishMode}
            onChange={(event) =>
              setPublishMode(event.target.value as MediaSettingsView["publishMode"])
            }
          >
            <option value="manual">{MEDIA_PUBLISH_MODE_LABEL.manual}</option>
            <option value="auto">{MEDIA_PUBLISH_MODE_LABEL.auto}</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">每平台每天最多</span>
          <input
            className="text-input"
            inputMode="numeric"
            value={dailyLimit}
            onChange={(event) => setDailyLimit(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">只读读取作品评论</span>
          <select
            className="text-input"
            value={commentsEnabled ? "on" : "off"}
            onChange={(event) => setCommentsEnabled(event.target.value === "on")}
          >
            <option value="off">关闭，只用手动粘贴</option>
            <option value="on">开启，每天读一次自己作品下的评论</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">需求自动通过</span>
          <select
            className="text-input"
            value={autoEnabled ? "on" : "off"}
            onChange={(event) => setAutoEnabled(event.target.value === "on")}
          >
            <option value="off">关闭，仍要人点通过</option>
            <option value="on">开启，规则命中就通过</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">已通过需求自动装配</span>
          <select
            className="text-input"
            value={demandDailyAssembly ? "on" : "off"}
            onChange={(event) => setDemandDailyAssembly(event.target.value === "on")}
          >
            <option value="off">关闭，仍要人点生成</option>
            <option value="on">开启，每天最多 1 条（7 天内同题不重复）</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">线索自动转待审核需求</span>
          <select
            className="text-input"
            value={leadAutoDemand ? "on" : "off"}
            onChange={(event) => setLeadAutoDemand(event.target.value === "on")}
          >
            <option value="off">关闭，线索只在箱里等人工转</option>
            <option value="on">开启，合格线索自动转 pending（每天最多 3 条）</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">内容自动排期</span>
          <select
            className="text-input"
            value={autoScheduleEnabled ? "on" : "off"}
            onChange={(event) => setAutoScheduleEnabled(event.target.value === "on")}
          >
            <option value="on">开启，新一期自动排到下一个发布日</option>
            <option value="off">关闭，仍要人工设发布时间</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">作品数据自动采集</span>
          <select
            className="text-input"
            value={metricsAutoEnabled ? "on" : "off"}
            onChange={(event) => setMetricsAutoEnabled(event.target.value === "on")}
          >
            <option value="on">开启，每天只读自己小红书作品的公开数据</option>
            <option value="off">关闭，只用手动登记</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">数据反馈每周自动分析</span>
          <select
            className="text-input"
            value={feedbackAutoEnabled ? "on" : "off"}
            onChange={(event) => setFeedbackAutoEnabled(event.target.value === "on")}
          >
            <option value="on">开启，每周固定窗口分析一次</option>
            <option value="off">关闭，只在页面手动分析</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">数据反馈星期</span>
          <select
            className="text-input"
            value={feedbackWeekday}
            onChange={(event) => setFeedbackWeekday(event.target.value)}
          >
            {["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map(
              (label, index) => (
                <option key={label} value={index + 1}>
                  {label}
                </option>
              ),
            )}
          </select>
        </label>
        <label className="field">
          <span className="field-label">数据反馈时间（本机时区）</span>
          <input
            className="text-input"
            type="time"
            value={feedbackTime}
            onChange={(event) => setFeedbackTime(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">自动排期时间（本机时区）</span>
          <input
            className="text-input"
            type="time"
            value={autoScheduleTime}
            onChange={(event) => setAutoScheduleTime(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">自动通过每天最多</span>
          <input
            className="text-input"
            inputMode="numeric"
            value={autoLimit}
            onChange={(event) => setAutoLimit(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">关键词（逗号分隔，留空表示不限）</span>
          <input
            className="text-input"
            value={keywordText}
            placeholder="简历，Excel，小红书"
            onChange={(event) => setKeywordText(event.target.value)}
          />
        </label>
      </div>
      <div className="llm-fields">
        <span className="field-label">自动通过的来源</span>
        {(["manual", "douyin", "x"] as const).map((channel) => (
          <label className="check-row" key={channel}>
            <input
              type="checkbox"
              checked={channels.includes(channel)}
              onChange={() => toggleChannel(channel)}
            />
            <span>{{ manual: "自己写的", douyin: "抖音", x: "X" }[channel]}</span>
          </label>
        ))}
      </div>
      <div className="llm-actions">
        <button className="primary-button" type="submit" disabled={busy}>
          {busy ? "保存中…" : "保存规则"}
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </div>
    </form>
  );
}

export function MediaEpisodeForm({
  packs,
  assets,
  platforms,
  onChanged,
}: {
  packs: { id: string; title: string }[];
  assets: { id: string; title: string }[];
  platforms: { id: string; name: string }[];
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [sourceKind, setSourceKind] = useState<"pack" | "asset" | "free">(
    packs.length > 0 ? "pack" : assets.length > 0 ? "asset" : "free",
  );
  const [sourceId, setSourceId] = useState(
    packs[0]?.id ?? assets[0]?.id ?? "",
  );
  const [title, setTitle] = useState("");
  const [topicText, setTopicText] = useState("");
  const [bodyMarkdown, setBodyMarkdown] = useState("");
  const [publishAt, setPublishAt] = useState("");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(
    platforms.map((item) => item.id),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function togglePlatform(id: string) {
    setSelectedPlatforms((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function submit() {
    if (busy) return;
    if (selectedPlatforms.length === 0) {
      setError("至少选择一个目标平台");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<{
      id: string;
      status: string;
      prepare?: { copies?: unknown[]; platforms?: string[] } | null;
    }>("/api/admin/media/episodes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceKind,
        sourceId: sourceKind === "free" ? undefined : sourceId,
        title: title.trim() || undefined,
        topicText: topicText.trim() || undefined,
        bodyMarkdown: bodyMarkdown.trim() || undefined,
        publishAt: publishAt ? new Date(publishAt).toISOString() : undefined,
        platforms: selectedPlatforms,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const count = Array.isArray(call.data.prepare?.copies)
      ? call.data.prepare.copies.length
      : 0;
    setMessage(
      call.data.status === "scheduled"
        ? `已起一期并生成 ${count} 条文案，已排期；到点按发布设置手动或自动发布。`
        : `已起一期并生成 ${count} 条文案。改好后点发布；填了计划时间就是排队。`,
    );
    setTitle("");
    setTopicText("");
    setBodyMarkdown("");
    router.refresh();
    onChanged?.();
  }

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="panel-heading">
        <div>
          <h2>起一期</h2>
          <p>从生成知识包、外库资产或手写正文开始。只引用来源，不改资产本身。</p>
        </div>
      </div>
      <div className="llm-fields">
        <label className="field">
          <span className="field-label">来源</span>
          <select
            className="text-input"
            value={sourceKind}
            onChange={(event) => {
              const next = event.target.value as "pack" | "asset" | "free";
              setSourceKind(next);
              setSourceId(
                next === "pack" ? (packs[0]?.id ?? "") : next === "asset" ? (assets[0]?.id ?? "") : "",
              );
            }}
          >
            <option value="pack">生成知识包</option>
            <option value="asset">外库资产</option>
            <option value="free">手写一条</option>
          </select>
        </label>
        {sourceKind === "pack" ? (
          <label className="field">
            <span className="field-label">选一份包</span>
            <select
              className="text-input"
              value={sourceId}
              onChange={(event) => setSourceId(event.target.value)}
            >
              {packs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {sourceKind === "asset" ? (
          <label className="field">
            <span className="field-label">选一条资产</span>
            <select
              className="text-input"
              value={sourceId}
              onChange={(event) => setSourceId(event.target.value)}
            >
              {assets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="field">
          <span className="field-label">计划发布时间（选填）</span>
          <input
            className="text-input"
            type="datetime-local"
            value={publishAt}
            onChange={(event) => setPublishAt(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">标题（留空用来源标题）</span>
          <input
            className="text-input"
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">题目（留空用来源题目）</span>
          <input
            className="text-input"
            value={topicText}
            maxLength={200}
            onChange={(event) => setTopicText(event.target.value)}
          />
        </label>
      </div>
      <div className="llm-fields">
        <span className="field-label">目标平台（起好期后一次生成这些平台的文案）</span>
        {platforms.map((platform) => (
          <label className="check-row" key={platform.id}>
            <input
              type="checkbox"
              checked={selectedPlatforms.includes(platform.id)}
              onChange={() => togglePlatform(platform.id)}
            />
            <span>{platform.name}</span>
          </label>
        ))}
      </div>
      <label className="field">
        <span className="field-label">正文（留空用来源正文）</span>
        <textarea
          className="text-input"
          rows={6}
          value={bodyMarkdown}
          onChange={(event) => setBodyMarkdown(event.target.value)}
          placeholder="支持 Markdown。发布到小红书时会自动去掉 Markdown 记号。"
        />
      </label>
      <div className="llm-actions">
        <button className="primary-button" type="submit" disabled={busy}>
          {busy ? "创建中…" : "起一期并生成文案"}
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </div>
    </form>
  );
}

export function MediaEpisodeActions({
  episodeId,
  copyCount,
  platforms,
  copiedPlatforms,
  publishMode,
  onChanged,
}: {
  episodeId: string;
  copyCount: number;
  platforms: { id: string; name: string }[];
  copiedPlatforms: string[];
  publishMode: MediaSettingsView["publishMode"];
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const known = platforms.map((item) => item.id);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(
    copiedPlatforms.length > 0
      ? copiedPlatforms.filter((id) => known.includes(id))
      : known,
  );

  function togglePlatform(id: string) {
    setSelectedPlatforms((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function run(kind: "prepare" | "publish") {
    if (busy) return;
    if (kind === "prepare" && selectedPlatforms.length === 0) {
      setMessage("至少选择一个目标平台");
      return;
    }
    setBusy(true);
    setMessage(null);
    const call = await callJson<Record<string, unknown>>(
      `/api/admin/media/episodes/${encodeURIComponent(episodeId)}/${kind}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body:
          kind === "prepare"
            ? JSON.stringify({ platforms: selectedPlatforms })
            : JSON.stringify(
                publishMode === "manual" ? { publishMode: "draft" } : {},
              ),
      },
    );
    setBusy(false);
    if (!call.ok) {
      setMessage(call.message);
      return;
    }
    if (kind === "prepare") {
      const count = Array.isArray(call.data.copies) ? call.data.copies.length : 0;
      const visual = call.data.visual as
        | {
            status?: string;
            reason?: string | null;
            pointCount?: number;
            cardCount?: number;
            review?: { status?: string; score?: number; reason?: string } | null;
          }
        | null
        | undefined;
      if (visual?.status === "needs-source") {
        setMessage(
          `文案已生成 ${count} 条，但配图没出：${visual.reason ?? "正文要点不足"}。先补正文要点再重新生成，别发只有标题的图。`,
        );
      } else if (visual?.status === "needs-review") {
        setMessage(
          `文案已生成 ${count} 条；配图没通过第三者复核（${visual.review?.score ?? "?"}/100）：${visual.reason ?? "读完得不到完整信息"}。改文案或图卡后再生成，复核通过前不会进发布流程。`,
        );
      } else if (visual?.status === "failed" || visual?.status === "manual") {
        setMessage(
          `文案已生成 ${count} 条；配图没生成：${visual.reason ?? "本机渲染不可用"}。发布前会再试一次。`,
        );
      } else {
        setMessage(
          `已按目标平台生成 ${count} 条文案，配图 ${visual?.cardCount ?? 0} 张。先看缩略图，改一改再点发布。`,
        );
      }
    } else {
      const mode = String(call.data.mode ?? "");
      setMessage(
        mode === "draft"
          ? `已推送到草稿：等你点发布 ${String(call.data.manual ?? 0)}，失败 ${String(call.data.failed ?? 0)}，跳过 ${String(call.data.skipped ?? 0)}。${String(call.data.reason ?? "")}`
          : mode === "manual"
            ? "已退回等你点发布：打开各平台后台，照着文案发，回来登记链接。"
            : `发布完成：成功 ${String(call.data.published ?? 0)}，等你点 ${String(call.data.manual ?? 0)}，失败 ${String(call.data.failed ?? 0)}。`,
      );
    }
    router.refresh();
    onChanged?.();
  }

  return (
    <div className="llm-actions">
      <div className="llm-fields">
        <span className="field-label">目标平台</span>
        {platforms.map((platform) => (
          <label className="check-row" key={platform.id}>
            <input
              type="checkbox"
              checked={selectedPlatforms.includes(platform.id)}
              onChange={() => togglePlatform(platform.id)}
            />
            <span>{platform.name}</span>
          </label>
        ))}
      </div>
      <button
        className="primary-button"
        type="button"
        disabled={busy}
        onClick={() => void run("prepare")}
      >
        {copyCount > 0 ? "重新生成文案" : "生成文案"}
      </button>
      <button
        className="text-button"
        type="button"
        disabled={busy}
        onClick={() => void run("publish")}
      >
        {publishMode === "manual" ? "推送到草稿" : "发布"}
      </button>
      {message ? <p className="form-hint">{message}</p> : null}
    </div>
  );
}

export function MediaCopyActions({
  copy,
  collections,
  onChanged,
}: {
  copy: CopyView;
  collections: CollectionView[];
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [imageText, setImageText] = useState(copy.images.join("\n"));
  const [collectionId, setCollectionId] = useState(copy.collectionId ?? "");
  const platformCollections = collections.filter((item) => item.platform === copy.platform);

  async function saveMedia() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const images = imageText
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean);
    const call = await callJson<CopyView>(
      `/api/admin/media/copies/${encodeURIComponent(copy.id)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ images, collectionId: collectionId || null }),
      },
    );
    setBusy(false);
    if (!call.ok) {
      setMessage(call.message);
      return;
    }
    setEditing(false);
    setMessage("图片与合集已保存。");
    router.refresh();
    onChanged?.();
  }

  async function markPublished() {
    if (busy) return;
    const url = window.prompt("发布后的公开链接（可以留空）", copy.externalUrl ?? "");
    if (url === null) return;
    setBusy(true);
    setMessage(null);
    const call = await callJson<CopyView>(
      `/api/admin/media/copies/${encodeURIComponent(copy.id)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ externalUrl: url.trim() || null }),
      },
    );
    setBusy(false);
    if (!call.ok) {
      setMessage(call.message);
      return;
    }
    setMessage("已登记发布。");
    router.refresh();
    onChanged?.();
  }

  async function pushDraft() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const call = await callJson<PublishOutcome>(
      `/api/admin/media/copies/${encodeURIComponent(copy.id)}/draft`,
      { method: "POST" },
    );
    setBusy(false);
    if (!call.ok) {
      setMessage(call.message);
      return;
    }
    const outcome = call.data;
    setMessage(
      outcome.mode === "manual"
        ? `没有推送：${outcome.reason ?? "本机桥接不可用"}。`
        : `已推送到草稿 ${outcome.manual} 条，失败 ${outcome.failed} 条，跳过 ${outcome.skipped} 条。${outcome.reason ?? ""}`,
    );
    router.refresh();
    onChanged?.();
  }

  async function recordToday() {
    if (busy) return;
    const views = window.prompt("今天这条的阅读/播放数", "0");
    if (views === null) return;
    const likes = window.prompt("点赞数", "0");
    if (likes === null) return;
    const comments = window.prompt("评论数", "0");
    if (comments === null) return;
    setBusy(true);
    setMessage(null);
    const call = await callJson<Record<string, unknown>>("/api/admin/media/metrics", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        copyId: copy.id,
        collectedAt: localDateKey(new Date()),
        views: Number(views),
        likes: Number(likes),
        comments: Number(comments),
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setMessage(call.message);
      return;
    }
    setMessage("今天的数据已记。");
    router.refresh();
    onChanged?.();
  }

  return (
    <div className="llm-actions">
      {copy.status !== "published" ? (
        <button className="text-button" type="button" disabled={busy} onClick={() => setEditing((v) => !v)}>
          图片 / 合集
        </button>
      ) : null}
      {copy.status !== "published" ? (
        <button className="text-button" type="button" disabled={busy} onClick={() => void pushDraft()}>
          推送到草稿
        </button>
      ) : null}
      {copy.status !== "published" ? (
        <button className="text-button" type="button" disabled={busy} onClick={() => void markPublished()}>
          登记已发布
        </button>
      ) : null}
      {copy.status === "published" ? (
        <button className="text-button" type="button" disabled={busy} onClick={() => void recordToday()}>
          记今天数据
        </button>
      ) : null}
      {editing ? (
        <div className="media-copy-media">
          <label className="form-hint" htmlFor={`images-${copy.id}`}>
            图片路径，每行一张，按发布顺序
          </label>
          <textarea
            id={`images-${copy.id}`}
            className="textarea"
            rows={4}
            value={imageText}
            onChange={(event) => setImageText(event.target.value)}
            placeholder="data/ops/media-assets/cover.png"
          />
          <select
            className="select"
            value={collectionId}
            onChange={(event) => setCollectionId(event.target.value)}
            aria-label="合集"
          >
            <option value="">不加入合集</option>
            {platformCollections.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <div className="llm-actions">
            <button className="text-button" type="button" disabled={busy} onClick={() => void saveMedia()}>
              保存
            </button>
            <button className="text-button" type="button" disabled={busy} onClick={() => setEditing(false)}>
              取消
            </button>
          </div>
        </div>
      ) : null}
      {message ? <p className="form-hint">{message}</p> : null}
    </div>
  );
}

export function MediaMetricForm({
  works,
  defaultDate,
  onChanged,
}: {
  works: PublishedWorkStatus[];
  defaultDate: string;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [copyId, setCopyId] = useState(works[0]?.copyId ?? "");
  const [collectedAt, setCollectedAt] = useState(defaultDate);
  const [views, setViews] = useState("0");
  const [likes, setLikes] = useState("0");
  const [collects, setCollects] = useState("0");
  const [comments, setComments] = useState("0");
  const [shares, setShares] = useState("0");
  const [followersDelta, setFollowersDelta] = useState("0");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (works.length === 0) {
    return (
      <p className="form-hint">
        还没有已发布的作品。等平台那条文案标成「已发布」后，再回来登记阅读与互动。
      </p>
    );
  }

  async function submit() {
    if (busy || !copyId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<Record<string, unknown>>("/api/admin/media/metrics", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        copyId,
        collectedAt,
        views: Number(views || 0),
        likes: Number(likes || 0),
        collects: Number(collects || 0),
        comments: Number(comments || 0),
        shares: Number(shares || 0),
        followersDelta: Number(followersDelta || 0),
        note: note.trim() || undefined,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已记下。同一条作品同一天再记一次会覆盖当天数值。");
    router.refresh();
    onChanged?.();
  }

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="panel-heading">
        <div>
          <h2>登记作品数据</h2>
          <p>
            手动填平台页面上看到的数字；小红书已发布作品的公开数据也会每天自动采一次，
            同一天再记会覆盖当天值（人工优先）。
          </p>
        </div>
      </div>
      <div className="llm-fields">
        <label className="field">
          <span className="field-label">作品</span>
          <select
            className="text-input"
            value={copyId}
            onChange={(event) => setCopyId(event.target.value)}
          >
            {works.map((work) => (
              <option key={work.copyId} value={work.copyId}>
                {MEDIA_PLATFORM_LABEL[work.platform]} · {work.title}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">日期</span>
          <input
            className="text-input"
            type="date"
            max={defaultDate}
            value={collectedAt}
            onChange={(event) => setCollectedAt(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">阅读 / 播放</span>
          <input
            className="text-input"
            type="number"
            min={0}
            step={1}
            value={views}
            onChange={(event) => setViews(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">点赞</span>
          <input
            className="text-input"
            type="number"
            min={0}
            step={1}
            value={likes}
            onChange={(event) => setLikes(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">收藏</span>
          <input
            className="text-input"
            type="number"
            min={0}
            step={1}
            value={collects}
            onChange={(event) => setCollects(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">评论</span>
          <input
            className="text-input"
            type="number"
            min={0}
            step={1}
            value={comments}
            onChange={(event) => setComments(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">分享</span>
          <input
            className="text-input"
            type="number"
            min={0}
            step={1}
            value={shares}
            onChange={(event) => setShares(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">涨粉</span>
          <input
            className="text-input"
            type="number"
            min={0}
            step={1}
            value={followersDelta}
            onChange={(event) => setFollowersDelta(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">备注（选填）</span>
          <input
            className="text-input"
            maxLength={200}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
      </div>
      <div className="llm-actions">
        <button className="primary-button" type="submit" disabled={busy}>
          {busy ? "登记中…" : "记下这条数据"}
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </div>
    </form>
  );
}

export function MediaLeadForm({ onChanged }: { onChanged?: () => void }) {
  const router = useRouter();
  const [channel, setChannel] = useState<MediaLeadChannel>("xiaohongshu");
  const [text, setText] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [convert, setConvert] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<{
      created: number;
      duplicates: number;
      rejected: { line: number; reason: string }[];
      converted: number;
      autoDemand?: { created: number; skipped: number; ignored: number };
    }>("/api/admin/media/leads/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channel,
        text,
        sourceUrl: sourceUrl.trim() || undefined,
        convert,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const { created, duplicates, rejected, converted } = call.data;
    const autoCreated = call.data.autoDemand?.created ?? 0;
    const rejectedText =
      rejected.length > 0
        ? `；${rejected.length} 行没通过（第 ${rejected
            .slice(0, 3)
            .map((item) => item.line)
            .join("、")} 行）`
        : "";
    setMessage(
      `导入 ${created} 条，重复跳过 ${duplicates} 条${rejectedText}。` +
        (autoCreated > 0
          ? `其中 ${autoCreated} 条已按规则自动转成待审核需求。`
          : "") +
        (convert
          ? converted > 0
            ? `另手动转成 ${converted} 条待审核需求。`
            : autoCreated > 0
              ? "其余线索留在箱里，需要时可手动转。"
              : "没有需要手动转换的线索。"
          : "下一步在线索箱里转成需求。"),
    );
    setText("");
    setSourceUrl("");
    router.refresh();
    onChanged?.();
  }

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="panel-heading">
        <div>
          <h2>粘贴导入评论</h2>
          <p>
            一行一条。账号、邮箱、@ 和链接会在入库前去掉；重复的自动跳过。
            不保存评论者的名字、账号或头像。
          </p>
        </div>
      </div>
      <div className="llm-fields">
        <label className="field">
          <span className="field-label">来自</span>
          <select
            className="text-input"
            value={channel}
            onChange={(event) => setChannel(event.target.value as MediaLeadChannel)}
          >
            {MEDIA_LEAD_CHANNELS.map((item) => (
              <option key={item} value={item}>
                {MEDIA_LEAD_CHANNEL_LABEL[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">公开链接（选填，不能带账号）</span>
          <input
            className="text-input"
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
          />
        </label>
      </div>
      <label className="field">
        <span className="field-label">评论内容（一行一条，最多 100 条）</span>
        <textarea
          className="text-input"
          rows={5}
          value={text}
          placeholder={"简历第一轮就被刷，怎么改？\n没有经验能投什么岗位？"}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={convert}
          onChange={(event) => setConvert(event.target.checked)}
        />
        <span>导入后直接转成需求主题（仍是待审核）</span>
      </label>
      <div className="llm-actions">
        <button className="primary-button" type="submit" disabled={busy || !text.trim()}>
          {busy ? "导入中…" : "导入线索"}
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </div>
    </form>
  );
}

export function MediaCommentSyncPanel({
  enabled,
  latest,
  onChanged,
}: {
  enabled: boolean;
  latest: CommentSyncView | null;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function collect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<{
      status: "ok" | "skipped" | "failed";
      worksScanned: number;
      commentsFound: number;
      leadsCreated: number;
      duplicates: number;
      reason: string | null;
      message: string | null;
    }>("/api/admin/media/comments/collect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ force: true }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const result = call.data;
    if (result.status === "ok") {
      setMessage(
        `读了 ${result.worksScanned} 条作品、${result.commentsFound} 条评论，新进线索 ${result.leadsCreated} 条，重复 ${result.duplicates} 条。`,
      );
    } else {
      setMessage(
        `${result.status === "skipped" ? "跳过" : "失败"}：${result.reason ?? result.message ?? "没有返回原因"}`,
      );
    }
    router.refresh();
    onChanged?.();
  }

  const statusLabel =
    latest?.status === "ok" ? "成功" : latest?.status === "skipped" ? "跳过" : "失败";

  return (
    <section className="panel" aria-label="只读读取作品评论">
      <div className="panel-heading">
        <div>
          <h2>读取自己作品下的评论</h2>
          <p>
            只读：不回复、不点赞、不关注、不发私信；只读你自己已发布的小红书作品，
            每次最多 5 条作品、50 条评论，作品之间至少间隔 2.5 秒。桥接或登录不可用时记「跳过」，
            不报错、不伪造成功。
          </p>
        </div>
      </div>
      {!enabled ? (
        <p className="form-hint">先在上面的「只读读取作品评论」里打开，才能读。</p>
      ) : null}
      {latest ? (
        <p className="form-hint">
          上次（{new Date(latest.startedAt).toLocaleString("zh-CN")}）{statusLabel}：
          作品 {latest.worksScanned} 条、评论 {latest.commentsFound} 条、新线索{" "}
          {latest.leadsCreated} 条、重复 {latest.duplicates} 条。
          {latest.message ? ` ${latest.message}` : ""}
        </p>
      ) : (
        <p className="form-hint">还没有读过。开启后运营循环每天读一次。</p>
      )}
      <div className="llm-actions">
        <button
          className="primary-button"
          type="button"
          disabled={busy || !enabled}
          onClick={() => void collect()}
        >
          {busy ? "读取中…" : "立即读一次"}
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </div>
    </section>
  );
}

export function MediaLeadActions({
  leadId,
  onChanged,
}: {
  leadId: string;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmIgnore, setConfirmIgnore] = useState(false);

  async function run(action: "convert" | "ignore") {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setConfirmIgnore(false);
    const call = await callJson<Record<string, unknown>>(
      `/api/admin/media/leads/${encodeURIComponent(leadId)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      },
    );
    setBusy(false);
    if (!call.ok) {
      setMessage(call.message);
      return;
    }
    if (action === "convert") {
      const approved = Number(
        (call.data.autoReview as { approved?: number } | undefined)?.approved ?? 0,
      );
      setMessage(
        approved > 0
          ? "已转成需求，并按规则自动通过。可以去生成知识包了。"
          : "已转成需求，现在在待审核队列里。",
      );
    } else {
      setMessage("已忽略。");
    }
    router.refresh();
    onChanged?.();
  }

  return (
    <div className="llm-actions">
      <button className="text-button" type="button" disabled={busy} onClick={() => void run("convert")}>
        转成需求
      </button>
      {confirmIgnore ? (
        <>
          <button
            className="text-button"
            type="button"
            disabled={busy}
            onClick={() => void run("ignore")}
          >
            确认忽略
          </button>
          <button
            className="text-button"
            type="button"
            disabled={busy}
            onClick={() => setConfirmIgnore(false)}
          >
            取消
          </button>
        </>
      ) : (
        <button
          className="text-button"
          type="button"
          disabled={busy}
          onClick={() => setConfirmIgnore(true)}
        >
          忽略
        </button>
      )}
      {message ? <p className="form-hint">{message}</p> : null}
    </div>
  );
}

/** 数据反馈：手动「立即分析」。同日幂等由服务端保证，这里只负责触发与刷新。 */
export function MediaFeedbackAnalyzeButton({
  disabled,
  onChanged,
}: {
  disabled?: boolean;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const call = await callJson<FeedbackRunView>("/api/admin/media/feedback/analyze", {
        method: "POST",
      });
      if (!call.ok) {
        setError(call.message);
        return;
      }
      setMessage(
        call.data.status === "insufficient"
          ? "分析完成：样本不足，本次不下结论，只保留统计表。"
          : call.data.llmStatus === "ok"
            ? "分析完成，建议已更新。"
            : "分析完成：统计表已更新，模型不可用，本次没有建议。",
      );
      router.refresh();
      onChanged?.();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="llm-actions">
      <button
        className="primary-button"
        type="button"
        disabled={busy || disabled}
        onClick={() => void run()}
      >
        {busy ? "分析中…" : "立即分析"}
      </button>
      {error ? <p className="form-error">{error}</p> : null}
      {message ? <p className="form-hint">{message}</p> : null}
    </div>
  );
}
