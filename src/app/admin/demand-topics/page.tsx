import Link from "next/link";
import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import type { AdminTocItem } from "@/components/admin-toc";
import { AiNewsApproveButton } from "@/components/ai-news-controls";
import { DemandQueue } from "@/components/demand-queue";
import { KeywordCloud } from "@/components/keyword-cloud";
import {
  DemandCollectButton,
  DemandTopicForm,
} from "@/components/demand-topic-controls";
import {
  RadarCandidateActions,
  RadarSettingsControls,
} from "@/components/radar-controls";
import { formatDateTime } from "@/lib/content-format";
import { describeDemandReport, type DemandListFilter } from "@/lib/demand-topic";
import {
  RADAR_CANDIDATE_STATUS_LABEL,
  RADAR_PLATFORM_LABEL,
} from "@/lib/radar";
import {
  demandCollectTriggerLabel,
  listDemandTopics,
  parseDemandCollectHour,
  parseDemandListFilter,
  readDemandCollectLastRun,
  readDemandCollectReport,
} from "@/modules/demand";
import {
  listRadarCandidates,
  listRadarRuns,
  parseRadarCollectHour,
  radarCandidateCounts,
  radarCollectTriggerLabel,
  readKeywordCloudView,
  readRadarLastRun,
  readRadarSettings,
} from "@/modules/radar";
import { listAiNewsCandidates } from "@/modules/ai-news";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function DemandTopicsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="需求主题" permission="system:read" active="/admin/demand-topics" />;
  }

  const params = await searchParams;
  let filter: DemandListFilter = "pending";
  try {
    filter = parseDemandListFilter(first(params.status) || null);
  } catch {
    filter = "pending";
  }
  // 河系词云点词会带 ?keyword=…#demand-radar；只预填，不自动保存。
  const focusKeyword = first(params.keyword).normalize("NFKC").trim().slice(0, 40);

  const db = getDb();
  const queue = listDemandTopics(db, filter);
  const canWrite = hasPermission(session, "settings:write");
  const keywordCloud = readKeywordCloudView(db, session.sub);
  const vocabulary = listVocabulary(db);
  let lastRun: string | null = null;
  let reportText: string | null = null;
  try {
    lastRun = readDemandCollectLastRun(db);
    const report = readDemandCollectReport(db);
    reportText = report ? describeDemandReport(report) : null;
  } catch {
    lastRun = null;
  }

  const hour = parseDemandCollectHour(process.env.DEMAND_COLLECT_HOUR);
  const autoOn = process.env.DEMAND_COLLECT_ENABLED !== "false";

  const radarHour = parseRadarCollectHour(process.env.RADAR_COLLECT_HOUR);
  const radarSettings = readRadarSettings(db, session.sub);
  const radarCounts = radarCandidateCounts(db, session.sub);
  const radarCandidates = listRadarCandidates(db, session.sub, "pending", 20);
  const radarRuns = listRadarRuns(db, session.sub, 6);
  const radarLastRun = readRadarLastRun(db);
  const aiNewsCandidates = listAiNewsCandidates(db, 5);

  // 页内目录（ADR-088 同款）：只跳区块，不改页面行为。
  const toc: AdminTocItem[] = [
    { id: "demand-keyword-cloud", label: "关键词词云" },
    { id: "demand-collect", label: "收集状态" },
    ...(canWrite ? [{ id: "demand-form", label: "自己补一条" }] : []),
    { id: "demand-radar", label: "选题雷达" },
    { id: "demand-ai-news", label: "AI 热点候选" },
    { id: "demand-queue", label: "需求队列" },
  ];

  return (
    <AdminPageShell
      session={session}
      active="/admin/demand-topics"
      kicker="系统 · 需求"
      title="需求主题"
      description="这里只记题目。没点通过之前，不当成确定的需求，也不会写进知识库，更不会打分。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
      toc={toc}
    >
      <div className="admin-section-stack">
        <section className="panel admin-anchor" id="demand-keyword-cloud" aria-labelledby="demand-keyword-cloud-heading">
          <div className="panel-heading">
            <div>
              <h2 id="demand-keyword-cloud-heading">领域关键词词云</h2>
              <p>
                覆盖 AIHOT 精选 / 热榜、选题雷达与需求主题的公开标题与摘要；
                字号随权重、颜色分五类。点击词加入雷达关键词，再点取消。
              </p>
            </div>
          </div>
          <KeywordCloud view={keywordCloud} canWrite={canWrite} />
        </section>

        <section className="panel admin-anchor" id="demand-collect" aria-labelledby="demand-collect-heading">
          <div className="panel-heading">
            <div>
              <h2 id="demand-collect-heading">收集状态</h2>
              <p>
                {autoOn
                  ? `每天 ${demandCollectTriggerLabel(hour)} 之后自动收一次。`
                  : "自动收集已关闭。"}
                上次：{lastRun ?? "还没有"}。
                {reportText ? ` 最近结果：${reportText}` : ""}
              </p>
            </div>
          </div>
          <details className="admin-details">
            <summary>来源与密钥说明</summary>
            <p>
              密钥是开放平台发给应用的，不是你的抖音或 X 登录密码，也不会用你的个人账号去抓。
              快手、小红书、B 站、混帝网这一轮没有合规入口，先不收。小暴通不收。
            </p>
          </details>
          <p className="admin-details-note">
            审核通过后，到 <Link className="text-button" href="/admin/generated-packs">生成知识包</Link>
            页装配；生成物不会写进知识库，也不计入现有打分。
          </p>
          {canWrite ? <DemandCollectButton /> : <p className="admin-details-note">当前账号只能看，不能收集或审核。</p>}
        </section>

        {canWrite ? (
          <div className="admin-anchor" id="demand-form">
            <DemandTopicForm />
          </div>
        ) : null}

        <section className="panel admin-anchor" id="demand-radar" aria-labelledby="radar-heading">
          <div className="panel-heading">
            <div>
              <h2 id="radar-heading">选题雷达</h2>
              <p>
                每天 {radarCollectTriggerLabel(radarHour)} 之后自动抓一轮，上次：
                {radarLastRun ?? "还没有"}。待审核 {radarCounts.pending} 条候选。
              </p>
            </div>
          </div>
          <details className="admin-details">
            <summary>来源与登录说明</summary>
            <p>
              只读公开的列表 / 热点 / 搜索页，取标题、公开链接、热度与不超过 120 字的摘要；
              不搬正文、不下图、不存作者账号。
            </p>
            <p>
              公众号和视频号没有公开入口，固定记「跳过」；小红书、抖音需要 ego lite 里对应平台的登录态，
              页面要求登录或验证时也只跳过。通过候选只会生成一条<strong>待审核</strong>需求，
              不自动通过、不自动装配。
            </p>
          </details>
          {canWrite ? (
            <RadarSettingsControls settings={radarSettings} prefillKeyword={focusKeyword} />
          ) : (
            <p className="admin-details-note">当前账号只能看，不能改雷达开关或采集。</p>
          )}
          <p className="admin-details-note">
            待审核候选 {radarCounts.pending} 条，已进需求 {radarCounts.promoted} 条，
            已忽略 {radarCounts.dismissed} 条。
          </p>

          {radarCandidates.length === 0 ? (
            <div className="empty-state">
              <div className="empty-copy">
                <strong>没有待审核的选题候选</strong>
                <p>打开雷达后等每日采集，或点「立即采集」。页面改版、登录失效时只记跳过，不会伪造候选。</p>
              </div>
            </div>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">候选</th>
                    <th scope="col">来源</th>
                    <th scope="col">列表信号</th>
                    <th scope="col">首见时间</th>
                    <th scope="col">状态</th>
                    {canWrite ? <th scope="col">操作</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {radarCandidates.map((item) => {
                    const signalText = Object.entries(item.signals)
                      .map(([key, value]) => `${key} ${value}`)
                      .join(" · ");
                    return (
                      <tr key={item.id}>
                        <td>
                          <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
                          {item.summary && item.summary !== item.title ? (
                            <p className="admin-action-note">{item.summary}</p>
                          ) : null}
                        </td>
                        <td>{RADAR_PLATFORM_LABEL[item.platform]}</td>
                        <td>{signalText || "—"}</td>
                        <td><time dateTime={item.firstSeenAt}>{formatDateTime(item.firstSeenAt)}</time></td>
                        <td>{RADAR_CANDIDATE_STATUS_LABEL[item.status]}</td>
                        {canWrite ? (
                          <td><RadarCandidateActions id={item.id} /></td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {radarRuns.length > 0 ? (
            <details className="admin-details admin-details-table">
              <summary>最近采集记录</summary>
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">最近采集</th>
                      <th scope="col">来源</th>
                      <th scope="col">结果</th>
                      <th scope="col">读到 / 过滤 / 新增 / 重复</th>
                      <th scope="col">原因</th>
                    </tr>
                  </thead>
                  <tbody>
                    {radarRuns.map((run) => (
                      <tr key={run.id}>
                        <td><time dateTime={run.finishedAt}>{formatDateTime(run.finishedAt)}</time></td>
                        <td>{RADAR_PLATFORM_LABEL[run.platform]}</td>
                        <td>{run.status}</td>
                        <td>{run.candidatesFound} / {run.filtered} / {run.inserted} / {run.duplicates}</td>
                        <td>{run.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
        </section>

        <section className="panel admin-anchor" id="demand-ai-news" aria-labelledby="demand-ai-news-heading">
          <div className="panel-heading">
            <div>
              <h2 id="demand-ai-news-heading">AI 热点候选</h2>
              <p>
                来源标记 <strong>AIHOT</strong>。取最近 5 条还没进需求的条目，
                通过只生成待审核需求，不自动通过、不自动装配。
              </p>
            </div>
            <Link className="text-button" href="/admin/ai-news">查看全部 AI 热点</Link>
          </div>
          {aiNewsCandidates.length === 0 ? (
            <div className="empty-state">
              <div className="empty-copy">
                <strong>还没有 AI 热点候选</strong>
                <p>运营循环每天 07:10 后抓一次，也可以到「AI 热点」页手动刷新。</p>
              </div>
            </div>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">候选</th>
                    <th scope="col">来源</th>
                    <th scope="col">分类</th>
                    <th scope="col">时间</th>
                    {canWrite ? <th scope="col">操作</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {aiNewsCandidates.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
                      </td>
                      <td>
                        <span className="meta-chip">AIHOT</span>
                        {item.sourceName ? <p className="admin-action-note">{item.sourceName}</p> : null}
                      </td>
                      <td>
                        {item.categoryLabel}
                        {item.categoryInferred ? "（推断）" : ""}
                      </td>
                      <td><time dateTime={item.occurredAt}>{formatDateTime(item.occurredAt)}</time></td>
                      {canWrite ? (
                        <td><AiNewsApproveButton id={item.id} /></td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="admin-anchor" id="demand-queue">
          <DemandQueue initial={queue} initialFilter={filter} canWrite={canWrite} />
        </section>
      </div>
    </AdminPageShell>
  );
}
