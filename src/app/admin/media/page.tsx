import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import type { AdminTocItem } from "@/components/admin-toc";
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
} from "@/components/media-controls";
import { MediaAssetPublishForm } from "@/components/media-asset-publish-form";
import { MediaTabs } from "@/components/media-tabs";
import { OperationsViewSwitch } from "@/components/operations-view-switch";
import { LoginStatusRefresh } from "@/components/login-status-refresh";
import { StructureTemplatePanel } from "@/components/structure-controls";
import { VideoWorkstation } from "@/components/video-workstation";
import { Icon } from "@/components/icon";
import { MEDIA_GROUPS } from "@/lib/media-groups";
import {
  MEDIA_CONTENT_KIND_LABEL,
  MEDIA_COPY_STATUS_LABEL,
  MEDIA_EPISODE_STATUS_LABEL,
  MEDIA_LEAD_CHANNEL_LABEL,
  MEDIA_PLATFORM_LABEL,
  type MediaCopyStatus,
  type MediaEpisodeStatus,
} from "@/lib/media";
import { VIDEO_PLATFORM_LABEL } from "@/lib/video";
import {
  defaultAlertHistoryFile,
  defaultOpsStatusFile,
  FEEDBACK_CONFIDENCE_LABEL,
  FEEDBACK_DIMENSION_LABEL,
  FEEDBACK_PLATFORM_LABEL,
  FEEDBACK_VIDEO_DIMENSION_LABEL,
  formatLocalStamp,
  latestCommentSync,
  latestFeedbackRun,
  latestLoginStatuses,
  listCollections,
  listEpisodeSources,
  listFeedbackInsights,
  listMetricCollectRuns,
  listMetricsWindow,
  listPendingWechatCopies,
  listPublishableAssets,
  listRecentAssetPublishes,
  mediaOverview,
  metricReminder,
  readAlertHistory,
  readOpsStatus,
} from "@/modules/media";
import {
  listLocalRecordingMaterials,
  listStructureRuns,
  listStructureSamples,
  listStructureTemplates,
  readStructureSettings,
  structureSampleBatchCounts,
} from "@/modules/structure";
import {
  listVideoJobs,
  listVideoSources,
  listVideoTemplateUsageStats,
} from "@/modules/video";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCE_LABEL = { pack: "生成知识包", asset: "外库资产", free: "手写" } as const;
const WEEKDAY_LABEL = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;
const FEEDBACK_RUN_STATUS_LABEL: Record<string, string> = {
  ok: "已完成",
  partial: "统计已出，建议失败",
  insufficient: "样本不足",
  failed: "失败",
};

const TOC: readonly AdminTocItem[] = [
  { id: "media-structures", label: "结构模板", group: "生产" },
  { id: "media-video", label: "视频工位", group: "生产" },
  { id: "media-episodes", label: "内容与发布", group: "生产" },
  { id: "media-leads", label: "线索与需求", group: "生产" },
  { id: "media-asset-publish", label: "选资产发布", group: "发布" },
  { id: "media-login-status", label: "登录状态", group: "发布" },
  { id: "media-health", label: "运行状态", group: "发布" },
  { id: "media-rules", label: "运营规则", group: "发布" },
  { id: "media-platforms", label: "平台", group: "发布" },
  { id: "media-overview", label: "今日概览", group: "数据" },
  { id: "media-data", label: "作品数据", group: "数据" },
  { id: "media-feedback", label: "数据反馈", group: "数据" },
];

function episodeStatusLabel(status: string): string {
  return MEDIA_EPISODE_STATUS_LABEL[status as MediaEpisodeStatus] ?? status;
}

function copyStatusLabel(status: string): string {
  return MEDIA_COPY_STATUS_LABEL[status as MediaCopyStatus] ?? status;
}

