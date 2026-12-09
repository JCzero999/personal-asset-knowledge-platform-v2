/**
 * 抽屉面板的数据形状（ADR-120）。
 *
 * 这里只有类型。面板通过 `GET /api/admin/operations/panel?node=<节点>`
 * 拿到与列表视图同一批服务层数据；客户端只负责展示与复用现有交互组件，
 * 不重新实现业务规则。
 */
import type { AiNewsListResult } from "@/lib/ai-news";
import type {
  CapturePlatform,
  CapturePlatformPolicy,
  ContentFetchRunView,
  ContentFetchSummary,
  ContentItemView,
} from "@/lib/content-capture";
import type {
  DemandTopicCounts,
  DemandTopicView,
} from "@/lib/demand-topic";
import type { KeywordCloudView } from "@/lib/keyword-cloud";
import type {
  RadarCandidateCounts,
  RadarCandidateView,
  RadarRunView,
  RadarSettingsView,
} from "@/lib/radar";
import type {
  DeliveryOverview,
  ListingAssetOverview,
  OrderAttributionOverview,
} from "@/modules/delivery";
import type { CostDashboardView } from "@/modules/model-cost";
import type { GeneratedPackView, PackSalesFeedback } from "@/modules/studio";

export interface DemandPanelData {
  queue: { items: DemandTopicView[]; counts: DemandTopicCounts };
  keywordCloud: KeywordCloudView;
  radar: {
    settings: RadarSettingsView;
    counts: RadarCandidateCounts;
    candidates: RadarCandidateView[];
    runs: RadarRunView[];
    lastRun: string | null;
    collectTrigger: string;
  };
  collect: {
    autoOn: boolean;
    trigger: string;
    lastRun: string | null;
    reportText: string | null;
  };
}

export interface AiNewsPanelData {
  list: AiNewsListResult;
  trigger: string;
}

export interface CapturePanelData {
  items: ContentItemView[];
  summary: ContentFetchSummary;
  runs: ContentFetchRunView[];
  platforms: Record<CapturePlatform, CapturePlatformPolicy>;
  trigger: string;
}

export interface PacksPanelData {
  approved: { items: DemandTopicView[]; counts: DemandTopicCounts };
  packs: GeneratedPackView[];
  feedback: PackSalesFeedback[];
}

export interface DeliveryPanelData {
  overview: DeliveryOverview;
  attribution: OrderAttributionOverview;
  listingAssets: ListingAssetOverview;
  costs: CostDashboardView;
}

export type OperationPanelData =
  | { node: "demand"; data: DemandPanelData }
  | { node: "ai-news"; data: AiNewsPanelData }
  | { node: "capture"; data: CapturePanelData }
  | { node: "packs"; data: PacksPanelData }
  | { node: "delivery"; data: DeliveryPanelData };
