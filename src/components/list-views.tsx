"use client";

import Link from "next/link";

import { AiNewsApproveButton } from "./ai-news-controls";
import { CaptureConvertButton } from "./capture-controls";
import { DemandReviewButtons } from "./demand-topic-controls";
import { FilterableList, type FilterableRow } from "./filter-cloud";
import { GeneratePackButton, PromotePackButton } from "./generated-pack-actions";
import { RadarCandidateActions } from "./radar-controls";
import { formatFen } from "@/lib/commerce";
import { contentItemExcerpt, type ContentFetchRunView, type ContentItemView } from "@/lib/content-capture";
import { formatDateTime } from "@/lib/content-format";
import {
  DEMAND_CHANNEL_LABEL,
  DEMAND_STATUS_LABEL,
  type DemandTopicView,
} from "@/lib/demand-topic";
import { aiNewsHeatLabel, type AiNewsItemView } from "@/lib/ai-news";
import { RADAR_PLATFORM_LABEL, type RadarCandidateView, type RadarRunView } from "@/lib/radar";
import type { DeliveryOverview, OrderAttributionItem } from "@/modules/delivery";
import type { GeneratedPackView, PackSalesFeedback } from "@/modules/studio";

/**
 * 运营列表的统一「标题优先」行（item 68）。
 *
 * 列表页与河系抽屉共用这些组件：同一个数据形状、同一套词云筛选与操作。
 * 这里只做展示映射，写操作仍由原有控件执行。
 */

type DeliveryChannel = DeliveryOverview["channels"][number];
type DeliveryMedium = DeliveryOverview["mediums"][number];
type BusinessDay = DeliveryOverview["analysis"]["daily"][number];

const CAPABILITY_LABEL: Record<string, string> = {
  listing: "自动上架",
  "auto-delivery": "自动发货",
  "order-sync": "订单回写",
  "manual-delivery": "人工发货",
};

const CHANNEL_STATE_LABEL = {
  active: "在用",
  planned: "计划中",
  paused: "暂停",
} as const;

const ATTRIBUTION_STATUS_LABEL = {
  attributed: "已归因",
  pending: "待确认",
  unmatched: "未匹配",
  manual: "手工记账",
} as const;

function attributionDetail(item: OrderAttributionItem): string {
  if (item.status === "attributed") return item.listingTitle ?? "已关联 listing";
  if (item.status === "manual") return "手工记账，没有订单商品信息";
  if (item.reason === "ready_to_backfill") {
    return `可回填：${item.candidates[0]?.title ?? "—"}（运行 npm run delivery:map-orders -- --apply）`;
  }
  if (item.reason === "multiple_candidates") {
    return `命中多条：${item.candidates.map((candidate) => candidate.title).join(" / ")}`;
  }
  if (item.reason === "low_confidence") {
    return `低置信候选：${item.candidates.map((candidate) => candidate.title).join(" / ")}`;
  }
  if (item.reason === "no_title") return "订单没有商品标题";
  return "没有匹配的 listing";
}

function groupByStatus<T>(items: T[], statusOf: (item: T) => string): (item: T) => string {
  const statuses = new Set(items.map(statusOf));
  return (item) => (statuses.size > 1 ? statusOf(item) : "");
}

function emptyBlock(title: string, hint: string) {
  return (
    <div className="empty-state">
      <div className="empty-copy">
        <strong>{title}</strong>
        <p>{hint}</p>
      </div>
    </div>
  );
}

