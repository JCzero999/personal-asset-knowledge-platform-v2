"use client";

import { useState } from "react";
import Link from "next/link";

import { callJson } from "@/lib/api-fetch";
import { formatFen } from "@/lib/commerce";
import { formatDateTime } from "@/lib/content-format";
import { DEMAND_CHANNEL_LABEL, DEMAND_STATUS_LABEL } from "@/lib/demand-topic";
import type { PacksPanelData } from "@/lib/operation-panel-data";

import { PromotePackButton } from "../generated-pack-actions";

function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="og-drawer-desc">{children}</p>;
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="empty-state">
      <div className="empty-copy">
        <strong>{title}</strong>
        <p>{hint}</p>
      </div>
    </div>
  );
}

function GeneratePackAction({
  demandTopicId,
  canWrite,
  onChanged,
}: {
  demandTopicId: string;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<{ id: string; title: string }>(
      `/api/admin/demand-topics/${demandTopicId}/generate`,
      { method: "POST" },
    );
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(`已生成「${call.data.title}」。`);
    onChanged();
  }

  if (!canWrite) return <span>—</span>;

  return (
    <div className="admin-action-buttons">
      <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void run()}>
        {busy ? "生成中…" : "生成知识包"}
      </button>
      {message ? (
        <Link className="text-button" href="/admin/generated-packs#pack-list">
          查看生成列表
        </Link>
      ) : null}
      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
    </div>
  );
}

export function PacksApprovedSection({
  data,
  canWrite,
  onChanged,
}: {
  data: PacksPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const approved = data.approved;
  return (
    <div className="og-panel-table">
      <PanelNote>
        已通过 {approved.counts.approved} 条。每行点一次「生成知识包」，每次追加一版，不覆盖旧结果；
        生成可能调用大模型，按钮在返回前保持禁用。
      </PanelNote>
      {approved.items.length === 0 ? (
        <Empty
          title="还没有已通过的需求主题"
          hint="先到「需求主题 → 待审核」补一条或审核候选，通过后回到这里生成。"
        />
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
                        <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                          公开链接
                        </a>
                      </>
                    ) : null}
                  </td>
                  <td>{DEMAND_CHANNEL_LABEL[item.channel]}</td>
                  <td>
                    <time dateTime={item.collectedAt}>{formatDateTime(item.collectedAt)}</time>
                  </td>
                  <td>{DEMAND_STATUS_LABEL[item.status]}</td>
                  {canWrite ? (
                    <td>
                      <GeneratePackAction
                        demandTopicId={item.id}
                        canWrite={canWrite}
                        onChanged={onChanged}
                      />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function PacksListSection({
  data,
  onChanged,
}: {
  data: PacksPanelData;
  onChanged: () => void;
}) {
  const feedback = new Map(data.feedback.map((item) => [item.packId, item]));
  return (
    <div className="og-panel-table">
      <PanelNote>
        共 {data.packs.length} 份。都带「生成内容」标记，不自动打分、不自动进内库。
        要变成个人资产，仍需走原有的上传、解析、打分与实践结算。
      </PanelNote>
      {data.packs.length === 0 ? (
        <Empty
          title="还没有生成的知识包"
          hint="到「可生成题目」里点「生成知识包」；生成物会出现在这里。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">标题</th>
                <th scope="col">来源需求</th>
                <th scope="col">生成时间</th>
                <th scope="col">依据</th>
                <th scope="col">销售反馈</th>
                <th scope="col">查看</th>
              </tr>
            </thead>
            <tbody>
              {data.packs.map((pack) => {
                const item = feedback.get(pack.id);
                return (
                  <tr key={pack.id}>
                    <td>
                      <span className="meta-chip">生成内容</span>{" "}
                      <a className="text-button" href={`/admin/generated-packs/${pack.id}`}>
                        {pack.title}
                      </a>
                    </td>
                    <td>{pack.topicText}</td>
                    <td>
                      <time dateTime={pack.generatedAt}>{formatDateTime(pack.generatedAt)}</time>
                    </td>
                    <td>{pack.evidence.length} 项内库资产</td>
                    <td>
                      {item
                        ? `${item.feedback.label}${
                            item.feedback.score !== null ? `（${item.feedback.score}/5）` : ""
                          }${item.soldCount > 0 ? ` · ${formatFen(item.revenueFen)}` : ""}`
                        : "—"}
                    </td>
                    <td>
                      <a className="text-button" href={`/admin/generated-packs/${pack.id}`}>
                        打开
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" className="og-panel-refresh" onClick={onChanged}>
        刷新生成列表
      </button>
    </div>
  );
}

export function PacksExternalSection({
  data,
  canWrite,
  onChanged,
}: {
  data: PacksPanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const promoted = data.packs.filter((pack) => pack.objectId);
  const notPromoted = data.packs.filter((pack) => !pack.objectId);

  return (
    <div className="og-panel-table">
      <PanelNote>
        已入库 {promoted.length} 份，未入库 {notPromoted.length} 份。
        人工点「存进知识库」才入库；入库后不打分、不送六维评估。
      </PanelNote>

      {promoted.length === 0 ? (
        <Empty
          title="还没有存进知识库的生成物"
          hint="在下面未入库列表里点「存进知识库」，之后这里会出现外库资产入口。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">标题</th>
                <th scope="col">来源需求</th>
                <th scope="col">入库时间</th>
                <th scope="col">外库资产</th>
              </tr>
            </thead>
            <tbody>
              {promoted.map((pack) => (
                <tr key={pack.id}>
                  <td>{pack.title}</td>
                  <td>{pack.topicText}</td>
                  <td>
                    <time dateTime={pack.generatedAt}>{formatDateTime(pack.generatedAt)}</time>
                  </td>
                  <td>
                    <a className="text-button" href={`/admin/objects/${pack.objectId}`}>
                      打开这条资产
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {notPromoted.length > 0 ? (
        <>
          <h3 className="og-panel-subhead">未入库的生成物</h3>
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">标题</th>
                  <th scope="col">来源需求</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {notPromoted.map((pack) => (
                  <tr key={pack.id}>
                    <td>{pack.title}</td>
                    <td>{pack.topicText}</td>
                    <td>
                      {canWrite ? (
                        <PromotePackButton
                          packId={pack.id}
                          promotedObjectId={null}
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
        </>
      ) : null}
    </div>
  );
}
