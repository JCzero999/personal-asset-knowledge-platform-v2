import type { AppDatabase } from "@/server/db/client";
import {
  defaultAlertHistoryFile,
  defaultOpsStatusFile,
  latestCommentSync,
  latestFeedbackRun,
  latestLoginStatuses,
  listCollections,
  listEpisodeSources,
  listFeedbackInsights,
  listMetricCollectRuns,
  listMetricsWindow,
  listPendingWechatCopies,
  listPublishableAssets,
  listRecentAssetPublishes,
  mediaOverview,
  metricReminder,
  readAlertHistory,
  readOpsStatus,
} from "@/modules/media";
import {
  listLocalRecordingMaterials,
  listStructureRuns,
  listStructureSamples,
  listStructureTemplates,
  readStructureSettings,
  structureSampleBatchCounts,
} from "@/modules/structure";
import {
  listVideoJobs,
  listVideoSources,
  listVideoTemplateUsageStats,
} from "@/modules/video";

import type { MediaPanelData } from "@/lib/media-panel-data";

/**
 * 组装河系抽屉需要的全部数据（ADR-115）。
 *
 * 与 `/admin/media` 页面使用同一批服务函数，不查询新的表、不改变任何规则；
 * 只把页面已经渲染的数据打包成 JSON。运营状态 / 告警来自本机文件，读不到
 * 时返回空值，不让整个抽屉失败。
 */
export async function buildMediaPanelData(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): Promise<MediaPanelData> {
  const overview = mediaOverview(db, ownerSub, now);
  const sources = await listEpisodeSources(db, ownerSub);
  const publishableAssets = await listPublishableAssets(db, ownerSub, { limit: 30 });
  const recentAssetPublishes = listRecentAssetPublishes(db, ownerSub, 12);
  const collections = listCollections(db, ownerSub);
  const today = overview.today.date;
  const reminder = metricReminder(db, ownerSub, today);
  const feedbackRun = latestFeedbackRun(db, ownerSub);
  const feedbackInsights = feedbackRun ? listFeedbackInsights(db, feedbackRun.id) : [];
  const videoTemplateUsage = listVideoTemplateUsageStats(db, ownerSub);

  let ops = null;
  let opsAlerts: ReturnType<typeof readAlertHistory> = [];
  try {
    ops = readOpsStatus(defaultOpsStatusFile());
    opsAlerts = readAlertHistory(defaultAlertHistoryFile(), 8);
  } catch {
    // 本机状态文件缺失 / 不可读：抽屉里如实显示「还没有结果」。
  }

  return {
    overview,
    sources: {
      packs: sources.packs.map((item) => ({ id: item.id, title: item.title })),
      assets: sources.assets.map((item) => ({ id: item.id, title: item.title })),
    },
    publishableAssets,
    recentAssetPublishes,
    collections,
    ops,
    opsAlerts,
    reminder,
    commentSync: latestCommentSync(db, ownerSub),
    pendingPublish: listPendingWechatCopies(db, ownerSub),
    metricsWindow: listMetricsWindow(db, ownerSub, { today, days: 7 }),
    metricCollectRuns: listMetricCollectRuns(db, ownerSub, 12),
    feedbackRun,
    feedbackInsights,
    structureSettings: readStructureSettings(db),
    structureSamples: listStructureSamples(db, ownerSub, "all", { limit: 50 }),
    structureTemplates: listStructureTemplates(db, ownerSub),
    structureRuns: listStructureRuns(db, ownerSub, 12),
    sampleBatchCounts: structureSampleBatchCounts(db, ownerSub),
    videoTemplateUsage,
    recordingMaterials: listLocalRecordingMaterials(db, ownerSub, 20),
    videoJobs: listVideoJobs(db, ownerSub, 50),
    videoSources: listVideoSources(db, ownerSub),
    loginStatuses: latestLoginStatuses(db, ownerSub),
  };
}