export function DemandTopicsFilterList({
  items,
  canWrite,
  onChanged,
  emptyTitle = "还没有需求主题",
  emptyHint = "自己补一条，或等每天的收集任务；新题目都会先出现在待审核。",
  filterLabel = "按来源与题目筛选",
}: {
  items: DemandTopicView[];
  canWrite: boolean;
  onChanged?: () => void;
  emptyTitle?: string;
  emptyHint?: string;
  filterLabel?: string;
}) {
  const groupOf = groupByStatus(items, (item) => DEMAND_STATUS_LABEL[item.status]);
  const rows: FilterableRow[] = items.map((item) => ({
    id: item.id,
    titleText: item.topicText,
    title: item.topicText,
    tags: [DEMAND_CHANNEL_LABEL[item.channel], DEMAND_STATUS_LABEL[item.status]],
    group: groupOf(item),
    meta: [
      { label: "来源", value: DEMAND_CHANNEL_LABEL[item.channel], tone: "source" },
      { label: "收集", value: formatDateTime(item.collectedAt), tone: "time" },
      { label: "状态", value: DEMAND_STATUS_LABEL[item.status], tone: "status" },
      ...(item.reviewedAt
        ? [{ label: "审核", value: formatDateTime(item.reviewedAt), tone: "time" as const }]
        : []),
    ],
    detail:
      item.sourceUrl || item.sourceTopicId || item.reviewedBy ? (
        <div className="filter-list-detail-stack">
          {item.sourceUrl ? (
            <p>
              公开链接：
              <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                {item.sourceUrl}
              </a>
            </p>
          ) : null}
          {item.sourceTopicId ? <p>来源编号：{item.sourceTopicId}</p> : null}
          {item.reviewedBy ? <p>审核人：{item.reviewedBy}</p> : null}
        </div>
      ) : undefined,
    actions: canWrite ? (
      item.status === "pending" ? (
        <DemandReviewButtons id={item.id} onChanged={onChanged} />
      ) : item.status === "approved" ? (
        <Link className="text-button" href="/admin/generated-packs#pack-approved">
          去生成知识包
        </Link>
      ) : (
        <span className="field-note">已拒绝</span>
      )
    ) : undefined,
  }));

  return (
    <FilterableList
      rows={rows}
      label={filterLabel}
      empty={emptyBlock(emptyTitle, emptyHint)}
    />
  );
}

export function RadarCandidatesFilterList({
  items,
  canWrite,
  onChanged,
}: {
  items: RadarCandidateView[];
  canWrite: boolean;
  onChanged?: () => void;
}) {
  const rows: FilterableRow[] = items.map((item) => {
    const signalText = Object.entries(item.signals)
      .map(([key, value]) => `${key} ${value}`)
      .join(" · ");
    return {
      id: item.id,
      titleText: item.title,
      title: (
        <a href={item.url} target="_blank" rel="noreferrer">
          {item.title}
        </a>
      ),
      text: [item.summary, signalText, RADAR_PLATFORM_LABEL[item.platform]].join(" "),
      tags: [RADAR_PLATFORM_LABEL[item.platform], ...Object.keys(item.signals)],
      meta: [
        { label: "来源", value: RADAR_PLATFORM_LABEL[item.platform], tone: "source" },
        { label: "首见", value: formatDateTime(item.firstSeenAt), tone: "time" },
      ],
      detail:
        item.summary && item.summary !== item.title ? (
          <div className="filter-list-detail-stack">
            <p>{item.summary}</p>
            {signalText ? <p>列表信号：{signalText}</p> : null}
          </div>
        ) : signalText ? (
          <p>列表信号：{signalText}</p>
        ) : undefined,
      actions: canWrite ? (
        <RadarCandidateActions id={item.id} onChanged={onChanged} />
      ) : undefined,
    };
  });

  return (
    <FilterableList
      rows={rows}
      label="按平台与信号筛选"
      empty={emptyBlock(
        "没有待审核的选题候选",
        "打开雷达后等每日采集，或在「关键词设置」里调整关键词后立即采集。",
      )}
    />
  );
}

export function RadarRunsFilterList({ runs }: { runs: RadarRunView[] }) {
  const statusLabel = (status: RadarRunView["status"]) =>
    status === "ok" ? "成功" : status === "skipped" ? "跳过" : "失败";
  const rows: FilterableRow[] = runs.map((run) => ({
    id: run.id,
    titleText: `${RADAR_PLATFORM_LABEL[run.platform]} · ${statusLabel(run.status)}`,
    title: `${RADAR_PLATFORM_LABEL[run.platform]} · ${statusLabel(run.status)}`,
    text: run.reason ?? "",
    tags: [RADAR_PLATFORM_LABEL[run.platform], statusLabel(run.status)],
    meta: [
      { label: "时间", value: formatDateTime(run.finishedAt), tone: "time" },
      { label: "来源", value: RADAR_PLATFORM_LABEL[run.platform], tone: "source" },
      { label: "结果", value: statusLabel(run.status), tone: "status" },
      {
        label: "读到 / 过滤 / 新增 / 重复",
        value: `${run.candidatesFound} / ${run.filtered} / ${run.inserted} / ${run.duplicates}`,
      },
    ],
    detail: run.reason ? <p>{run.reason}</p> : undefined,
  }));

  return (
    <FilterableList
      rows={rows}
      label="按平台与结果筛选采集记录"
      empty={emptyBlock("还没有采集记录", "打开雷达后等每日采集，或点「立即采集」。")}
    />
  );
}

