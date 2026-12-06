import Link from "next/link";
import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import {
  DemandCollectButton,
  DemandReviewButtons,
  DemandTopicForm,
} from "@/components/demand-topic-controls";
import { GeneratePackButton } from "@/components/generated-pack-actions";
import { formatDateTime } from "@/lib/content-format";
import {
  DEMAND_CHANNEL_LABEL,
  DEMAND_STATUS_LABEL,
  describeDemandReport,
  type DemandListFilter,
} from "@/lib/demand-topic";
import {
  demandCollectTriggerLabel,
  listDemandTopics,
  parseDemandCollectHour,
  parseDemandListFilter,
  readDemandCollectLastRun,
  readDemandCollectReport,
} from "@/modules/demand";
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
    return <AdminForbidden session={session} area="需求主题" permission="system:read" />;
  }

  const params = await searchParams;
  let filter: DemandListFilter = "pending";
  try {
    filter = parseDemandListFilter(first(params.status) || null);
  } catch {
    filter = "pending";
  }

  const db = getDb();
  const queue = listDemandTopics(db, filter);
  const canWrite = hasPermission(session, "settings:write");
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
    >
      <section className="panel" aria-labelledby="demand-collect-heading">
        <div className="panel-heading">
          <div>
            <h2 id="demand-collect-heading">每天收集</h2>
            <p>
              {autoOn
                ? `每天 ${demandCollectTriggerLabel(hour)} 之后，从已配置的抖音开放平台和 X 官方接口收一次。`
                : "自动收集已关闭。"}
              没填密钥就跳过，不影响你在下面自己补题目。上次自动收集：{lastRun ?? "还没有"}。
              {reportText ? ` 最近结果：${reportText}` : ""}
            </p>
          </div>
        </div>
        <p>
          密钥是开放平台发给应用的，不是你的抖音或 X 登录密码，也不会用你的个人账号去抓。
          快手、小红书、B 站、混帝网这一轮没有合规入口，先不收。小暴通不收。
        </p>
        <p>
          题目通过审核后，可以在那一行点「生成知识包」。生成物在
          {" "}<Link className="text-button" href="/admin/generated-packs">生成知识包</Link>{" "}
          里查看，带「生成内容」标记，不会写进知识库，也不会计入现有打分。
        </p>
        {canWrite ? <DemandCollectButton /> : <p>当前账号只能看，不能收集或审核。</p>}
      </section>

      {canWrite ? <DemandTopicForm /> : null}

      <form className="admin-filters" method="get" action="/admin/demand-topics">
        <label className="admin-filter">
          <span>状态</span>
          <select name="status" defaultValue={filter}>
            <option value="pending">待审核（{queue.counts.pending}）</option>
            <option value="approved">已通过（{queue.counts.approved}）</option>
            <option value="rejected">已拒绝（{queue.counts.rejected}）</option>
            <option value="all">全部</option>
          </select>
        </label>
        <div className="admin-filter-actions">
          <button className="btn btn-primary" type="submit">查看</button>
        </div>
      </form>

      <section className="panel admin-table-panel" aria-label="需求主题队列">
        {queue.items.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>{filter === "pending" ? "没有待审核的题目" : "这一栏是空的"}</strong>
              <p>自己补一条，或等每天的收集任务。收集到的题目都会先出现在待审核。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">题目</th>
                  <th scope="col">来源</th>
                  <th scope="col">收集时间</th>
                  <th scope="col">状态</th>
                  {canWrite ? <th scope="col">操作</th> : null}
                </tr>
              </thead>
              <tbody>
                {queue.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      {item.topicText}
                      {item.sourceUrl ? (
                        <>
                          {" "}
                          <a href={item.sourceUrl} rel="noreferrer">公开链接</a>
                        </>
                      ) : null}
                    </td>
                    <td>{DEMAND_CHANNEL_LABEL[item.channel]}</td>
                    <td><time dateTime={item.collectedAt}>{formatDateTime(item.collectedAt)}</time></td>
                    <td>{DEMAND_STATUS_LABEL[item.status]}</td>
                    {canWrite ? (
                      <td>
                        {item.status === "pending" ? (
                          <DemandReviewButtons id={item.id} />
                        ) : item.status === "approved" ? (
                          <GeneratePackButton demandTopicId={item.id} />
                        ) : (
                          "已拒绝"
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
    </AdminPageShell>
  );
}
