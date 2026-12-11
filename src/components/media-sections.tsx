"use client";

import Link from "next/link";

import { Icon } from "./icon";
import {
  FilterCloud,
  FilterableList,
  useListFilter,
  type FilterableRow,
  type ListFilterState,
} from "./filter-cloud";
import { LoginStatusRefresh } from "./login-status-refresh";
import { EpisodeVisualPreview } from "./episode-visual-preview";
import { MediaAssetPublishForm } from "./media-asset-publish-form";
import { MediaRecentPublishPanel } from "./media-recent-publish";
import {
  MediaCommentSyncPanel,
  MediaCopyActions,
  MediaEpisodeActions,
  MediaEpisodeForm,
  MediaFeedbackAnalyzeButton,
  MediaLeadActions,
  MediaLeadForm,
  MediaMetricForm,
  MediaSettingsForm,
} from "./media-controls";
import { StructureTemplatePanel } from "./structure-controls";
import { VideoWorkstation } from "./video-workstation";
import {
  MEDIA_CONTENT_KIND_LABEL,
  MEDIA_COPY_STATUS_LABEL,
  MEDIA_EPISODE_STATUS_LABEL,
  MEDIA_LEAD_CHANNEL_LABEL,
  MEDIA_PLATFORM_LABEL,
  type MediaCopyStatus,
  type MediaEpisodeStatus,
} from "@/lib/media";
import { VIDEO_JOB_STATUS_LABEL, VIDEO_PLATFORM_LABEL } from "@/lib/video";
import {
  STRUCTURE_KIND_LABEL,
  STRUCTURE_PLATFORM_LABEL,
  STRUCTURE_SOURCE_TYPE_LABEL,
  STRUCTURE_TEMPLATE_ORIGIN_LABEL,
  STRUCTURE_TEMPLATE_STATUS_LABEL,
} from "@/lib/structures";
import {
  buildFilterKeys,
  matchesFilterKeys,
  type FilterableTextItem,
} from "@/lib/list-filter";
import type { MediaPanelData } from "@/lib/media-panel-data";

/**
 * `/admin/media` 的 12 个功能区块（ADR-115）。
 *
 * 列表视图与河系抽屉共用这些组件：
 * - 页面由服务端把数据当 props 传进来；
 * - 抽屉从 `/api/admin/media/panel` 拿到同一份形状的数据后渲染同一个组件。
 *
 * 这里只有呈现与组合；写操作、校验、权限与数据规则仍在原有客户端控件和
 * 服务层，不在抽屉里另写一套。
 */

/** 纯展示标签：与 `feedback-service.ts` 的口径一致，避免把服务端模块打进客户端包。 */
const FEEDBACK_PLATFORM_LABEL: Record<string, string> = {
  xiaohongshu: "小红书",
  douyin: "抖音",
  wechat_mp: "公众号",
};
const FEEDBACK_VIDEO_DIMENSION_LABEL: Record<string, string> = {
  template: "结构模板",
  hookType: "钩子类型",
  duration: "时长档",
  publishHour: "发布时段",
};
const FEEDBACK_DIMENSION_LABEL: Record<string, string> = {
  template: "结构模板",
  titleLength: "标题长度",
  bodyLength: "正文长度",
  tagCount: "话题数量",
  imageCount: "配图数量",
  publishHour: "发布时段",
};
const FEEDBACK_CONFIDENCE_LABEL: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
};

/** 本机本地时间 `YYYY-MM-DD HH:mm`，只用于展示。 */
function formatLocalStamp(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

const SOURCE_LABEL = { pack: "生成知识包", asset: "外库资产", free: "手写" } as const;
const WEEKDAY_LABEL = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;
const FEEDBACK_RUN_STATUS_LABEL: Record<string, string> = {
  ok: "已完成",
  partial: "统计已出，建议失败",
  insufficient: "样本不足",
  failed: "失败",
};
const STRUCTURE_RUN_STATUS_LABEL: Record<string, string> = {
  ok: "成功",
  partial: "部分成功",
  skipped: "跳过",
  failed: "失败",
};
const METRIC_RUN_STATUS_LABEL: Record<string, string> = {
  ok: "已采",
  skipped: "跳过",
  failed: "失败",
};

function episodeStatusLabel(status: string): string {
  return MEDIA_EPISODE_STATUS_LABEL[status as MediaEpisodeStatus] ?? status;
}

function copyStatusLabel(status: string): string {
  return MEDIA_COPY_STATUS_LABEL[status as MediaCopyStatus] ?? status;
}

function targetPlatforms(overview: MediaPanelData["overview"]) {
  return overview.platforms
    .filter((platform) => platform.state === "active" && platform.contentKind === "image-text")
    .map((platform) => ({ id: platform.id, name: platform.name }));
}

type SectionFilter = Pick<
  ListFilterState<FilterableTextItem>,
  "tags" | "selected" | "toggle" | "clear"
>;

/** 分区级词云：数据来自该区当前展示的条目，多选 OR。 */
function SectionCloud({
  filter,
  label,
  total,
  shown,
}: {
  filter: SectionFilter;
  label: string;
  total: number;
  shown: number;
}) {
  return (
    <FilterCloud
      tags={filter.tags}
      selected={filter.selected}
      total={total}
      shown={shown}
      label={label}
      onToggle={filter.toggle}
      onClear={filter.clear}
    />
  );
}

function filterBySelection<T>(
  items: T[],
  selected: string[],
  toText: (item: T) => FilterableTextItem,
): T[] {
  if (selected.length === 0) return items;
  return items.filter((item) => matchesFilterKeys(buildFilterKeys(toText(item)), selected));
}

export type MediaSectionProps = {
  data: MediaPanelData;
  canWrite: boolean;
  onChanged?: () => void;
};

export function MediaOverviewSection({
  data,
}: Pick<MediaSectionProps, "data">) {
  const { overview, ops, reminder } = data;
  const interactions =
    overview.today.likes +
    overview.today.comments +
    overview.today.collects +
    overview.today.shares;

  const stats = [
    {
      label: "今日发布",
      value: `${overview.today.publishedToday} 条`,
      icon: "workflow" as const,
    },
    { label: "今日阅读", value: String(overview.today.views), icon: "book" as const },
    { label: "今日互动", value: String(interactions), icon: "sparkles" as const },
    {
      label: "待处理线索",
      value: `${overview.leadCounts.pending} 条`,
      icon: "alert" as const,
    },
  ];

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-overview"
      aria-label="今日概览"
      data-media-group="data"
    >
      <div className="admin-zone-head">
        <h2>今日概览</h2>
        <p>今天的发布、阅读、互动与待处理线索；本机桥接和运营循环是否活着也在这里。</p>
      </div>

      <section className="admin-stats" aria-label="今日运营数据">
        {stats.map((item) => (
          <div className="admin-stat" key={item.label}>
            <span className="admin-stat-icon" aria-hidden="true">
              <Icon name={item.icon} size={18} />
            </span>
            <div>
              <strong>{item.value}</strong>
              <span>{item.label}</span>
            </div>
          </div>
        ))}
      </section>

      {reminder.pendingCount > 0 ? (
        <p className="operations-health" aria-label="每日数据提醒">
          <span className="health-warn">
            今天还有 {reminder.pendingCount} 条已发布作品没登记数据
          </span>
          <span className="health-sep">·</span>
          <a className="text-button" href="#media-data">
            现在去登记
          </a>
        </p>
      ) : null}

      <p className="operations-health" aria-label="本机循环状态">
        <span className={`health-dot${ops?.bridge.up ? " is-up" : ""}`} aria-hidden="true" />
        <span>本机桥接{ops?.bridge.up ? "在线" : "离线"}</span>
        <span className="health-sep">·</span>
        <span>
          {ops?.updatedAtLocal
            ? `运营循环上一轮 ${ops.updatedAtLocal}`
            : "运营循环还没跑过"}
        </span>
        {ops ? (
          <>
            <span className="health-sep">·</span>
            <span>第 {ops.tickCount} 轮</span>
          </>
        ) : null}
        {ops?.heartbeatStale ? (
          <>
            <span className="health-sep">·</span>
            <span className="health-warn">心跳已超过 25 分钟没更新</span>
          </>
        ) : null}
        {ops && ops.lastErrorCount > 0 ? (
          <>
            <span className="health-sep">·</span>
            <span className="health-warn">本轮 {ops.lastErrorCount} 个错误</span>
          </>
        ) : null}
      </p>
    </section>
  );
}

