/** 内容获取 → 资产化公开入口（ADR-136）。其它模块不引用这里的内部文件。 */
export {
  assessIngestItem,
  buildAssessUserPrompt,
  computeIngestScore,
  INGEST_ASSESS_SYSTEM_PROMPT,
  INGEST_DIMENSIONS,
  parseIngestAssessment,
  type IngestAssessment,
  type IngestDimensions,
  type IngestDimensionKey,
} from "./logic/ai";
export {
  createIngestBridgeClientFromEnv,
  fetchAihotSource,
  fetchBridgeSource,
  HttpIngestBridgeClient,
  INGEST_USER_AGENT,
  type IngestBridgeClient,
} from "./logic/collect";
export {
  buildIngestDraftDescription,
  classifyIngestItemForDraft,
  convertIngestItemToDraft,
  type ConvertIngestResult,
  type IngestDraftClassification,
  type ResolvedCategory,
} from "./logic/convert";
export {
  capIngestChars,
  cleanIngestText,
  ingestTitleHash,
  normalizeIngestAuthor,
  normalizeIngestSignals,
  normalizeIngestSummary,
  normalizeIngestTime,
  normalizeIngestTitle,
  normalizeIngestUrl,
  toIngestItemInput,
  type NormalizedIngestUrl,
} from "./logic/normalize";
export {
  applyIngestAssessment,
  hasIngestRunToday,
  INGEST_ENABLED_KEY,
  INGEST_LAST_RUN_KEY,
  INGEST_LIST_LIMIT,
  ingestSummary,
  insertIngestItems,
  latestIngestRun,
  listIngestItems,
  listIngestRuns,
  listIngestVocabularyChanges,
  listPassedUndraftedItems,
  listPendingAssessmentItems,
  markIngestAssessmentFailed,
  markIngestItemDraft,
  markIngestItemFailed,
  readIngestEnabled,
  readIngestLastRun,
  recordIngestRun,
  toIngestItemView,
  toIngestRunView,
  writeIngestEnabled,
  writeIngestLastRun,
  type IngestVocabularyChange,
  type InsertIngestResult,
  type ListIngestItemsOptions,
  type PassedIngestItem,
  type PendingAssessmentItem,
} from "./logic/store";
export {
  runIngest,
  type RunIngestOptions,
} from "./logic/pipeline";
export {
  IngestRepairError,
  pickSponsorRepo,
  repairIngestDrafts,
  sponsorOwnerFromUrl,
  type IngestDraftFields,
  type RepairIngestDraftItemView,
  type RepairIngestDraftsOptions,
  type RepairIngestDraftsReport,
  type SponsorRepoCandidate,
} from "./logic/repair";
export {
  ingestCollectTriggerLabel,
  parseIngestCollectTime,
  runIngestTick,
  type IngestCollectTime,
  type IngestTickOptions,
} from "./logic/schedule";
export type {
  IngestItemInput,
  IngestSourceFetch,
  IngestSourceStatus,
  RawIngestItem,
} from "./logic/types";
