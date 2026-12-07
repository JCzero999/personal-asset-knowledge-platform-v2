import { localDateKey } from "@/lib/commerce";
import type { AppDatabase } from "@/server/db/client";
import {
  readAutoReviewSettings,
  type AutoReviewSettingsView,
} from "@/shared/contracts/demand-auto-review";

import {
  listCopies,
  prepareCopies,
  readPreparePlatforms,
  updateCopy,
  markCopyPublished,
  refreshEpisodeStatus,
  type CopyView,
  type MarkPublishedInput,
} from "./logic/copy-service";
import {
  createCollection,
  getCollectionOwned,
  listCollections,
  updateCollection,
  type CollectionView,
} from "./logic/collection-service";
import {
  createEpisode,
  getEpisode,
  listEpisodes,
  listEpisodeSources,
  stripGenerationMeta,
  updateEpisode,
  type EpisodeView,
} from "./logic/episode-service";
import {
  addLead,
  convertLeadToDemand,
  getLead,
  ignoreLead,
  importLeadText,
  importLeads,
  leadCounts,
  listLeads,
  type LeadImportAttempt,
  type LeadImportResult,
  type LeadView,
} from "./logic/lead-service";
import {
  collectOwnComments,
  commentBridgeFromEnv,
  CommentBridgeUnavailableError,
  HttpMediaCommentBridge,
  latestCommentSync,
  listCommentSyncs,
  COMMENT_BACKOFF_MS,
  COMMENT_MAX_COMMENTS,
  COMMENT_MAX_WORKS,
  type CommentCollectOutcome,
  type CommentCollectRequest,
  type CommentCollectResult,
  type CommentSyncStatus,
  type CommentSyncView,
  type MediaCommentBridge,
} from "./logic/comment-service";
import {
  listMetricsForEpisode,
  listMetricsWindow,
  listRecentMetrics,
  metricReminder,
  recordMetric,
  shiftDateKey,
  todayOperations,
  type MetricReminder,
  type MetricView,
  type MetricWindowRow,
  type PublishedWorkStatus,
  type TodayOperations,
} from "./logic/metrics-service";
import {
  defaultOpsStatusFile,
  parseOpsStatus,
  readOpsStatus,
  type OpsStatusView,
} from "./logic/ops-status";
import { activePlatforms, MEDIA_PLATFORMS, plannedPlatforms } from "./logic/platforms";
import {
  bridgeFromEnv,
  dispatchDueEpisodes,
  HttpMediaBridge,
  parsePublishMode,
  publishEpisode,
  PUBLISHING_STALE_MS,
  type MediaBridge,
  type PublishJob,
  type PublishOutcome,
  type PublishResult,
} from "./logic/publish-service";
import {
  publishedToday,
  readMediaSettings,
  saveMediaSettings,
  type MediaSettingsView,
} from "./logic/settings-service";
import {
  buildEpisodeVisuals,
  defaultVisualsRoot,
  generateEpisodeVisuals,
  replaceVisualPlaceholders,
  resolveChromePath,
  visualContentHash,
  visualFileExists,
  type EpisodeVisualGenerator,
  type VisualBuildResult,
  type VisualGenerateOptions,
} from "./logic/visuals";
import {
  extractDataPoints,
  extractFlowSteps,
  planVisuals,
  renderVisualHtml,
  visualHtmlProblems,
  type VisualContent,
} from "./logic/visual-templates";
import {
  MEDIA_LOOP_SYSTEM_SUB,
  resolveOwnerActor,
  runMediaTick,
  systemMediaActor,
} from "./logic/loop";

/**
 * 自媒体运营的公开入口（ADR-068）。
 *
 * 平台做中控：期、各平台文案、数据、线索、规则；发布交给本机桥接。
 * 其它模块不要进 `logic/`，从这里或 `@/shared/contracts` 取。
 */