export function AiNewsFilterList({
  items,
  canWrite,
  onChanged,
  showApprove = false,
  filterLabel = "按分类、来源与标题筛选",
}: {
  items: AiNewsItemView[];
  canWrite: boolean;
  onChanged?: () => void;
  showApprove?: boolean;
  filterLabel?: string;
}) {
  const rows: FilterableRow[] = items.map((item) => ({
    id: item.id,
    titleText: item.title,
    title: (
      <a href={item.url} target="_blank" rel="noreferrer">
        {item.title}
      </a>
    ),
    text: [item.summary, item.sourceName ?? "", item.categoryLabel].join(" "),
    tags: [
      item.categoryLabel,
      item.sourceName ?? "",
      item.isSelected ? "精选" : "",
      item.isHot || item.hotRank !== null ? "热榜" : "",
    ].filter(Boolean),
    meta: [
      { label: "来源", value: item.sourceName ?? "—", tone: "source" },
      {
        label: "分类",
        value: `${item.categoryLabel}${item.categoryInferred ? "（推断）" : ""}`,
        tone: "tag",
      },
      { label: "时间", value: formatDateTime(item.occurredAt), tone: "time" },
      { label: "热度", value: aiNewsHeatLabel(item), tone: "default" },
    ],
    detail: item.summary ? <p>{item.summary}</p> : undefined,
    actions:
      showApprove && canWrite ? <AiNewsApproveButton id={item.id} onChanged={onChanged} /> : undefined,
  }));

  return (
    <FilterableList
      rows={rows}
      label={filterLabel}
      empty={emptyBlock(
        "还没有抓取到条目",
        "到点会自动抓一次；也可以点「立即刷新」。接口失败只记原因，不会写假条目。",
      )}
    />
  );
}

export function CaptureItemsFilterList({
  items,
  canWrite,
  onChanged,
}: {
  items: ContentItemView[];
  canWrite: boolean;
  onChanged?: () => void;
}) {
  const rows: FilterableRow[] = items.map((item) => ({
    id: item.id,
    titleText: item.title,
    title: (
      <a href={item.url} target="_blank" rel="noreferrer">
        {item.title}
      </a>
    ),
    text: [item.author ?? "", item.summary, item.category ?? "", ...(item.tags ?? [])].join(" "),
    tags: [item.platformLabel, item.sourceLabel, item.statusLabel, ...(item.tags ?? [])],
    meta: [
      { label: "平台", value: item.platformLabel, tone: "source" },
      { label: "来源", value: item.sourceLabel, tone: "default" },
      { label: "抓取", value: formatDateTime(item.fetchedAt), tone: "time" },
      { label: "状态", value: item.statusLabel, tone: "status" },
    ],
    detail:
      item.author || item.via || item.failReason || contentItemExcerpt(item) ? (
        <div className="filter-list-detail-stack">
          {item.author ? <p>作者：{item.author}</p> : null}
          {item.via === "ego" ? <p>抓取通道：本机 ego 浏览器</p> : null}
          <p>{contentItemExcerpt(item) || "（没有摘要）"}</p>
          {item.failReason ? <p className="form-error">失败原因：{item.failReason}</p> : null}
        </div>
      ) : undefined,
    actions: canWrite ? (
      <CaptureConvertButton id={item.id} disabled={item.status === "draft"} onChanged={onChanged} />
    ) : undefined,
  }));

  return (
    <FilterableList
      rows={rows}
      label="按平台、来源与标签筛选"
      empty={emptyBlock(
        "还没有抓取到内容",
        "可以粘贴一篇公众号文章或 B站视频链接试试。平台不可用时会写明原因，不会写假条目。",
      )}
    />
  );
}

