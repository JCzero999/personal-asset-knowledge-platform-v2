/** 内容抓取公开入口（ADR-107）。其它模块不引用这里的内部文件。 */
export {
  fetchContent,
  CAPTURE_MIN_GAP_MS,
  type FetchContentInput,
  type FetchContentOptions,
} from "./logic/fetch";
export {
  convertContentItemToDraft,
  type ConvertToDraftOptions,
} from "./logic/convert";
export {
  CAPTURE_LAST_ATTEMPT_KEY,
  CAPTURE_LAST_RUN_KEY,
  CAPTURE_LIST_LIMIT,
  contentFetchSummary,
  insertContentItems,
  listContentFetchRuns,
  listContentItems,
  readContentItem,
  toContentFetchRunView,
  toContentItemView,
  type InsertContentItemsResult,
  type ListContentItemsOptions,
} from "./logic/store";
export {
  captureCollectTriggerLabel,
  DEFAULT_CAPTURE_COLLECT_TIME,
  parseCaptureCollectTime,
  pickDailyKeyword,
  runCaptureCollectTick,
  type CaptureCollectTime,
  type CaptureTickOptions,
  type CaptureTickResult,
} from "./logic/schedule";
export {
  captureReason,
  cleanText,
  contentTitleHash,
  decodeHtmlEntities,
  extractDivById,
  htmlToText,
  normalizeContentAuthor,
  normalizeContentUrl,
  parseCnDateTime,
  unixToIso,
} from "./logic/normalize";
export { parseWeChatArticle, wechatSearchSkippedReason } from "./logic/wechat";
export {
  HttpWeChatEgoClient,
  WeChatEgoUnavailableError,
  weChatDraftFromEgo,
  weChatEgoFromEnv,
  type WeChatEgoArticle,
  type WeChatEgoClient,
  type WeChatEgoResult,
} from "./logic/ego-wechat";
export {
  fetchBilibiliByKeyword,
  fetchBilibiliByUrl,
  normalizeBilibiliArticle,
  normalizeBilibiliVideo,
  parseBilibiliSearchBvids,
} from "./logic/bilibili";
export { fetchFromPlatform, type AdapterRequest } from "./logic/adapters";
export {
  FetchCaptureHttpClient,
  CAPTURE_USER_AGENT,
  type CaptureHttpClient,
  type CaptureHttpResponse,
} from "./logic/http";
