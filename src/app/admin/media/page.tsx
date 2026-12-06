import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import {
  MediaCopyActions,
  MediaEpisodeActions,
  MediaEpisodeForm,
  MediaLeadActions,
  MediaLeadForm,
  MediaSettingsForm,
} from "@/components/media-controls";
import { Icon } from "@/components/icon";
import {
  MEDIA_CONTENT_KIND_LABEL,
  MEDIA_COPY_STATUS_LABEL,
  MEDIA_EPISODE_STATUS_LABEL,
  MEDIA_LEAD_CHANNEL_LABEL,
  MEDIA_PLATFORM_LABEL,
  type MediaCopyStatus,
  type MediaEpisodeStatus,
} from "@/lib/media";
import {
  defaultOpsStatusFile,
  listCollections,
  listEpisodeSources,
  mediaOverview,
  readOpsStatus,
} from "@/modules/media";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCE_LABEL = { pack: "生成知识包", asset: "外库资产", free: "手写" } as const;

function episodeStatusLabel(status: string): string {
  return MEDIA_EPISODE_STATUS_LABEL[status as MediaEpisodeStatus] ?? status;
}

function copyStatusLabel(status: string): string {
  return MEDIA_COPY_STATUS_LABEL[status as MediaCopyStatus] ?? status;
}

export default async function MediaPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="自媒体运营" permission="system:read" />;
  }

  const db = getDb();
  const now = new Date();
  const overview = mediaOverview(db, session.sub, now);
  const sources = await listEpisodeSources(db, session.sub);
  const collections = listCollections(db, session.sub);
  const canWrite = hasPermission(session, "settings:write");
  const vocabulary = listVocabulary(db);
  const ops = readOpsStatus(defaultOpsStatusFile());
  const targetPlatforms = overview.platforms
    .filter((platform) => platform.state === "active" && platform.contentKind === "image-text")
    .map((platform) => ({ id: platform.id, name: platform.name }));

  const interactions =
    overview.today.likes + overview.today.comments + overview.today.shares;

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
      description="从资产起一期，改写成小红书、公众号图文；到点交给本机桥接发布，评论里的问题只记题目、转回需求。平台不存账号密码，也不抓页面。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
    >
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

      <p className="operations-health" aria-label="本机循环状态">
        <span className={`health-dot${ops?.bridge.up ? " is-up" : ""}`} aria-hidden="true" />
        <span>本机桥接{ops?.bridge.up ? "在线" : "离线"}</span>
        <span className="health-sep">·</span>
        <span>
          {ops?.updatedAt
            ? `运营循环上一轮 ${ops.updatedAt.slice(11, 16)}`
            : "运营循环还没跑过"}
        </span>
        {ops ? (
          <>
            <span className="health-sep">·</span>
            <span>第 {ops.tickCount} 轮</span>
          </>
        ) : null}
        {ops && ops.lastErrorCount > 0 ? (
          <>
            <span className="health-sep">·</span>
            <span className="health-warn">本轮 {ops.lastErrorCount} 个错误</span>
          </>
        ) : null}
      </p>

      {canWrite ? (
        <>
          <MediaSettingsForm settings={overview.settings} autoReview={overview.autoReview} />
          <MediaEpisodeForm
            packs={sources.packs}
            assets={sources.assets}
            platforms={targetPlatforms}
          />
        </>
      ) : (
        <p>当前账号只能看运营数据，不能改规则或起一期。</p>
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
              <p>在上面选一份生成知识包或外库资产，起第一期。</p>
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
                )}
              </article>
            ))}
          </div>
        )}
      </section>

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

      <section className="panel admin-table-panel" aria-label="平台登记">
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
    </AdminPageShell>
  );
}