export interface EpisodeWithCopies extends EpisodeView {
  copies: CopyView[];
}

export interface MediaOverview {
  settings: MediaSettingsView;
  autoReview: AutoReviewSettingsView;
  platforms: typeof MEDIA_PLATFORMS;
  activeCount: number;
  plannedCount: number;
  episodes: EpisodeWithCopies[];
  leads: LeadView[];
  leadCounts: ReturnType<typeof leadCounts>;
  today: TodayOperations;
}

export function mediaOverview(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): MediaOverview {
  const episodes = listEpisodes(db, ownerSub, 50).map((episode) => ({
    ...episode,
    copies: listCopies(db, episode.id),
  }));

  return {
    settings: readMediaSettings(db, ownerSub),
    autoReview: readAutoReviewSettings(db, ownerSub),
    platforms: MEDIA_PLATFORMS,
    activeCount: activePlatforms().length,
    plannedCount: plannedPlatforms().length,
    episodes,
    leads: listLeads(db, ownerSub, "pending"),
    leadCounts: leadCounts(db, ownerSub),
    today: todayOperations(db, ownerSub, localDateKey(now)),
  };
}

export {
  addLead,
  activePlatforms,
  bridgeFromEnv,
  buildEpisodeVisuals,
  collectOwnComments,
  commentBridgeFromEnv,
  CommentBridgeUnavailableError,
  COMMENT_BACKOFF_MS,
  COMMENT_MAX_COMMENTS,
  COMMENT_MAX_WORKS,
  convertLeadToDemand,
  createEpisode,
  defaultOpsStatusFile,
  defaultVisualsRoot,
  dispatchDueEpisodes,
  extractDataPoints,
  extractFlowSteps,
  generateEpisodeVisuals,
  getEpisode,
  getLead,
  HttpMediaBridge,
  HttpMediaCommentBridge,
  ignoreLead,
  importLeadText,
  importLeads,
  latestCommentSync,
  leadCounts,
  listCommentSyncs,
  listCopies,
  listEpisodes,
  listEpisodeSources,
  listLeads,
  listMetricsForEpisode,
  listMetricsWindow,
  listRecentMetrics,
  createCollection,
  getCollectionOwned,
  listCollections,
  markCopyPublished,
  MEDIA_LOOP_SYSTEM_SUB,
  MEDIA_PLATFORMS,
  metricReminder,
  parseOpsStatus,
  parsePublishMode,
  plannedPlatforms,
  planVisuals,
  prepareCopies,
  PUBLISHING_STALE_MS,
  publishedToday,
  publishEpisode,
  readAutoReviewSettings,
  readMediaSettings,
  readOpsStatus,
  readPreparePlatforms,
  recordMetric,
  refreshEpisodeStatus,
  renderVisualHtml,
  replaceVisualPlaceholders,
  resolveChromePath,
  resolveOwnerActor,
  runMediaTick,
  saveMediaSettings,
  shiftDateKey,
  stripGenerationMeta,
  systemMediaActor,
  todayOperations,
  updateCollection,
  updateCopy,
  updateEpisode,
  visualContentHash,
  visualFileExists,
  visualHtmlProblems,
};

export type {
  AutoReviewSettingsView,
  CollectionView,
  CommentCollectOutcome,
  CommentCollectRequest,
  CommentCollectResult,
  CommentSyncStatus,
  CommentSyncView,
  CopyView,
  EpisodeView,
  EpisodeVisualGenerator,
  LeadImportAttempt,
  LeadImportResult,
  LeadView,
  MarkPublishedInput,
  MediaBridge,
  MediaCommentBridge,
  MediaSettingsView,
  MetricReminder,
  MetricView,
  MetricWindowRow,
  OpsStatusView,
  PublishedWorkStatus,
  PublishJob,
  PublishOutcome,
  PublishResult,
  TodayOperations,
  VisualBuildResult,
  VisualContent,
  VisualGenerateOptions,
};