export default async function MediaPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="自媒体运营" permission="system:read" active="/admin/media" />;
  }

  const db = getDb();
  const now = new Date();
  const overview = mediaOverview(db, session.sub, now);
  const sources = await listEpisodeSources(db, session.sub);
  const publishableAssets = await listPublishableAssets(db, session.sub, { limit: 30 });
  const recentAssetPublishes = listRecentAssetPublishes(db, session.sub, 12);
  const collections = listCollections(db, session.sub);
  const canWrite = hasPermission(session, "settings:write");
  const vocabulary = listVocabulary(db);
  const ops = readOpsStatus(defaultOpsStatusFile());
  const opsAlerts = readAlertHistory(defaultAlertHistoryFile(), 8);
  const today = overview.today.date;
  const reminder = metricReminder(db, session.sub, today);
  const commentSync = latestCommentSync(db, session.sub);
  const pendingPublish = listPendingWechatCopies(db, session.sub);
  const metricsWindow = listMetricsWindow(db, session.sub, { today, days: 7 });
  const metricCollectRuns = listMetricCollectRuns(db, session.sub, 12);
  const feedbackRun = latestFeedbackRun(db, session.sub);
  const feedbackInsights = feedbackRun ? listFeedbackInsights(db, feedbackRun.id) : [];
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
  const targetPlatforms = overview.platforms
    .filter((platform) => platform.state === "active" && platform.contentKind === "image-text")
    .map((platform) => ({ id: platform.id, name: platform.name }));

  const interactions =
    overview.today.likes +
    overview.today.comments +
    overview.today.collects +
    overview.today.shares;

  const structureSettings = readStructureSettings(db);
  const structureSamples = listStructureSamples(db, session.sub, "all", { limit: 50 });
  const structureTemplates = listStructureTemplates(db, session.sub);
  const structureRuns = listStructureRuns(db, session.sub, 12);
  const templateSampleCounts = structureSampleBatchCounts(db, session.sub);
  const videoTemplateUsage = listVideoTemplateUsageStats(db, session.sub);
  const recordingMaterials = listLocalRecordingMaterials(db, session.sub, 20);
  const videoJobs = listVideoJobs(db, session.sub, 50);
  const videoSources = listVideoSources(db, session.sub);
  const loginStatuses = latestLoginStatuses(db, session.sub);

  const queuedCopies = overview.episodes.reduce(
    (total, episode) =>
      total + episode.copies.filter((copy) => copy.status === "queued").length,
    0,
  );
  const missingLogins = loginStatuses.filter(
    (item) => item.kind === "account" && item.status === "missing",
  ).length;
  const quickline = {
    todo: reminder.pendingCount + overview.leadCounts.pending,
    toPublish: queuedCopies + pendingPublish.length,
    alerts:
      (ops?.activeFaults.length ?? 0) +
      missingLogins +
      (ops?.heartbeatStale ? 1 : 0),
  };

  const stats = [
    {
      label: "今日发布",
      value: `${overview.today.publishedToday} 条`,
      icon: "workflow" as const,
    },
    {
      label: "今日阅读",
      value: String(overview.today.views),
      icon: "book" as const,
    },
    {
      label: "今日互动",
      value: String(interactions),
      icon: "sparkles" as const,
    },
    {
      label: "待处理线索",
      value: `${overview.leadCounts.pending} 条`,
      icon: "alert" as const,
    },
  ];

  return (
    <AdminPageShell
      session={session}
      active="/admin/media"
      kicker="系统 · 运营"
      title="自媒体运营"
      description="从资产起一期，改写成小红书、公众号、抖音图文；到点交给本机桥接发布，评论里的问题只记题目、转回需求。平台不存账号密码，也不抓页面。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
      toc={TOC}
    >
      <OperationsViewSwitch
        list={
          <>
      <p className="media-quickline" aria-label="运营概况">
        <a href="#media-data">
          待办<strong>{quickline.todo}</strong>
        </a>
        <span className="media-quickline-sep" aria-hidden="true">
          ·
        </span>
        <a href="#media-episodes">
          待发<strong>{quickline.toPublish}</strong>
        </a>
        <span className="media-quickline-sep" aria-hidden="true">
          ·
        </span>
        <a
          href={missingLogins > 0 ? "#media-login-status" : "#media-health"}
          className={quickline.alerts > 0 ? "media-quickline-alert" : undefined}
        >
          异常<strong>{quickline.alerts}</strong>
        </a>
      </p>

      <MediaTabs groups={MEDIA_GROUPS}>
      <section className="admin-zone admin-anchor" id="media-overview" aria-label="今日概览" data-media-group="data">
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

      <section
        className="admin-zone admin-anchor"
        id="media-asset-publish"
        aria-label="选资产发布"
        data-media-group="publish"
      >
        <div className="admin-zone-head">
          <h2>选资产发布</h2>
          <p>
            从内库或外库直接挑资产，选平台后立即发或排期。每条资产各出一期、各发一篇，
            不合并；仍走现有文案、配图、桥接与每平台每日上限。
          </p>
        </div>

        {canWrite ? (
          <MediaAssetPublishForm
            initialAssets={publishableAssets}
            platforms={targetPlatforms}
            publishMode={overview.settings.publishMode}
          />
        ) : (
          <p>当前账号只能看资产与发布记录，不能直接发布。</p>
        )}

        <section
          className="panel admin-table-panel"
          aria-label="最近提交的资产发布"
        >
          <div className="panel-heading">
            <div>
              <h2>最近提交</h2>
              <p>
                来自现有发布记录。每条资产在每个平台各一行；状态与链接就是发布时写入的
                copy 状态，不另记一份。
              </p>
            </div>
          </div>
          {recentAssetPublishes.length === 0 ? (
            <p className="form-hint">还没有从资产直接提交的发布记录。</p>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">资产</th>
                    <th scope="col">平台</th>
                    <th scope="col">状态</th>
                    <th scope="col">链接</th>
                    <th scope="col">最近更新</th>
                  </tr>
                </thead>
                <tbody>
                  {recentAssetPublishes.map((item) => (
                    <tr key={item.copyId}>
                      <td>{item.assetTitle}</td>
                      <td>{MEDIA_PLATFORM_LABEL[item.platform]}</td>
                      <td>
                        {copyStatusLabel(item.status)}
                        {item.error ? (
                          <span className="form-error"> {item.error}</span>
                        ) : null}
                      </td>
                      <td>
                        {item.externalUrl ? (
                          <a href={item.externalUrl} target="_blank" rel="noreferrer">
                            打开
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {new Date(item.updatedAt).toLocaleString("zh-CN")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>

      <section className="admin-zone admin-anchor" id="media-login-status" aria-label="登录状态" data-media-group="publish">
        <div className="admin-zone-head">
          <h2>登录状态</h2>
          <p>
            抖音、小红书、视频号、公众号、闲鱼与本机 RAGFlow / LightRAG 的登录或可用状态。
            检测只读打开页面看是否跳登录，不扫码、不存 Cookie；拿不到就标「未知」并写原因。
            发布前会对目标平台再预检一次，未登录的平台直接跳过并提醒。
          </p>
        </div>
        <LoginStatusRefresh initialItems={loginStatuses} canWrite={canWrite} />
        <p className="form-hint">
          <Link className="text-button" href="/admin/media/login-status">
            打开登录状态页
          </Link>{" "}
          查看检测历史与逐项去登录说明。
        </p>
      </section>

      <section className="admin-zone admin-anchor" id="media-health" aria-label="运行状态" data-media-group="publish">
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
          {ops && ops.checks.length > 0 ? (
            <ul className="ops-check-list">
              {ops.checks.map((check) => (
                <li className={`ops-check is-${check.state}`} key={check.id}>
                  <span
                    className={`health-dot${check.state === "ok" ? " is-up" : ""}`}
                    aria-hidden="true"
                  />
                  <strong>{check.label}</strong>
                  <span>{check.detail}</span>
                  {check.state === "fail" && check.nextStep ? (
                    <span className="health-warn">下一步：{check.nextStep}</span>
                  ) : null}
                </li>
              ))}
            </ul>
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
            platforms={targetPlatforms}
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
            <div className="media-episodes">
              {overview.episodes.map((episode) => (
                <article className="media-episode" key={episode.id}>
                  <header className="media-episode-head">
                    <div>
                      <h3>{episode.title}</h3>
                      <p>
                        {SOURCE_LABEL[episode.sourceKind]} · {episode.topicText} ·{" "}
                        {episode.publishAt
                          ? `计划 ${new Date(episode.publishAt).toLocaleString("zh-CN")}`
                          : "未排期"}
                      </p>
                    </div>
                    <span className="meta-chip">{episodeStatusLabel(episode.status)}</span>
                  </header>

                  {canWrite ? (
                    <MediaEpisodeActions
                      episodeId={episode.id}
                      copyCount={episode.copies.length}
                      platforms={targetPlatforms}
                      copiedPlatforms={episode.copies.map((copy) => copy.platform)}
                    />
                  ) : null}

                  {episode.copies.length === 0 ? (
                    <p className="form-hint">还没有各平台文案。点「生成文案」。</p>
                  ) : (
                    <details
                      className="media-episode-copies"
                      open={episode.status !== "published"}
                    >
                      <summary>平台文案（{episode.copies.length} 条）</summary>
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
                                  {copy.images.length > 0 ? `${copy.images.length} 张` : copy.coverPath ? "1 张" : "—"}
                                  {copy.collectionId
                                    ? ` · ${collections.find((item) => item.id === copy.collectionId)?.name ?? "合集"}`
                                    : ""}
                                </td>
                                <td>
                                  {copyStatusLabel(copy.status)}
                                  {copy.error ? (
                                    <span className="form-error"> {copy.error}</span>
                                  ) : null}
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
                                  {canWrite ? <MediaCopyActions copy={copy} collections={collections} /> : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </section>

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
        <VideoWorkstation
          jobs={videoJobs}
          sources={videoSources}
          recordings={recordingMaterials}
          canWrite={canWrite}
        />
      </section>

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
        <StructureTemplatePanel
          settings={structureSettings}
          samples={structureSamples}
          templates={structureTemplates}
          runs={structureRuns}
          templateStats={videoTemplateUsage.byTemplate}
          templateBaseline={videoTemplateUsage.baseline}
          sampleBatchCounts={templateSampleCounts}
          canWrite={canWrite}
        />
      </section>

      <section className="admin-zone admin-anchor" id="media-data" aria-label="作品数据" data-media-group="data">
        <div className="admin-zone-head">
          <h2>作品数据</h2>
          <p>发布后的阅读、点赞、收藏与评论；手动登记、近 7 天汇总和自动采集记录都在这一区。</p>
        </div>
        {canWrite ? <MediaMetricForm works={reminder.works} defaultDate={today} /> : null}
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
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    <th scope="col">作品</th>
                    <th scope="col">平台</th>
                    <th scope="col">阅读</th>
                    <th scope="col">点赞</th>
                    <th scope="col">收藏</th>
                    <th scope="col">评论</th>
                    <th scope="col">分享</th>
                    <th scope="col">涨粉</th>
                    <th scope="col">来源</th>
                    <th scope="col">备注</th>
                  </tr>
                </thead>
                <tbody>
                  {metricsWindow.map((row) => (
                    <tr key={row.id}>
                      <td>{row.collectedAt}</td>
                      <td>{row.copyTitle}</td>
                      <td>{MEDIA_PLATFORM_LABEL[row.platform]}</td>
                      <td>{row.views}</td>
                      <td>{row.likes}</td>
                      <td>{row.collects}</td>
                      <td>{row.comments}</td>
                      <td>{row.shares}</td>
                      <td>{row.followersDelta}</td>
                      <td>{row.source === "auto" ? "自动" : "人工"}</td>
                      <td>{row.note ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
            <ul className="form-hint">
              {metricCollectRuns.map((run) => (
                <li key={run.id}>
                  {formatLocalStamp(run.startedAt) ?? run.startedAt} ·{" "}
                  {MEDIA_PLATFORM_LABEL[run.platform]} · {run.title} ·{" "}
                  {run.status === "ok"
                    ? `已采：赞 ${run.likes ?? "—"} / 藏 ${run.collects ?? "—"} / 评 ${
                        run.comments ?? "—"
                      }`
                    : run.status === "skipped"
                      ? `跳过：${run.reason ?? "环境不可用"}`
                      : `失败：${run.reason ?? "页面没读到"}`}
                </li>
              ))}
            </ul>
          )}
        </section>
      </section>

      <section className="admin-zone admin-anchor" id="media-feedback" aria-label="数据反馈" data-media-group="data">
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

        {canWrite ? <MediaFeedbackAnalyzeButton /> : null}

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
                <ul className="form-hint">
                  {feedbackInsights.map((insight) => (
                    <li key={insight.id}>
                      <strong>
                        {insight.kind === "video" ? "视频" : "图文"} ·{" "}
                        {insight.kind === "video"
                          ? VIDEO_PLATFORM_LABEL[
                              insight.platform as keyof typeof VIDEO_PLATFORM_LABEL
                            ] ?? insight.platform
                          : FEEDBACK_PLATFORM_LABEL[
                              insight.platform as keyof typeof FEEDBACK_PLATFORM_LABEL
                            ] ?? insight.platform}
                      </strong>{" "}
                      {insight.text}
                      <span className="health-sep"> · </span>
                      置信度 {FEEDBACK_CONFIDENCE_LABEL[insight.confidence]}
                      <span className="health-sep"> · </span>
                      依据 {insight.sampleCount} 条
                      {insight.basis.length > 0 ? `（${insight.basis.join("、")}）` : ""}
                    </li>
                  ))}
                </ul>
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
              <p className="form-hint">这次分析还没有视频样本；视频工位登记发布并采到数据后会出现在这里。</p>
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

      <section className="admin-zone admin-anchor" id="media-leads" aria-label="线索与需求" data-media-group="produce">
        <div className="admin-zone-head">
          <h2>线索与需求</h2>
          <p>评论里的问题只记题目文字；转入需求主题后走审核，不在这一区记人。</p>
        </div>
        {canWrite ? <MediaLeadForm /> : null}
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
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">来自</th>
                    <th scope="col">问题</th>
                    <th scope="col">记录时间</th>
                    <th scope="col">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.leads.map((lead) => (
                    <tr key={lead.id}>
                      <td>{MEDIA_LEAD_CHANNEL_LABEL[lead.channel]}</td>
                      <td>{lead.questionText}</td>
                      <td>{new Date(lead.collectedAt).toLocaleString("zh-CN")}</td>
                      <td>
                        {canWrite ? <MediaLeadActions leadId={lead.id} /> : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>

      <section className="admin-zone admin-anchor" id="media-rules" aria-label="运营规则" data-media-group="publish">
        <div className="admin-zone-head">
          <h2>运营规则</h2>
          <p>发布方式、自动排期、评论读取与自动装配的开关都在这一区；改完对之后写入与到期的内容生效。</p>
        </div>
        {canWrite ? (
          <>
            <MediaSettingsForm settings={overview.settings} autoReview={overview.autoReview} />
            <MediaCommentSyncPanel
              enabled={overview.settings.commentsEnabled}
              latest={commentSync}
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
            <ul className="form-hint">
              {overview.assemblyRuns.map((run) => (
                <li key={run.id}>
                  {formatLocalStamp(run.runAt) ?? run.runAt} ·{" "}
                  {run.status === "done" ? "完成" : "失败"} · {run.topicText}
                  {run.status === "failed" && run.reason ? `：${run.reason}` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      </section>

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
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">平台</th>
                <th scope="col">内容</th>
                <th scope="col">状态</th>
                <th scope="col">发布方式</th>
                <th scope="col">标题上限</th>
                <th scope="col">封面</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {overview.platforms.map((platform) => (
                <tr key={platform.id}>
                  <td>{platform.name}</td>
                  <td>{MEDIA_CONTENT_KIND_LABEL[platform.contentKind]}</td>
                  <td>{platform.state === "active" ? "在用" : "计划中"}</td>
                  <td>
                    {platform.driver === "bridge"
                      ? "本机桥接"
                      : platform.driver === "api"
                        ? "官方接口"
                        : "手动"}
                  </td>
                  <td>{platform.titleMax}</td>
                  <td>{platform.coverRatio}</td>
                  <td>{platform.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      </MediaTabs>
          </>
        }
        canWrite={hasPermission(session, "settings:write")}
      />
    </AdminPageShell>
  );
}
