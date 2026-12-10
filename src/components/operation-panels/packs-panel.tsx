"use client";

import { formatDateTime } from "@/lib/content-format";
import type { PacksPanelData } from "@/lib/operation-panel-data";

import { FilterableList, type FilterableRow } from "../filter-cloud";
import { PromotePackButton } from "../generated-pack-actions";
import { PacksApprovedFilterList, PacksListFilterList } from "../list-views";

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

function emptyBlock(title: string, hint: string) {
  return <Empty title={title} hint={hint} />;
}

export function PacksApprovedSection({
  data,
  canWrite,
}: {
  data: PacksPanelData;
  canWrite: boolean;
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
        <PacksApprovedFilterList
          items={approved.items}
          canWrite={canWrite}
        />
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
        <PacksListFilterList
          packs={data.packs}
          feedback={data.feedback}
          onChanged={onChanged}
        />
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
  const rows: FilterableRow[] = data.packs.map((pack) => ({
    id: pack.id,
    titleText: pack.title,
    title: pack.title,
    text: [pack.topicText, pack.summary, pack.model].join(" "),
    tags: [pack.objectId ? "已入库" : "未入库", pack.model],
    group: pack.objectId ? "已入库" : "未入库",
    meta: [
      { label: "来源需求", value: pack.topicText },
      { label: "生成", value: formatDateTime(pack.generatedAt), tone: "time" },
      {
        label: "状态",
        value: pack.objectId ? "已入库" : "未入库",
        tone: "status",
      },
    ],
    actions: pack.objectId ? (
      <a className="text-button" href={`/admin/objects/${pack.objectId}`}>
        打开这条资产
      </a>
    ) : canWrite ? (
      <PromotePackButton packId={pack.id} promotedObjectId={null} onChanged={onChanged} />
    ) : (
      <span className="field-note">只读</span>
    ),
  }));

  return (
    <div className="og-panel-table">
      <PanelNote>
        已入库 {promoted.length} 份，未入库 {notPromoted.length} 份。
        人工点「存进知识库」才入库；入库后不打分、不送六维评估。
      </PanelNote>
      {data.packs.length === 0 ? (
        <Empty
          title="还没有存进知识库的生成物"
          hint="在未入库列表里点「存进知识库」，之后这里会出现外库资产入口。"
        />
      ) : (
        <FilterableList
          rows={rows}
          label="按入库状态、模型与标题筛选"
          empty={emptyBlock("还没有生成物", "先到「可生成题目」里生成知识包。")}
        />
      )}
    </div>
  );
}