export function CaptureRunsFilterList({ runs }: { runs: ContentFetchRunView[] }) {
  const rows: FilterableRow[] = runs.map((run) => ({
    id: run.id,
    titleText: `${run.platformLabel} · ${run.mode === "keyword" ? run.keyword ?? "关键词" : "链接"}`,
    title: `${run.platformLabel} · ${run.mode === "keyword" ? run.keyword ?? "关键词" : "链接"}`,
    text: run.reason ?? "",
    tags: [run.platformLabel, run.statusLabel, run.mode === "keyword" ? "关键词" : "链接"],
    meta: [
      { label: "时间", value: formatDateTime(run.startedAt), tone: "time" },
      { label: "结果", value: run.statusLabel, tone: "status" },
      { label: "条数", value: `抓 ${run.fetched} / 新增 ${run.inserted} / 重复 ${run.duplicates}` },
    ],
    detail: run.reason ? <p>{run.reason}</p> : undefined,
  }));

  return (
    <FilterableList
      rows={rows}
      label="按平台与结果筛选"
      empty={emptyBlock("还没有抓取记录", "手动抓一次或等到每日调度时间后，这里会出现记录。")}
    />
  );
}

export function PacksApprovedFilterList({
  items,
  canWrite,
}: {
  items: DemandTopicView[];
  canWrite: boolean;
}) {
  const rows: FilterableRow[] = items.map((item) => ({
    id: item.id,
    titleText: item.topicText,
    title: (
      <>
        {item.topicText}
        {item.sourceUrl ? (
          <>
            {" "}
            <a className="text-button" href={item.sourceUrl} target="_blank" rel="noreferrer">
              公开链接
            </a>
          </>
        ) : null}
      </>
    ),
    text: [DEMAND_CHANNEL_LABEL[item.channel], item.topicText].join(" "),
    tags: [DEMAND_CHANNEL_LABEL[item.channel], "已通过"],
    meta: [
      { label: "来源", value: DEMAND_CHANNEL_LABEL[item.channel], tone: "source" },
      { label: "收集", value: formatDateTime(item.collectedAt), tone: "time" },
      { label: "状态", value: DEMAND_STATUS_LABEL[item.status], tone: "status" },
    ],
    actions: canWrite ? (
      <GeneratePackButton demandTopicId={item.id} />
    ) : (
      <span className="field-note">只读</span>
    ),
  }));

  return (
    <FilterableList
      rows={rows}
      label="按来源与题目筛选"
      empty={emptyBlock(
        "还没有已通过的需求主题",
        "先到需求主题页补一条或审核候选，通过后回到这里生成知识包。",
      )}
    />
  );
}

export function PacksListFilterList({
  packs,
  feedback,
  onChanged,
}: {
  packs: GeneratedPackView[];
  feedback: PackSalesFeedback[];
  onChanged?: () => void;
}) {
  const feedbackMap = new Map(feedback.map((item) => [item.packId, item]));
  const rows: FilterableRow[] = packs.map((pack) => {
    const item = feedbackMap.get(pack.id);
    return {
      id: pack.id,
      titleText: pack.title,
      title: (
        <>
          <span className="meta-chip">生成内容</span>{" "}
          <Link href={`/admin/generated-packs/${pack.id}`}>{pack.title}</Link>
        </>
      ),
      text: [pack.topicText, pack.summary, pack.model].join(" "),
      tags: [pack.model, pack.generatedBy === "auto-assembly" ? "自动装配" : "手动生成"],
      meta: [
        { label: "来源需求", value: pack.topicText, tone: "default" },
        { label: "模型", value: <code className="admin-sub">{pack.model}</code> },
        { label: "生成", value: formatDateTime(pack.generatedAt), tone: "time" },
        { label: "依据", value: `${pack.evidence.length} 项内库资产` },
        {
          label: "销售反馈",
          value: item
            ? `${item.feedback.label}${item.feedback.score !== null ? `（${item.feedback.score}/5）` : ""}${
                item.soldCount > 0 ? ` · ${formatFen(item.revenueFen)}` : ""
              }`
            : "—",
          tone: "status",
        },
      ],
      detail: pack.summary ? <p>{pack.summary}</p> : undefined,
      actions: (
        <>
          <Link className="text-button" href={`/admin/generated-packs/${pack.id}`}>
            打开
          </Link>
          {pack.objectId ? null : <PromotePackButton packId={pack.id} promotedObjectId={null} onChanged={onChanged} />}
        </>
      ),
    };
  });

  return (
    <FilterableList
      rows={rows}
      label="按题目、模型与状态筛选"
      empty={emptyBlock(
        "还没有生成的知识包",
        "到「可生成题目」里点「生成知识包」；生成物会出现在这里。",
      )}
    />
  );
}

