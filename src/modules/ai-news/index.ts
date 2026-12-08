/** AIHOT 热点与精选公开入口（ADR-102）。其它模块不引用这里的内部文件。 */
export {
  approveAiNewsItem,
  type ApproveAiNewsResult,
} from "./logic/approve";
export {
  AI_NEWS_HOT_URL,
  AI_NEWS_ITEMS_URL,
  AI_NEWS_MIN_GAP_MS,
  AI_NEWS_USER_AGENT,
  collectAiNews,
  HttpAiNewsClient,
  type AiNewsHttpClient,
  type AiNewsHttpResponse,
  type CollectAiNewsOptions,
} from "./logic/collect";
export {
  aiNewsTitleHash,
  inferAiNewsCategory,
  normalizeAiNewsCategory,
  normalizeAiNewsSource,
  normalizeAiNewsSummary,
  normalizeAiNewsTime,
  normalizeAiNewsTitle,
  normalizeHotItem,
  normalizeSelectedItem,
  type NormalizedAiNewsItem,
} from "./logic/normalize";
export {
  aiNewsCollectTriggerLabel,
  DEFAULT_AI_NEWS_COLLECT_TIME,
  parseAiNewsCollectTime,
  runAiNewsCollectTick,
  type AiNewsCollectTime,
  type AiNewsTickOptions,
} from "./logic/schedule";
export {
  AI_NEWS_DEFAULT_LIST_LIMIT,
  AI_NEWS_ETAG_HOT_KEY,
  AI_NEWS_ETAG_ITEMS_KEY,
  AI_NEWS_LAST_ATTEMPT_KEY,
  AI_NEWS_LAST_RUN_KEY,
  AI_NEWS_LIST_LIMIT,
  latestAiNewsRun,
  listAiNews,
  listAiNewsCandidates,
  listAiNewsCloudSource,
  listAiNewsRuns,
  readAiNewsItem,
  readAiNewsLastAttempt,
  readAiNewsLastRun,
  aiNewsUrlExists,
  recordAiNewsRun,
  toAiNewsItemView,
  toAiNewsRunView,
  upsertAiNewsItems,
  type ListAiNewsOptions,
} from "./logic/store";
