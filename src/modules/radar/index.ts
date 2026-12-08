/** 选题雷达公开入口。其它模块不引用这里的内部文件。 */
export {
  RADAR_MAX_ITEMS,
  RADAR_SEARCH_MAX_ITEMS,
  RADAR_SOURCES,
  RADAR_SOURCE_SETTING_KEYS,
  getRadarSource,
  normalizeRadarKeyword,
  resolveRadarTarget,
  type RadarCollectTarget,
  type RadarSearchConfig,
  type RadarSourceConfig,
  type RadarSourceSelectors,
} from "./logic/adapters";
export {
  approveRadarCandidate,
  dismissRadarCandidate,
  insertRadarCandidates,
  listRadarCandidates,
  listRadarCloudSource,
  normalizeRadarCandidate,
  radarCandidateCounts,
  type ApproveRadarResult,
  type RadarBridgeItem,
} from "./logic/candidates";
export {
  collectRadar,
  HttpRadarBridge,
  listRadarRuns,
  radarBridgeFromEnv,
  radarSourceIsPublic,
  RADAR_DAILY_ROUNDS,
  RADAR_MIN_GAP_MS,
  RadarBridgeUnavailableError,
  type CollectRadarOptions,
  type RadarBridge,
  type RadarBridgeRequest,
  type RadarBridgeResult,
} from "./logic/collect";
export {
  normalizeRadarSignals,
  normalizeRadarSummary,
  normalizeRadarTitle,
  radarFingerprint,
} from "./logic/fingerprint";
export { isRadarItemUrl } from "./logic/url-policy";
export {
  KEYWORD_CLOUD_LAST_ATTEMPT_KEY,
  KEYWORD_CLOUD_LAST_GENERATED_KEY,
  KEYWORD_CLOUD_LAST_RUN_KEY,
  generateKeywordCloud,
  readKeywordCloudView,
  readLatestKeywordCloud,
  runKeywordCloudTick,
  type GenerateKeywordCloudDeps,
  type KeywordCloudClassifier,
  type KeywordCloudClassifyResult,
  type KeywordCloudGenerateResult,
  type KeywordCloudGenerateStatus,
} from "./logic/keyword-cloud";
export {
  advanceRadarKeywordIndex,
  DEFAULT_RADAR_KEYWORDS,
  normalizeRadarKeywords,
  parseStoredRadarKeywords,
  pickRadarKeyword,
  RADAR_KEYWORDS_MAX,
  radarKeywordIndexKey,
  readRadarKeywordIndex,
} from "./logic/keywords";
export {
  parseRadarCollectHour,
  radarCollectTriggerLabel,
  readRadarLastRun,
  runRadarCollectTick,
  shouldCollectRadar,
  RADAR_LAST_RUN_KEY,
} from "./logic/schedule";
export {
  defaultRadarSettings,
  isRadarSourceEnabled,
  mutateRadarKeyword,
  readRadarSettings,
  saveRadarSettings,
  type RadarKeywordMutation,
} from "./logic/settings";
