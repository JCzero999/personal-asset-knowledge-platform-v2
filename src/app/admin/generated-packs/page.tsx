import Link from "next/link";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import type { AdminTocItem } from "@/components/admin-toc";
import { GeneratePackButton } from "@/components/generated-pack-actions";
import { formatFen } from "@/lib/commerce";
import { formatDateTime } from "@/lib/content-format";
import { DEMAND_CHANNEL_LABEL, DEMAND_STATUS_LABEL } from "@/lib/demand-topic";
import { listDemandTopics } from "@/modules/demand";
import { listGeneratedPacks, salesFeedbackForPacks } from "@/modules/studio";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOC: readonly AdminTocItem[] = [
  { id: "pack-approved", label: "已通过题目" },
  { id: "pack-howto", label: "怎么用" },
  { id: "pack-list", label: "生成物列表" },
];

export default async function GeneratedPacksPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="生成知识包" permission="system:read" active="/admin/generated-packs" />;
  }

  const db = getDb();
  const approved = listDemandTopics(db, "approved");
  const canWrite = hasPermission(session, "settings:write");
  const packs = listGeneratedPacks(db, session.sub);
  const feedback = new Map(
    salesFeedbackForPacks(db, session.sub).map((item) => [item.packId, item]),
  );
  const vocabulary = listVocabulary(db);

  return (
    <AdminPageShell
      session={session}
      active="/admin/generated-packs"
      kicker="系统 · 生成"
      title="生成知识包"
      description="上面选已通过的需求题目生成，下面查看生成物。都带「生成内容」标记，不是你自己实践过的原始知识，也不参与现有资产打分。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
      toc={TOC}
    >
      <div className="admin-section-stack">
        <section
          className="panel admin-table-panel admin-anchor"
          id="pack-approved"
          aria-label="已通过的需求主题"
        >
          <div className="panel-heading">
            <div>
              <h2>已通过的需求主题（{approved.counts.approved}）</h2>
              <p>
                在 <Link className="text-button" href="/admin/demand-topics">需求主题</Link>
                页点「通过」后出现在这里；每行点「生成知识包」，生成物在下方列表。
              </p>
            </div>
          </div>
          {approved.items.length === 0 ? (
            <div className="empty-state">
              <div className="empty-copy">
                <strong>还没有已通过的需求主题</strong>
                <p>先到需求主题页补一条或审核候选，通过后回到这里生成知识包。</p>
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
                  {approved.items.map((item) => (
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
                        <td><GeneratePackButton demandTopicId={item.id} /></td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel admin-anchor" id="pack-howto">
          <div className="panel-heading">
            <div>
              <h2>怎么用</h2>
              <p>
                先到 <Link className="text-button" href="/admin/demand-topics">需求主题</Link>
                审核题目；通过后回到本页顶部的「已通过的需求主题」点「生成知识包」。每次生成都会追加一版，不覆盖旧结果。
              </p>
            </div>
          </div>
          <p>
            生成内容不能自动打分、不能自动进内库。要变成个人资产，仍需按原来的上传、解析、打分、实践结算流程走一遍。
          </p>
        </section>

        <section
          className="panel admin-table-panel admin-anchor"
          id="pack-list"
          aria-label="生成知识包列表"
        >
          {packs.length === 0 ? (
            <div className="empty-state">
              <div className="empty-copy">
                <strong>还没有生成的知识包</strong>
                <p>在上面的「已通过的需求主题」里点「生成知识包」。</p>
              </div>
            </div>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th scope="col">标题</th>
                    <th scope="col">来源需求</th>
                    <th scope="col">模型</th>
                    <th scope="col">生成时间</th>
                    <th scope="col">依据</th>
                    <th scope="col">销售反馈</th>
                    <th scope="col">查看</th>
                  </tr>
                </thead>
                <tbody>
                  {packs.map((pack) => (
                    <tr key={pack.id}>
                      <td>
                        <span className="meta-chip">生成内容</span>{" "}
                        <Link className="text-button" href={`/admin/generated-packs/${pack.id}`}>
                          {pack.title}
                        </Link>
                      </td>
                      <td>{pack.topicText}</td>
                      <td><code className="admin-sub">{pack.model}</code></td>
                      <td>
                        <time dateTime={pack.generatedAt}>{formatDateTime(pack.generatedAt)}</time>
                      </td>
                      <td>{pack.evidence.length} 项内库资产</td>
                      <td>
                        {(() => {
                          const item = feedback.get(pack.id);
                          if (!item) return "—";
                          return (
                            <span title={item.feedback.note}>
                              {item.feedback.label}
                              {item.feedback.score !== null ? `（${item.feedback.score}/5）` : ""}
                              {item.soldCount > 0 ? ` · ${formatFen(item.revenueFen)}` : ""}
                            </span>
                          );
                        })()}
                      </td>
                      <td>
                        <Link className="text-button" href={`/admin/generated-packs/${pack.id}`}>
                          打开
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminPageShell>
  );
}
