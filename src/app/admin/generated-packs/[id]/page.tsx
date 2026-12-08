import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import {
  GeneratedPackDownloadButton,
  PromotePackButton,
} from "@/components/generated-pack-actions";
import { ListingActions } from "@/components/listing-actions";
import { MarkdownPreview } from "@/components/markdown-preview";
import { NotFoundError } from "@/domain/errors";
import { formatFen } from "@/lib/commerce";
import { formatDateTime } from "@/lib/content-format";
import {
  findPromotedObjectId,
  getGeneratedPack,
  listListingsForPack,
  salesFeedbackForPacks,
} from "@/modules/studio";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function GeneratedPackDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="生成知识包" permission="system:read" active="/admin/generated-packs" />;
  }

  const { id } = await params;
  const db = getDb();
  let pack;
  try {
    pack = getGeneratedPack(db, session.sub, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const vocabulary = listVocabulary(db);
  const canExport = hasPermission(session, "object:export");
  const canList = hasPermission(session, "settings:write");
  const listings = canList ? listListingsForPack(db, session.sub, pack.id) : [];
  const sales = salesFeedbackForPacks(db, session.sub).find((item) => item.packId === pack.id);
  const canPromote = hasPermission(session, "object:write");
  const promotedObjectId = findPromotedObjectId(db, session.sub, pack.id);

  return (
    <AdminPageShell
      session={session}
      active="/admin/generated-packs"
      kicker="系统 · 生成"
      title={pack.title}
      description="由系统生成，未经你的实践验证。不能当成个人资产，也不参与现有评分。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
      actions={
        <div className="admin-actions">
          {canExport ? (
            <GeneratedPackDownloadButton packId={pack.id} title={pack.title} />
          ) : null}
          {canPromote ? (
            <PromotePackButton packId={pack.id} promotedObjectId={promotedObjectId} />
          ) : null}
        </div>
      }
    >
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>来源与标记</h2>
            <p>
              <span className="meta-chip">生成内容</span>{" "}
              来源需求：{pack.topicText}
              {pack.sourceUrl ? (
                <>
                  {" "}
                  <a href={pack.sourceUrl} rel="noreferrer">公开链接</a>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <dl className="admin-kv">
          <div>
            <dt>使用模型</dt>
            <dd><code className="admin-sub">{pack.model}</code></dd>
          </div>
          <div>
            <dt>生成时间</dt>
            <dd><time dateTime={pack.generatedAt}>{formatDateTime(pack.generatedAt)}</time></dd>
          </div>
          <div>
            <dt>生成依据</dt>
            <dd>{pack.evidence.length === 0 ? "没有引用具体内库资产" : `${pack.evidence.length} 项内库资产`}</dd>
          </div>
          <div>
            <dt>外库草稿</dt>
            <dd>
              {pack.objectId ? (
                <Link href={`/workspace/${pack.objectId}`}>打开草稿</Link>
              ) : (
                "未创建（旧包或创建失败）"
              )}
            </dd>
          </div>
        </dl>
        {pack.evidence.length > 0 ? (
          <ul>
            {pack.evidence.map((item) => (
              <li key={item.id}>
                {item.title} <code className="admin-sub">{item.id}</code>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="panel" aria-labelledby="sales-feedback-heading">
        <div className="panel-heading">
          <div>
            <h2 id="sales-feedback-heading">销售反馈</h2>
            <p>这是新的销售维度，不修改现有六维 / 五维评分，也不会自动降级或归档。</p>
          </div>
        </div>
        {sales ? (
          <dl className="admin-kv">
            <div>
              <dt>销售反馈</dt>
              <dd>{sales.feedback.label}{sales.feedback.score !== null ? `（${sales.feedback.score}/5）` : ""}</dd>
            </div>
            <div>
              <dt>近 30 天成交</dt>
              <dd>{sales.soldCount} 笔 · {formatFen(sales.revenueFen)}</dd>
            </div>
            <div>
              <dt>上架天数</dt>
              <dd>{sales.listingAgeDays === null ? "未上架" : `${sales.listingAgeDays} 天`}</dd>
            </div>
          </dl>
        ) : null}
        <p className="admin-action-note">{sales?.feedback.note}</p>
        {sales?.feedback.suggestion === "consider_archive" ? (
          <p className="admin-action-note">
            可以考虑换标题、封面或价格，仍不行再归档。内容本身是否合格，不由销售数字单独决定。
          </p>
        ) : null}
      </section>

      {canList ? <ListingActions packId={pack.id} listings={listings} /> : null}

      <section className="panel" aria-label="知识包正文">
        <div className="panel-heading">
          <div>
            <h2>正文</h2>
            <p>下载的 Markdown 与这里一致，开头就写着「生成内容」。</p>
          </div>
          <div className="panel-heading-actions">
            <Link className="text-button" href="/admin/generated-packs">返回列表</Link>
          </div>
        </div>
        <div className="preview-markdown">
          <MarkdownPreview text={pack.bodyMarkdown} />
        </div>
      </section>
    </AdminPageShell>
  );
}