export function MediaAssetPublishSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const { overview, publishableAssets, recentAssetPublishes } = data;
  const platforms = targetPlatforms(overview);
  const filter = useListFilter([
    ...recentAssetPublishes.map((item) => ({
      id: `recent-${item.copyId}`,
      title: item.assetTitle,
      text: item.episodeTitle,
      tags: [MEDIA_PLATFORM_LABEL[item.platform], copyStatusLabel(item.status)],
    })),
    ...publishableAssets.map((item) => ({
      id: `asset-${item.id}`,
      title: item.title,
      text: [item.description ?? "", item.category ?? ""].join(" "),
      tags: [item.library === "internal" ? "内库" : "外库", item.category ?? ""].filter(Boolean),
    })),
  ]);
  const recent = filterBySelection(recentAssetPublishes, filter.selected, (item) => ({
    id: item.copyId,
    title: item.assetTitle,
    text: item.episodeTitle,
    tags: [MEDIA_PLATFORM_LABEL[item.platform], copyStatusLabel(item.status)],
  }));
  const assets = filterBySelection(publishableAssets, filter.selected, (item) => ({
    id: item.id,
    title: item.title,
    text: [item.description ?? "", item.category ?? ""].join(" "),
    tags: [item.library === "internal" ? "内库" : "外库", item.category ?? ""].filter(Boolean),
  }));

  return (
    <section
      className="admin-zone admin-anchor media-publish-zone"
      id="media-asset-publish"
      aria-label="发布记录与选资产发布"
      data-media-group="publish"
    >
      <p className="panel media-publish-mode-banner">
        {overview.settings.publishMode === "manual"
          ? "手动发布模式：内容推到草稿后由我自己点发布。桥接只填图片、标题、正文、标签和封面，停在发布按钮前，不自动提交。"
          : "自动发布模式：到点后由本机桥接自动发布；公众号仍停在「发表」前等你点。"}
      </p>
      <SectionCloud
        filter={filter}
        label="按资产、平台与发布状态筛选"
        total={recentAssetPublishes.length + publishableAssets.length}
        shown={recent.length + assets.length}
      />
      <MediaRecentPublishPanel
        initialItems={recent}
        canWrite={canWrite}
        onChanged={onChanged}
      />

      {canWrite ? (
        <MediaAssetPublishForm
          initialAssets={assets}
          platforms={platforms}
          publishMode={overview.settings.publishMode}
          onChanged={onChanged}
        />
      ) : (
        <p className="panel media-publish-readonly">
          当前账号只能看资产与发布记录，不能直接发布。
        </p>
      )}
    </section>
  );
}

export function MediaLoginStatusSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const filter = useListFilter(
    data.loginStatuses.map((item) => ({
      id: item.platform,
      title: item.label,
      text: [item.statusText, item.detail ?? "", item.method, item.hint, item.source ?? ""].join(" "),
      tags: [item.label, item.statusText, item.kind === "service" ? "服务" : "账号"],
    })),
  );
  const statuses = filterBySelection(data.loginStatuses, filter.selected, (item) => ({
    id: item.platform,
    title: item.label,
    text: [item.statusText, item.detail ?? "", item.method, item.hint, item.source ?? ""].join(" "),
    tags: [item.label, item.statusText, item.kind === "service" ? "服务" : "账号"],
  }));

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-login-status"
      aria-label="登录状态"
      data-media-group="publish"
    >
      <div className="admin-zone-head">
        <h2>登录状态</h2>
        <p>
          抖音、小红书、视频号、公众号、闲鱼与本机 RAGFlow / LightRAG 的登录或可用状态。
          检测只读打开页面看是否跳登录，不扫码、不存 Cookie；拿不到就标「未知」并写原因。
          发布前会对目标平台再预检一次，未登录的平台直接跳过并提醒。
        </p>
      </div>
      <SectionCloud
        filter={filter}
        label="按平台与登录状态筛选"
        total={data.loginStatuses.length}
        shown={statuses.length}
      />
      <LoginStatusRefresh
        initialItems={statuses}
        canWrite={canWrite}
        onChanged={onChanged}
      />
      <p className="form-hint">
        <Link className="text-button" href="/admin/media/login-status">
          打开登录状态页
        </Link>{" "}
        查看检测历史与逐项去登录说明。
      </p>
    </section>
  );
}