export function DeliveryOrdersFilterList({ items }: { items: OrderAttributionItem[] }) {
  const groupOf = groupByStatus(items, (item) => ATTRIBUTION_STATUS_LABEL[item.status]);
  const rows: FilterableRow[] = items.map((item) => ({
    id: item.entryId,
    titleText: item.title || "无商品标题",
    title: item.title || "无商品标题",
    text: [item.externalOrderId ?? "", item.entryDate, attributionDetail(item)].join(" "),
    tags: [ATTRIBUTION_STATUS_LABEL[item.status], item.entryDate.slice(0, 7)],
    group: groupOf(item),
    meta: [
      { label: "日期", value: item.entryDate, tone: "time" },
      { label: "金额", value: formatFen(item.amountFen) },
      { label: "归因", value: ATTRIBUTION_STATUS_LABEL[item.status], tone: "status" },
    ],
    detail: (
      <div className="filter-list-detail-stack">
        <p>订单号：{item.externalOrderId ?? "—"}</p>
        <p>{attributionDetail(item)}</p>
      </div>
    ),
  }));

  return (
    <FilterableList
      rows={rows}
      label="按归因状态与商品筛选"
      empty={emptyBlock(
        "还没有同步订单",
        "本机工具同步成交订单后，或点「同步订单」，这里会显示已归因 / 待确认 / 未匹配。",
      )}
    />
  );
}

export function DeliveryChannelsFilterList({
  channels,
  mediums,
}: {
  channels: readonly DeliveryChannel[];
  mediums: readonly DeliveryMedium[];
}) {
  const mediumName = new Map(mediums.map((item) => [item.id, item.name]));
  const rows: FilterableRow[] = channels.map((item) => ({
    id: item.id,
    titleText: item.name,
    title: item.name,
    text: [
      ...item.capabilities.map((key) => CAPABILITY_LABEL[key] ?? key),
      item.operator,
      item.note,
    ].join(" "),
    tags: [CHANNEL_STATE_LABEL[item.state], ...item.capabilities.map((key) => CAPABILITY_LABEL[key] ?? key)],
    meta: [
      { label: "状态", value: CHANNEL_STATE_LABEL[item.state], tone: "status" },
      { label: "执行", value: item.operator, tone: "source" },
    ],
    detail: (
      <div className="filter-list-detail-stack">
        <p>能做什么：{item.capabilities.map((key) => CAPABILITY_LABEL[key] ?? key).join(" / ")}</p>
        <p>交付方式：{item.mediums.map((id) => mediumName.get(id) ?? id).join(" / ")}</p>
        <p>{item.note}</p>
      </div>
    ),
  }));

  return <FilterableList rows={rows} label="按状态与能力筛选" />;
}

export function DeliveryMediumsFilterList({ mediums }: { mediums: readonly DeliveryMedium[] }) {
  const rows: FilterableRow[] = mediums.map((item) => ({
    id: item.id,
    titleText: item.name,
    title: item.name,
    text: item.note,
    tags: [
      CHANNEL_STATE_LABEL[item.state],
      item.kind === "link" ? "链接" : item.kind === "text" ? "文字" : "邮件",
    ],
    meta: [
      {
        label: "类型",
        value: item.kind === "link" ? "链接" : item.kind === "text" ? "文字" : "邮件",
        tone: "tag",
      },
      { label: "状态", value: CHANNEL_STATE_LABEL[item.state], tone: "status" },
    ],
    detail: <p>{item.note}</p>,
  }));

  return <FilterableList rows={rows} label="按类型与状态筛选" />;
}

export function DeliveryDailyFilterList({ days }: { days: readonly BusinessDay[] }) {
  const rows: FilterableRow[] = [...days].reverse().map((day) => ({
    id: day.date,
    titleText: day.date,
    title: day.date,
    text: day.date,
    tags: [day.date.slice(0, 7), day.revenueFen > 0 ? "有收入" : "", day.costFen > 0 ? "有开支" : ""]
      .filter(Boolean),
    meta: [
      { label: "收入", value: day.revenueFen > 0 ? formatFen(day.revenueFen) : "—" },
      { label: "开支", value: day.costFen > 0 ? formatFen(day.costFen) : "—" },
      {
        label: "净额",
        value: day.revenueFen === 0 && day.costFen === 0 ? "—" : formatFen(day.netFen),
        tone: "status",
      },
    ],
  }));

  return <FilterableList rows={rows} label="按月份与收支筛选" />;
}
