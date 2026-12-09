/**
 * 抽屉面板的数据形状（ADR-115）。
 *
 * 这里只有类型：面板通过 `/api/admin/media/panel` 拿到与列表视图同一份
 * 服务层数据；客户端只负责展示与复用现有交互组件，不重新实现业务规则。
 */
import type {
  CollectionView,
  CommentSyncView,
  EpisodeWithCopies,
  FeedbackInsightView,
  FeedbackRunView,
  LoginStatusView,
  MediaOverview,
  MetricCollectRunView,
  MetricReminder,
  MetricWindowRow,
  OpsAlertView,
  OpsStatusView,
  PendingPublishItem,
  PublishableAsset,
  RecentAssetPublish,
} from "@/modules/media";
import type {
  StructureRunView,
  StructureSampleView,
  StructureSettingsView,
  StructureTemplateView,
} from "@/modules/structure";
import type {
  VideoJobView,
  VideoSourceOptions,
  VideoTemplateUsageStat,
} from "@/modules/video";

export interface MediaPanelSources {
  packs: { id: string; title: string }[];
  assets: { id: string; title: string }[];
}

export interface MediaPanelData {
  overview: MediaOverview;
  sources: MediaPanelSources;
  publishableAssets: PublishableAsset[];
  recentAssetPublishes: RecentAssetPublish[];
  collections: CollectionView[];
  ops: OpsStatusView | null;
  opsAlerts: OpsAlertView[];
  reminder: MetricReminder;
  commentSync: CommentSyncView | null;
  pendingPublish: PendingPublishItem[];
  metricsWindow: MetricWindowRow[];
  metricCollectRuns: MetricCollectRunView[];
  feedbackRun: FeedbackRunView | null;
  feedbackInsights: FeedbackInsightView[];
  structureSettings: StructureSettingsView;
  structureSamples: StructureSampleView[];
  structureTemplates: StructureTemplateView[];
  structureRuns: StructureRunView[];
  sampleBatchCounts: Record<string, number>;
  videoTemplateUsage: {
    byTemplate: Record<string, VideoTemplateUsageStat>;
    baseline: VideoTemplateUsageStat;
  };
  recordingMaterials: StructureSampleView[];
  videoJobs: VideoJobView[];
  videoSources: VideoSourceOptions;
  loginStatuses: LoginStatusView[];
}

/** 期列表在抽屉里最多展示的条数；与列表视图同样的数据，只是截断展示。 */
export type MediaPanelEpisode = EpisodeWithCopies;
