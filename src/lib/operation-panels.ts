/**
 * 运营河系「卫星 → 功能面板」总注册表（ADR-120）。
 *
 * ADR-115 只给自媒体运营的 12 颗卫星接了面板；其余五个节点仍是只读摘要。
 * 这里把同样的做法扩展到需求主题 / AI 热点 / 内容抓取 / 生成知识包 /
 * 交付与经营：每颗卫星的 `panel` 就是本文件里的一个 id，抽屉按 id 渲染
 * 列表视图里对应的功能区块。
 *
 * 本文件只放 id、标题、所属节点与深链，不引用任何业务实现。
 * 面板数据由 `GET /api/admin/operations/panel?node=<节点>` 复用现有服务组装，
 * 写操作仍走列表页原有的接口与校验。
 */

export const OPERATION_PANEL_NODES = [
  "demand",
  "ai-news",
  "capture",
  "packs",
  "delivery",
] as const;

export type OperationPanelNode = (typeof OPERATION_PANEL_NODES)[number];

export const OPERATION_PANEL_IDS = [
  "demand-pending",
  "demand-history",
  "radar-candidates",
  "radar-keywords",
  "keyword-cloud",
  "keyword-refresh",
  "demand-collect",
  "demand-manual",
  "ai-news-featured",
  "ai-news-hot",
  "ai-news-candidates",
  "ai-news-refresh",
  "capture-items",
  "capture-wechat",
  "capture-runs",
  "packs-approved",
  "packs-list",
  "packs-external",
  "delivery-overview",
  "delivery-daily",
  "delivery-orders",
  "delivery-listing-assets",
  "delivery-operating-costs",
  "cost-balance",
  "cost-today",
  "cost-seven-day",
] as const;

export type OperationPanelId = (typeof OPERATION_PANEL_IDS)[number];

export interface OperationPanelMeta {
  id: OperationPanelId;
  label: string;
  node: OperationPanelNode;
  /** 列表视图里的深链，用作抽屉的兜底链接。 */
  href: string;
}

export const OPERATION_PANEL_META: Record<OperationPanelId, OperationPanelMeta> = {
  "demand-pending": {
    id: "demand-pending",
    label: "待审核",
    node: "demand",
    href: "/admin/demand-topics#demand-queue",
  },
  "demand-history": {
    id: "demand-history",
    label: "审核记录",
    node: "demand",
    href: "/admin/demand-topics#demand-queue",
  },
  "radar-candidates": {
    id: "radar-candidates",
    label: "待审候选",
    node: "demand",
    href: "/admin/demand-topics#demand-radar",
  },
  "radar-keywords": {
    id: "radar-keywords",
    label: "关键词设置",
    node: "demand",
    href: "/admin/demand-topics#demand-radar",
  },
  "keyword-cloud": {
    id: "keyword-cloud",
    label: "领域词云",
    node: "demand",
    href: "/admin/demand-topics#demand-keyword-cloud",
  },
  "keyword-refresh": {
    id: "keyword-refresh",
    label: "刷新快照",
    node: "demand",
    href: "/admin/demand-topics#demand-keyword-cloud",
  },
  "demand-collect": {
    id: "demand-collect",
    label: "每日收集",
    node: "demand",
    href: "/admin/demand-topics#demand-collect",
  },
  "demand-manual": {
    id: "demand-manual",
    label: "自己补一条",
    node: "demand",
    href: "/admin/demand-topics#demand-form",
  },
  "ai-news-featured": {
    id: "ai-news-featured",
    label: "今日精选",
    node: "ai-news",
    href: "/admin/ai-news#ai-news-list",
  },
  "ai-news-hot": {
    id: "ai-news-hot",
    label: "分类热榜",
    node: "ai-news",
    href: "/admin/ai-news#ai-news-list",
  },
  "ai-news-candidates": {
    id: "ai-news-candidates",
    label: "候选转需求",
    node: "ai-news",
    href: "/admin/demand-topics#demand-ai-news",
  },
  "ai-news-refresh": {
    id: "ai-news-refresh",
    label: "立即刷新",
    node: "ai-news",
    href: "/admin/ai-news#ai-news-list",
  },
  "capture-items": {
    id: "capture-items",
    label: "待处理素材",
    node: "capture",
    href: "/admin/capture#capture-list",
  },
  "capture-wechat": {
    id: "capture-wechat",
    label: "粘贴公众号链接",
    node: "capture",
    href: "/admin/capture#capture-wechat",
  },
  "capture-runs": {
    id: "capture-runs",
    label: "抓取记录",
    node: "capture",
    href: "/admin/capture#capture-runs",
  },
  "packs-approved": {
    id: "packs-approved",
    label: "可生成题目",
    node: "packs",
    href: "/admin/generated-packs#pack-approved",
  },
  "packs-list": {
    id: "packs-list",
    label: "生成列表",
    node: "packs",
    href: "/admin/generated-packs#pack-list",
  },
  "packs-external": {
    id: "packs-external",
    label: "外库资产",
    node: "packs",
    href: "/workspace?type=asset&library=external&view=list",
  },
  "delivery-overview": {
    id: "delivery-overview",
    label: "收支概览",
    node: "delivery",
    href: "/admin/delivery#delivery-overview",
  },
  "delivery-daily": {
    id: "delivery-daily",
    label: "每日收支",
    node: "delivery",
    href: "/admin/delivery#delivery-daily",
  },
  "delivery-orders": {
    id: "delivery-orders",
    label: "订单列表",
    node: "delivery",
    href: "/admin/delivery#delivery-orders",
  },
  "delivery-listing-assets": {
    id: "delivery-listing-assets",
    label: "关联关系",
    node: "delivery",
    href: "/admin/delivery#delivery-listing-assets",
  },
  "delivery-operating-costs": {
    id: "delivery-operating-costs",
    label: "开支记录",
    node: "delivery",
    href: "/admin/delivery#delivery-costs",
  },
  "cost-balance": {
    id: "cost-balance",
    label: "余额",
    node: "delivery",
    href: "/admin/delivery#delivery-model-cost",
  },
  "cost-today": {
    id: "cost-today",
    label: "今日消耗",
    node: "delivery",
    href: "/admin/delivery#delivery-model-cost",
  },
  "cost-seven-day": {
    id: "cost-seven-day",
    label: "近 7 天",
    node: "delivery",
    href: "/admin/delivery#delivery-model-cost",
  },
};

export function isOperationPanelId(
  value: string | null | undefined,
): value is OperationPanelId {
  return (
    typeof value === "string" &&
    (OPERATION_PANEL_IDS as readonly string[]).includes(value)
  );
}

export function isOperationPanelNode(
  value: string | null | undefined,
): value is OperationPanelNode {
  return (
    typeof value === "string" &&
    (OPERATION_PANEL_NODES as readonly string[]).includes(value)
  );
}

export function operationPanelNode(
  id: OperationPanelId,
): OperationPanelNode {
  return OPERATION_PANEL_META[id].node;
}