export function MediaHealthSection({
  data,
}: Pick<MediaSectionProps, "data">) {
  const { ops, opsAlerts } = data;
  const stateLabel = (state: string) =>
    state === "ok" ? "正常" : state === "fail" ? "失败" : state === "warn" ? "警告" : "未知";
  const checkRows: FilterableRow[] = (ops?.checks ?? []).map((check) => ({
    id: check.id,
    titleText: check.label,
    title: check.label,
    text: [check.detail, check.nextStep ?? "", stateLabel(check.state)].join(" "),
    tags: [stateLabel(check.state), check.label],
    group: stateLabel(check.state),
    meta: [
      { label: "状态", value: stateLabel(check.state), tone: "status" },
      { label: "详情", value: check.detail, tone: "default" },
    ],
    detail: check.state === "fail" && check.nextStep ? <p>下一步：{check.nextStep}</p> : undefined,
  }));

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-health"
      aria-label="运行状态"
      data-media-group="publish"
    >
      <div className="admin-zone-head">
        <h2>运行状态</h2>
        <p>心跳、桥接、登录态与应用端口；连续失败与告警历史都收在这一区。</p>
      </div>
      <section className="panel operations-checks" aria-label="保活检查与告警">
        <div className="panel-heading">
          <div>
            <h2>保活检查</h2>
            <p>
              每轮检查心跳、桥接、登录态与应用端口；连续 2 次失败才提醒一次，恢复后自动清零。
              运营循环自己停掉时，由独立看门狗按心跳发现。
            </p>
          </div>
        </div>
        {checkRows.length > 0 ? (
          <FilterableList rows={checkRows} label="按检查项与状态筛选" />
        ) : (
          <p className="operations-health">
            还没有保活检查结果；运营循环跑完一轮后出现在这里。
          </p>
        )}
        {ops && ops.activeFaults.length > 0 ? (
          <p className="operations-health">
            <span className="health-warn">当前故障 {ops.activeFaults.length} 项</span>
            <span className="health-sep">·</span>
            <span>{ops.activeFaults.map((fault) => fault.label).join("、")}</span>
          </p>
        ) : null}
        {opsAlerts.length > 0 ? (
          <div className="ops-alert-history">
            <h3>最近告警</h3>
            <ul>
              {[...opsAlerts].reverse().map((alert, index) => (
                <li key={`${alert.at ?? "unknown"}-${alert.check}-${index}`}>
                  <span className="health-warn">
                    [{alert.kind === "down" ? "异常" : "恢复"}]
                  </span>{" "}
                  {formatLocalStamp(alert.at) ?? alert.at ?? ""} {alert.message}
                  {alert.kind === "down" && alert.nextStep ? (
                    <span className="health-warn"> 下一步：{alert.nextStep}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </section>
  );
}

export function MediaEpisodesSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const { overview, sources, pendingPublish, collections, ops } = data;
  const platforms = targetPlatforms(overview);
  const episodeRows: FilterableRow[] = overview.episodes.map((episode) => ({
    id: episode.id,
    titleText: episode.title,
    title: episode.title,
    text: [
      episode.topicText,
      ...episode.copies.map((copy) => `${MEDIA_PLATFORM_LABEL[copy.platform]} ${copy.title}`),
    ].join(" "),
    tags: [
      episodeStatusLabel(episode.status),
      SOURCE_LABEL[episode.sourceKind],
      ...episode.copies.map((copy) => MEDIA_PLATFORM_LABEL[copy.platform]),
    ],
    group: episodeStatusLabel(episode.status),
    meta: [
      { label: "来源", value: SOURCE_LABEL[episode.sourceKind], tone: "source" },
      { label: "题目", value: episode.topicText, tone: "default" },
      {
        label: "排期",
        value: episode.publishAt
          ? new Date(episode.publishAt).toLocaleString("zh-CN")
          : "未排期",
        tone: "time",
      },
      { label: "状态", value: episodeStatusLabel(episode.status), tone: "status" },
      { label: "文案", value: `${episode.copies.length} 条` },
    ],
    detail: (
      <div>
        {episode.copies.length === 0 ? (
          <p>还没有各平台文案。点「生成文案」。</p>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">平台</th>
                  <th scope="col">标题</th>
                  <th scope="col">标签</th>
                  <th scope="col">图片 / 合集</th>
                  <th scope="col">状态</th>
                  <th scope="col">链接</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {episode.copies.map((copy) => (
                  <tr key={copy.id}>
                    <td>{MEDIA_PLATFORM_LABEL[copy.platform]}</td>
                    <td>{copy.title}</td>
                    <td>{copy.tags.length > 0 ? copy.tags.join(" / ") : "—"}</td>
                    <td>
                      {copy.images.length > 0
                        ? `${copy.images.length} 张`
                        : copy.coverPath
                          ? "1 张"
                          : "—"}
                      {copy.collectionId
                        ? ` · ${
                            collections.find((item) => item.id === copy.collectionId)?.name ?? "合集"
                          }`
                        : ""}
                    </td>
                    <td>
                      {copyStatusLabel(copy.status)}
                      {copy.error ? <span className="form-error"> {copy.error}</span> : null}
                    </td>
                    <td>
                      {copy.externalUrl ? (
                        <a href={copy.externalUrl} target="_blank" rel="noreferrer">
                          打开
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {canWrite ? (
                        <MediaCopyActions
                          copy={copy}
                          collections={collections}
                          onChanged={onChanged}
                        />
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <EpisodeVisualPreview episodeId={episode.id} />
      </div>
    ),
    actions: canWrite ? (
      <MediaEpisodeActions
        episodeId={episode.id}
        copyCount={episode.copies.length}
        platforms={platforms}
        copiedPlatforms={episode.copies.map((copy) => copy.platform)}
        publishMode={overview.settings.publishMode}
        onChanged={onChanged}
      />
    ) : undefined,
  }));

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-episodes"
      aria-label="内容与发布"
      data-media-group="produce"
    >
      <div className="admin-zone-head">
        <h2>内容与发布</h2>
        <p>
          先把停在「发表」前的公众号文案处理掉，再起新一期；各平台文案、排期与发布按钮都跟着这一期走。
        </p>
      </div>

      <section className="panel admin-table-panel" aria-label="公众号待发表">
        <div className="panel-heading">
          <div>
            <h2>待发表 {pendingPublish.length} 篇</h2>
            <p>
              公众号没有发布接口，文案停在「发表」前由你点。运营循环每份文案每个本地日最多弹一次本机提醒；
              发表后在对应文案行点「登记已发布」并填链接，这里就会消失。
            </p>
          </div>
        </div>
        {pendingPublish.length === 0 ? (
          <p className="form-hint">当前没有待发表的公众号文案。</p>
        ) : (
          <ul className="form-hint">
            {pendingPublish.map((item) => (
              <li key={item.copyId}>
                {item.title} · 期「{item.episodeTitle}」· {copyStatusLabel(item.status)}
              </li>
            ))}
          </ul>
        )}
        {ops?.pendingPublish && ops.pendingPublish.notifiedToday > 0 ? (
          <p className="form-hint">
            今天已弹窗提醒 {ops.pendingPublish.notifiedToday} 篇
            {ops.pendingPublish.lastNotifiedAt
              ? `，最近 ${formatLocalStamp(ops.pendingPublish.lastNotifiedAt) ?? ops.pendingPublish.lastNotifiedAt}`
              : ""}
            。
          </p>
        ) : null}
      </section>

      {canWrite ? (
        <MediaEpisodeForm
          packs={sources.packs}
          assets={sources.assets}
          platforms={platforms}
          onChanged={onChanged}
        />
      ) : (
        <p>当前账号只能看运营数据，不能起一期。</p>
      )}

      <section className="panel admin-table-panel" aria-label="期列表">
        <div className="panel-heading">
          <div>
            <h2>内容期</h2>
            <p>
              共 {overview.episodes.length} 期。起一期时选目标平台并一次生成文案；
              填了计划时间就是排队，到点按发布设置手动或自动发。
            </p>
          </div>
        </div>
        {overview.episodes.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有内容期</strong>
              <p>在上面的「起一期」里选一份生成知识包或外库资产，起第一期。</p>
            </div>
          </div>
        ) : (
          <FilterableList
            rows={episodeRows}
            label="按期状态、来源与平台筛选"
            empty={
              <div className="empty-state">
                <div className="empty-copy">
                  <strong>还没有内容期</strong>
                  <p>在上面的「起一期」里选一份生成知识包或外库资产，起第一期。</p>
                </div>
              </div>
            }
          />
        )}
      </section>
    </section>
  );
}

export function MediaVideoSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const filter = useListFilter([
    ...data.videoJobs.map((job) => ({
      id: `job-${job.id}`,
      title: job.title,
      text: [
        VIDEO_PLATFORM_LABEL[job.platform],
        VIDEO_JOB_STATUS_LABEL[job.status],
        ...job.structureTemplates.map((template) => template.name),
      ].join(" "),
      tags: [
        VIDEO_PLATFORM_LABEL[job.platform],
        VIDEO_JOB_STATUS_LABEL[job.status],
        ...job.structureTemplates.map((template) => template.name),
      ],
    })),
    ...data.recordingMaterials.map((item) => ({
      id: `recording-${item.id}`,
      title: item.title,
      text: [
        STRUCTURE_PLATFORM_LABEL[item.platform],
        STRUCTURE_KIND_LABEL[item.kind],
        STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
      ].join(" "),
      tags: [
        STRUCTURE_PLATFORM_LABEL[item.platform],
        STRUCTURE_KIND_LABEL[item.kind],
        STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
      ],
    })),
  ]);
  const jobs = filterBySelection(data.videoJobs, filter.selected, (job) => ({
    id: job.id,
    title: job.title,
    text: [
      VIDEO_PLATFORM_LABEL[job.platform],
      VIDEO_JOB_STATUS_LABEL[job.status],
      ...job.structureTemplates.map((template) => template.name),
    ].join(" "),
    tags: [
      VIDEO_PLATFORM_LABEL[job.platform],
      VIDEO_JOB_STATUS_LABEL[job.status],
      ...job.structureTemplates.map((template) => template.name),
    ],
  }));
  const recordings = filterBySelection(data.recordingMaterials, filter.selected, (item) => ({
    id: item.id,
    title: item.title,
    text: [
      STRUCTURE_PLATFORM_LABEL[item.platform],
      STRUCTURE_KIND_LABEL[item.kind],
      STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
    ].join(" "),
    tags: [
      STRUCTURE_PLATFORM_LABEL[item.platform],
      STRUCTURE_KIND_LABEL[item.kind],
      STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
    ],
  }));

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-video"
      aria-label="视频工位"
      data-media-group="produce"
    >
      <div className="admin-zone-head">
        <h2>视频工位</h2>
        <p>
          从生成知识包或已通过需求出短视频脚本、逐行字幕与分镜；自动质检后人工审，
          可导出素材包、登记剪映成片并传到抖音 / 视频号草稿箱。人工发布后在这里登记，
          页面会显示最新播放 / 点赞 / 评论 / 分享 / 收藏；草稿箱只填不发布。
        </p>
      </div>
      <SectionCloud
        filter={filter}
        label="按平台、状态与模板筛选"
        total={data.videoJobs.length + data.recordingMaterials.length}
        shown={jobs.length + recordings.length}
      />
      <VideoWorkstation
        jobs={jobs}
        sources={data.videoSources}
        recordings={recordings}
        canWrite={canWrite}
        onChanged={onChanged}
      />
    </section>
  );
}

export function MediaStructuresSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const filter = useListFilter([
    ...data.structureSamples.map((item) => ({
      id: `sample-${item.id}`,
      title: item.title,
      text: [
        STRUCTURE_PLATFORM_LABEL[item.platform],
        STRUCTURE_KIND_LABEL[item.kind],
        STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
      ].join(" "),
      tags: [
        STRUCTURE_PLATFORM_LABEL[item.platform],
        STRUCTURE_KIND_LABEL[item.kind],
        STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
      ],
    })),
    ...data.structureTemplates.map((item) => ({
      id: `template-${item.id}`,
      title: item.name,
      text: [
        STRUCTURE_PLATFORM_LABEL[item.platform],
        STRUCTURE_KIND_LABEL[item.kind],
        STRUCTURE_TEMPLATE_STATUS_LABEL[item.status],
        STRUCTURE_TEMPLATE_ORIGIN_LABEL[item.origin],
      ].join(" "),
      tags: [
        STRUCTURE_PLATFORM_LABEL[item.platform],
        STRUCTURE_KIND_LABEL[item.kind],
        STRUCTURE_TEMPLATE_STATUS_LABEL[item.status],
      ],
    })),
    ...data.structureRuns.map((item) => ({
      id: `run-${item.id}`,
      title: `采集 ${STRUCTURE_RUN_STATUS_LABEL[item.status] ?? item.status}`,
      text: [item.reason ?? "", STRUCTURE_RUN_STATUS_LABEL[item.status] ?? item.status].join(" "),
      tags: [STRUCTURE_RUN_STATUS_LABEL[item.status] ?? item.status],
    })),
  ]);
  const samples = filterBySelection(data.structureSamples, filter.selected, (item) => ({
    id: item.id,
    title: item.title,
    text: [
      STRUCTURE_PLATFORM_LABEL[item.platform],
      STRUCTURE_KIND_LABEL[item.kind],
      STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
    ].join(" "),
    tags: [
      STRUCTURE_PLATFORM_LABEL[item.platform],
      STRUCTURE_KIND_LABEL[item.kind],
      STRUCTURE_SOURCE_TYPE_LABEL[item.sourceType],
    ],
  }));
  const templates = filterBySelection(data.structureTemplates, filter.selected, (item) => ({
    id: item.id,
    title: item.name,
    text: [
      STRUCTURE_PLATFORM_LABEL[item.platform],
      STRUCTURE_KIND_LABEL[item.kind],
      STRUCTURE_TEMPLATE_STATUS_LABEL[item.status],
      STRUCTURE_TEMPLATE_ORIGIN_LABEL[item.origin],
    ].join(" "),
    tags: [
      STRUCTURE_PLATFORM_LABEL[item.platform],
      STRUCTURE_KIND_LABEL[item.kind],
      STRUCTURE_TEMPLATE_STATUS_LABEL[item.status],
    ],
  }));
  const runs = filterBySelection(data.structureRuns, filter.selected, (item) => ({
    id: item.id,
    title: `采集 ${STRUCTURE_RUN_STATUS_LABEL[item.status] ?? item.status}`,
    text: item.reason ?? "",
    tags: [STRUCTURE_RUN_STATUS_LABEL[item.status] ?? item.status],
  }));

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-structures"
      aria-label="结构模板"
      data-media-group="produce"
    >
      <div className="admin-zone-head">
        <h2>结构模板</h2>
        <p>
          从公开样本里拆结构，由模型归纳成各平台模板；启用后作为「组织要求」注入文案生成。
          只学组织方式，不搬正文、不下图、不存作者，也不读微信后台。
        </p>
      </div>
      <SectionCloud
        filter={filter}
        label="按平台、类型与状态筛选"
        total={data.structureSamples.length + data.structureTemplates.length + data.structureRuns.length}
        shown={samples.length + templates.length + runs.length}
      />
      <StructureTemplatePanel
        settings={data.structureSettings}
        samples={samples}
        templates={templates}
        runs={runs}
        templateStats={data.videoTemplateUsage.byTemplate}
        templateBaseline={data.videoTemplateUsage.baseline}
        sampleBatchCounts={data.sampleBatchCounts}
        canWrite={canWrite}
        onChanged={onChanged}
      />
    </section>
  );
}

export function MediaDataSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const { overview, reminder, metricsWindow, metricCollectRuns } = data;
  const metricRows: FilterableRow[] = metricsWindow.map((row) => ({
    id: row.id,
    titleText: row.copyTitle,
    title: row.copyTitle,
    text: [row.episodeTitle, row.note ?? "", MEDIA_PLATFORM_LABEL[row.platform]].join(" "),
    tags: [MEDIA_PLATFORM_LABEL[row.platform], row.source === "auto" ? "自动采集" : "人工登记"],
    group: row.collectedAt,
    meta: [
      { label: "日期", value: row.collectedAt, tone: "time" },
      { label: "平台", value: MEDIA_PLATFORM_LABEL[row.platform], tone: "source" },
      { label: "阅读", value: row.views },
      { label: "点赞", value: row.likes },
      { label: "收藏", value: row.collects },
      { label: "评论", value: row.comments },
      { label: "分享", value: row.shares },
      { label: "涨粉", value: row.followersDelta, tone: "status" },
      { label: "来源", value: row.source === "auto" ? "自动" : "人工", tone: "tag" },
    ],
    detail: row.note ? <p>{row.note}</p> : undefined,
  }));
  const runRows: FilterableRow[] = metricCollectRuns.map((run) => ({
    id: run.id,
    titleText: `${MEDIA_PLATFORM_LABEL[run.platform]} · ${run.title}`,
    title: `${MEDIA_PLATFORM_LABEL[run.platform]} · ${run.title}`,
    text: [run.reason ?? "", METRIC_RUN_STATUS_LABEL[run.status] ?? run.status].join(" "),
    tags: [MEDIA_PLATFORM_LABEL[run.platform], METRIC_RUN_STATUS_LABEL[run.status] ?? run.status],
    meta: [
      { label: "时间", value: formatLocalStamp(run.startedAt) ?? run.startedAt, tone: "time" },
      { label: "平台", value: MEDIA_PLATFORM_LABEL[run.platform], tone: "source" },
      {
        label: "结果",
        value:
          run.status === "ok"
            ? `已采：赞 ${run.likes ?? "—"} / 藏 ${run.collects ?? "—"} / 评 ${run.comments ?? "—"}`
            : run.status === "skipped"
              ? "跳过"
              : "失败",
        tone: "status",
      },
    ],
    detail: run.reason ? <p>{run.reason}</p> : undefined,
  }));
  const metricTotals = metricsWindow.reduce(
    (total, row) => ({
      views: total.views + row.views,
      likes: total.likes + row.likes,
      comments: total.comments + row.comments,
      collects: total.collects + row.collects,
      shares: total.shares + row.shares,
      followersDelta: total.followersDelta + row.followersDelta,
    }),
    { views: 0, likes: 0, comments: 0, collects: 0, shares: 0, followersDelta: 0 },
  );

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-data"
      aria-label="作品数据"
      data-media-group="data"
    >
      <div className="admin-zone-head">
        <h2>作品数据</h2>
        <p>发布后的阅读、点赞、收藏与评论；手动登记、近 7 天汇总和自动采集记录都在这一区。</p>
      </div>
      {canWrite ? (
        <MediaMetricForm
          works={reminder.works}
          defaultDate={overview.today.date}
          onChanged={onChanged}
        />
      ) : null}
      <section className="panel admin-table-panel" aria-label="近 7 天作品数据">
        <div className="panel-heading">
          <div>
            <h2>作品数据 · 近 7 天</h2>
            <p>
              共 {metricsWindow.length} 条记录。阅读 {metricTotals.views}、点赞{" "}
              {metricTotals.likes}、收藏 {metricTotals.collects}、评论 {metricTotals.comments}、
              分享 {metricTotals.shares}、涨粉 {metricTotals.followersDelta}。
              {reminder.pendingCount > 0
                ? ` 今天还有 ${reminder.pendingCount} 条已发布作品没登记。`
                : reminder.publishedCount > 0
                  ? " 今天的已发布作品都登记过了。"
                  : " 发布第一条作品后，这里开始累计。"}
            </p>
          </div>
        </div>
        {metricsWindow.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>近 7 天还没有数据</strong>
              <p>
                发布后可以自动采集小红书公开页数据和抖音创作中心列表，也可以手动登记其他平台或补录。
                自动采集默认开启，每天固定窗口跑一轮。
              </p>
            </div>
          </div>
        ) : (
          <FilterableList
            rows={metricRows}
            label="按作品、平台与日期筛选"
            empty="近 7 天还没有数据。"
            filteredEmpty="没有符合条件的作品数据。"
          />
        )}
      </section>
      <section className="panel admin-table-panel" aria-label="作品数据自动采集记录">
        <div className="panel-heading">
          <div>
            <h2>作品数据自动采集</h2>
            <p>
              每天固定窗口只读自己已发布的小红书作品公开页和抖音创作中心内容管理列表，
              两个平台每次各最多 5 个作品，每个作品每天最多读一次；当天已人工登记的不覆盖。
              失败和跳过也会留记录，不写假数据。
            </p>
          </div>
        </div>
        {metricCollectRuns.length === 0 ? (
          <p className="form-hint">
            还没有自动采集记录。开关在「运营规则」里，默认开启；桥接不可用、没有已发布
            小红书 / 抖音作品或创作中心登录失效时不会产生数据。
          </p>
        ) : (
          <FilterableList
            rows={runRows}
            label="按平台、结果与原因筛选"
            empty="还没有自动采集记录。"
            filteredEmpty="没有符合条件的采集记录。"
          />
        )}
      </section>
    </section>
  );
}

export function MediaFeedbackSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const { overview, feedbackRun, feedbackInsights } = data;
  const insightRows: FilterableRow[] = feedbackInsights.map((insight) => {
    const platformLabel =
      insight.kind === "video"
        ? VIDEO_PLATFORM_LABEL[insight.platform as keyof typeof VIDEO_PLATFORM_LABEL] ??
          insight.platform
        : FEEDBACK_PLATFORM_LABEL[insight.platform as keyof typeof FEEDBACK_PLATFORM_LABEL] ??
          insight.platform;
    const kindLabel = insight.kind === "video" ? "视频" : "图文";
    return {
      id: insight.id,
      titleText: `${kindLabel} · ${platformLabel}`,
      title: `${kindLabel} · ${platformLabel}`,
      text: [insight.text, insight.basis.join(" ")].join(" "),
      tags: [kindLabel, platformLabel, FEEDBACK_CONFIDENCE_LABEL[insight.confidence]],
      group: `${kindLabel}建议`,
      meta: [
        { label: "类型", value: kindLabel, tone: "tag" },
        { label: "平台", value: platformLabel, tone: "source" },
        { label: "置信度", value: FEEDBACK_CONFIDENCE_LABEL[insight.confidence], tone: "status" },
        { label: "依据", value: `${insight.sampleCount} 条` },
      ],
      detail: (
        <>
          <p>{insight.text}</p>
          {insight.basis.length > 0 ? <p>依据：{insight.basis.join("、")}</p> : null}
        </>
      ),
    };
  });

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-feedback"
      aria-label="数据反馈"
      data-media-group="data"
    >
      <div className="admin-zone-head">
        <h2>数据反馈</h2>
        <p>
          把近 90 天的作品数据和文案放在一起看：图文按平台分别统计结构模板、标题长度、
          正文长度、话题数、配图数与发布时段；视频单独统计结构模板、钩子类型、时长档与
          发布时段。两套口径并列，不混算。每个桶至少 3 条作品、平台观测期至少 7 天才给
          结论；不够就写「样本不足，不下结论」。建议只给人看，不自动改模板、不改评分、
          不改发布流程。
        </p>
      </div>

      <p className="operations-health" aria-label="数据反馈调度">
        <span>
          自动分析：{overview.settings.feedbackAutoEnabled ? "开启" : "关闭"}
          {overview.settings.feedbackAutoEnabled
            ? `，每周${
                WEEKDAY_LABEL[overview.settings.feedbackWeekday - 1] ??
                `第 ${overview.settings.feedbackWeekday} 天`
              } ${overview.settings.feedbackTime} 跑一次`
            : "，只能在页面手动分析"}
        </span>
        <span className="health-sep">·</span>
        <span>同一天只保留一份结果；可在「运营规则」里改时间或关闭。</span>
      </p>

      {canWrite ? <MediaFeedbackAnalyzeButton onChanged={onChanged} /> : null}

      {!feedbackRun ? (
        <div className="empty-state">
          <div className="empty-copy">
            <strong>还没有数据反馈分析</strong>
            <p>
              先发布作品并记录数据；达到样本门槛后，点「立即分析」或等每周自动分析。
              样本不足时只会给出统计表和提示，不会编造结论。
            </p>
          </div>
        </div>
      ) : (
        <>
          <section className="panel" aria-label="上次数据反馈分析">
            <div className="panel-heading">
              <div>
                <h2>上次分析</h2>
                <p>
                  {formatLocalStamp(feedbackRun.finishedAt) ?? feedbackRun.finishedAt} ·{" "}
                  {FEEDBACK_RUN_STATUS_LABEL[feedbackRun.status] ?? feedbackRun.status} ·
                  窗口 {feedbackRun.windowDays} 天（{feedbackRun.summary.startDate} 至{" "}
                  {feedbackRun.summary.endDate}）· 图文样本 {feedbackRun.sampleCount} 条 ·
                  视频样本 {feedbackRun.videoSampleCount} 条 · 达到门槛的图文平台{" "}
                  {feedbackRun.sufficientPlatforms} 个、视频平台{" "}
                  {feedbackRun.videoSufficientPlatforms} 个
                </p>
              </div>
              <span className="meta-chip">
                {feedbackRun.trigger === "weekly" ? "每周自动" : "手动"}
              </span>
            </div>
            {feedbackRun.reason ? <p className="form-hint">{feedbackRun.reason}</p> : null}
            {feedbackRun.llmStatus !== "ok" ? (
              <p className="form-hint">
                {feedbackRun.llmStatus === "skipped"
                  ? "本次没有调用模型，只出统计表。"
                  : "模型调用失败，本次只出统计表。"}
              </p>
            ) : null}
          </section>

          {feedbackInsights.length > 0 ? (
            <section className="panel" aria-label="数据反馈建议">
              <div className="panel-heading">
                <div>
                  <h2>建议（{feedbackInsights.length} 条）</h2>
                  <p>
                    来自模型对达到门槛的分桶对比。图文与视频分开标注；置信度与依据样本数
                    一并标出。这些只是建议，不会自动修改任何模板或设置。
                  </p>
                </div>
              </div>
              <FilterableList
                rows={insightRows}
                label="按类型、平台与置信度筛选建议"
                empty="暂无建议。"
                filteredEmpty="没有符合条件的建议。"
              />
            </section>
          ) : (
            <p className="form-hint">
              {feedbackRun.summary.platforms.every((platform) => !platform.sufficient) &&
              feedbackRun.summary.videos.every((platform) => !platform.sufficient)
                ? "本期没有平台达到样本门槛，按约定不下结论，也没有建议。"
                : "本期没有可展示的建议；统计表仍保留在下面。"}
            </p>
          )}

          <h3>图文</h3>
          {feedbackRun.summary.platforms.map((platform) => (
            <section
              className="panel admin-table-panel"
              key={platform.platform}
              aria-label={`${platform.label}数据反馈统计`}
            >
              <div className="panel-heading">
                <div>
                  <h2>{platform.label}</h2>
                  <p>
                    带数据的已发布作品 {platform.works} 条 · 观测期{" "}
                    {platform.observationDays} 天 ·{" "}
                    {platform.sufficient ? (
                      <span>样本达到门槛，可以看分桶对比。</span>
                    ) : (
                      <span className="health-warn">样本不足，不下结论。</span>
                    )}
                    {platform.reason ? ` ${platform.reason}` : ""}
                  </p>
                </div>
              </div>
              {platform.buckets.length === 0 ? (
                <p className="form-hint">这个平台在窗口内还没有带数据的已发布作品。</p>
              ) : (
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th scope="col">维度</th>
                        <th scope="col">分桶</th>
                        <th scope="col">作品</th>
                        <th scope="col">均赞</th>
                        <th scope="col">均藏</th>
                        <th scope="col">均评</th>
                        <th scope="col">均享</th>
                        <th scope="col">均浏览</th>
                      </tr>
                    </thead>
                    <tbody>
                      {platform.buckets.map((bucket) => (
                        <tr key={`${bucket.dimension}-${bucket.key}`}>
                          <td>{FEEDBACK_DIMENSION_LABEL[bucket.dimension]}</td>
                          <td>
                            {bucket.label}
                            {bucket.sufficient ? null : (
                              <span className="health-warn"> 样本不足</span>
                            )}
                          </td>
                          <td>{bucket.works}</td>
                          <td>{bucket.likesAvg}</td>
                          <td>{bucket.collectsAvg}</td>
                          <td>{bucket.commentsAvg}</td>
                          <td>{bucket.sharesAvg}</td>
                          <td>{bucket.viewsAvg === null ? "—" : bucket.viewsAvg}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}

          <h3>视频</h3>
          {feedbackRun.summary.videos.length === 0 ? (
            <p className="form-hint">
              这次分析还没有视频样本；视频工位登记发布并采到数据后会出现在这里。
            </p>
          ) : null}
          {feedbackRun.summary.videos.map((platform) => (
            <section
              className="panel admin-table-panel"
              key={`video-${platform.platform}`}
              aria-label={`${platform.label}视频数据反馈统计`}
            >
              <div className="panel-heading">
                <div>
                  <h2>视频 · {platform.label}</h2>
                  <p>
                    带数据的已发布视频 {platform.works} 条 · 观测期{" "}
                    {platform.observationDays} 天 ·{" "}
                    {platform.sufficient ? (
                      <span>样本达到门槛，可以看分桶对比。</span>
                    ) : (
                      <span className="health-warn">样本不足，不下结论。</span>
                    )}
                    {platform.reason ? ` ${platform.reason}` : ""}
                  </p>
                </div>
              </div>
              {platform.buckets.length === 0 ? (
                <p className="form-hint">这个视频平台在窗口内还没有带数据的已发布作品。</p>
              ) : (
                <div className="admin-table-scroll">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th scope="col">维度</th>
                        <th scope="col">分桶</th>
                        <th scope="col">作品</th>
                        <th scope="col">均播放</th>
                        <th scope="col">均赞</th>
                        <th scope="col">均评</th>
                        <th scope="col">均享</th>
                        <th scope="col">均藏</th>
                        <th scope="col">均完播</th>
                      </tr>
                    </thead>
                    <tbody>
                      {platform.buckets.map((bucket) => (
                        <tr key={`${bucket.dimension}-${bucket.key}`}>
                          <td>{FEEDBACK_VIDEO_DIMENSION_LABEL[bucket.dimension]}</td>
                          <td>
                            {bucket.label}
                            {bucket.sufficient ? null : (
                              <span className="health-warn"> 样本不足</span>
                            )}
                          </td>
                          <td>{bucket.works}</td>
                          <td>{bucket.viewsAvg === null ? "—" : bucket.viewsAvg}</td>
                          <td>{bucket.likesAvg === null ? "—" : bucket.likesAvg}</td>
                          <td>{bucket.commentsAvg === null ? "—" : bucket.commentsAvg}</td>
                          <td>{bucket.sharesAvg === null ? "—" : bucket.sharesAvg}</td>
                          <td>{bucket.collectsAvg === null ? "—" : bucket.collectsAvg}</td>
                          <td>
                            {bucket.completionRateAvg === null
                              ? "—"
                              : `${Math.round(bucket.completionRateAvg * 1000) / 10}%`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
        </>
      )}
    </section>
  );
}

export function MediaLeadsSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const { overview } = data;
  const leadRows: FilterableRow[] = overview.leads.map((lead) => ({
    id: lead.id,
    titleText: lead.questionText,
    title: lead.questionText,
    text: `${MEDIA_LEAD_CHANNEL_LABEL[lead.channel]} 待处理`,
    tags: [MEDIA_LEAD_CHANNEL_LABEL[lead.channel], "待处理"],
    meta: [
      { label: "来自", value: MEDIA_LEAD_CHANNEL_LABEL[lead.channel], tone: "source" },
      { label: "记录时间", value: new Date(lead.collectedAt).toLocaleString("zh-CN"), tone: "time" },
      { label: "状态", value: "待处理", tone: "status" },
    ],
    actions: canWrite ? <MediaLeadActions leadId={lead.id} onChanged={onChanged} /> : undefined,
  }));

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-leads"
      aria-label="线索与需求"
      data-media-group="produce"
    >
      <div className="admin-zone-head">
        <h2>线索与需求</h2>
        <p>评论里的问题只记题目文字；转入需求主题后走审核，不在这一区记人。</p>
      </div>
      {canWrite ? <MediaLeadForm onChanged={onChanged} /> : null}
      <section className="panel admin-table-panel" aria-label="线索箱">
        <div className="panel-heading">
          <div>
            <h2>线索箱</h2>
            <p>
              待处理 {overview.leadCounts.pending} 条。转成需求后走审核；规则开着且命中，
              会自动通过并留痕。
            </p>
          </div>
          <Link className="text-button" href="/admin/demand-topics">
            打开需求主题
          </Link>
        </div>
        {overview.leads.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>没有待处理线索</strong>
              <p>发布后有人问问题，就把问题本身记进来；不要记人。</p>
            </div>
          </div>
        ) : (
          <FilterableList
            rows={leadRows}
            label="按来源与问题筛选线索"
            empty="没有待处理线索。"
            filteredEmpty="没有符合条件的线索。"
          />
        )}
      </section>
    </section>
  );
}

export function MediaRulesSection({
  data,
  canWrite,
  onChanged,
}: Pick<MediaSectionProps, "data" | "canWrite" | "onChanged">) {
  const { overview, commentSync } = data;
  const assemblyRows: FilterableRow[] = overview.assemblyRuns.map((run) => ({
    id: run.id,
    titleText: run.topicText,
    title: run.topicText,
    text: [run.status === "done" ? "完成" : "失败", run.reason ?? ""].join(" "),
    tags: [run.status === "done" ? "完成" : "失败", "自动装配"],
    meta: [
      { label: "时间", value: formatLocalStamp(run.runAt) ?? run.runAt, tone: "time" },
      { label: "结果", value: run.status === "done" ? "完成" : "失败", tone: "status" },
      { label: "方式", value: "自动装配", tone: "tag" },
    ],
    detail: run.reason ? <p>{run.reason}</p> : undefined,
  }));

  return (
    <section
      className="admin-zone admin-anchor"
      id="media-rules"
      aria-label="运营规则"
      data-media-group="publish"
    >
      <div className="admin-zone-head">
        <h2>运营规则</h2>
        <p>发布方式、自动排期、评论读取与自动装配的开关都在这一区；改完对之后写入与到期的内容生效。</p>
      </div>
      {canWrite ? (
        <>
          <MediaSettingsForm
            settings={overview.settings}
            autoReview={overview.autoReview}
            onChanged={onChanged}
          />
          <MediaCommentSyncPanel
            enabled={overview.settings.commentsEnabled}
            latest={commentSync}
            onChanged={onChanged}
          />
        </>
      ) : (
        <p>当前账号只能看运营数据，不能改运营规则。</p>
      )}
      <section className="panel admin-table-panel" aria-label="需求自动装配记录">
        <div className="panel-heading">
          <div>
            <h2>需求自动装配</h2>
            <p>
              开关在上面的「运营规则」里，默认关闭。打开后每天最多 1 次：只取已通过需求，
              7 天内同一题目不重复；失败也会记录原因，当天不重试。生成物带「生成内容」标记，
              不自动发布、不打分、不进内库。
            </p>
          </div>
        </div>
        {overview.assemblyRuns.length === 0 ? (
          <p className="form-hint">还没有自动装配记录。关闭开关时不会产生记录。</p>
        ) : (
          <FilterableList
            rows={assemblyRows}
            label="按结果与题目筛选装配记录"
            empty="还没有自动装配记录。"
            filteredEmpty="没有符合条件的装配记录。"
          />
        )}
      </section>
    </section>
  );
}

export function MediaPlatformsSection({
  data,
}: Pick<MediaSectionProps, "data">) {
  const { overview } = data;
  const platformRows: FilterableRow[] = overview.platforms.map((platform) => {
    const stateLabel = platform.state === "active" ? "在用" : "计划中";
    const driverLabel =
      platform.driver === "bridge"
        ? "本机桥接"
        : platform.driver === "api"
          ? "官方接口"
          : "手动";
    return {
      id: platform.id,
      titleText: platform.name,
      title: platform.name,
      text: [MEDIA_CONTENT_KIND_LABEL[platform.contentKind], platform.note].join(" "),
      tags: [stateLabel, MEDIA_CONTENT_KIND_LABEL[platform.contentKind], driverLabel],
      meta: [
        { label: "状态", value: stateLabel, tone: "status" },
        { label: "内容", value: MEDIA_CONTENT_KIND_LABEL[platform.contentKind], tone: "tag" },
        { label: "发布方式", value: driverLabel, tone: "source" },
        { label: "标题上限", value: platform.titleMax },
        { label: "封面", value: platform.coverRatio },
      ],
      detail: platform.note ? <p>{platform.note}</p> : undefined,
    };
  });

  return (
    <section
      className="panel admin-table-panel admin-anchor"
      id="media-platforms"
      aria-label="平台登记"
      data-media-group="publish"
    >
      <div className="panel-heading">
        <div>
          <h2>平台</h2>
          <p>
            在用 {overview.activeCount} 个，计划中 {overview.plannedCount} 个。
            加平台先改 <code>logic/platforms.ts</code>，再决定要不要写桥接适配器。
          </p>
        </div>
      </div>
      <FilterableList
        rows={platformRows}
        label="按状态、内容与发布方式筛选平台"
        empty="还没有登记平台。"
        filteredEmpty="没有符合条件的平台。"
      />
    </section>
  );
}
