/** 需求主题公开入口。其它模块不引用这里的内部文件。 */
export {
  createLeadDemandTopic,
  createManualDemandTopic,
  createRadarDemandTopic,
  getDemandTopic,
  listApprovedDemandTopics,
  listDemandCloudSource,
  listDemandTopics,
  parseDemandListFilter,
  reviewDemandTopic,
} from "./logic/demand-service";
export { collectDemandTopics } from "./logic/collect";
export {
  readAutoReviewSettings,
  revokeAutoApproval,
  runDemandAutoReview,
  saveAutoReviewSettings,
  type AutoReviewResult,
  type AutoReviewSettingsView,
} from "./logic/auto-review";
export {
  demandCollectTriggerLabel,
  parseDemandCollectHour,
} from "./logic/demand-schedule";
export {
  readDemandCollectLastRun,
  readDemandCollectReport,
} from "./logic/demand-state";
export { runDemandCollectTick } from "./logic/tick";
