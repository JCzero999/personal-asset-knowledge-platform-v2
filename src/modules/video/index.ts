/** 视频工位公开入口。其它模块不引用这里的内部文件。 */
export {
  buildVideoGenerationPrompt,
  formatTimecode,
  generateVideoContent,
  normalizeVideoGeneration,
  splitSubtitleChunks,
  VideoGenerationFailureError,
  type GenerateVideoOptions,
  type VideoGenerationFailure,
  type VideoGenerationOutcome,
  type VideoGenerationSuccess,
  type VideoSourceContent,
} from "./logic/generation";
export {
  createVideoJob,
  getVideoJob,
  listVideoJobs,
  listVideoSources,
  markVideoJobExported,
  markVideoJobReviewed,
  regenerateVideoJob,
  videoJobStatusLabel,
  type CreateVideoJobInput,
} from "./logic/video-service";
export {
  exportVideoMaterials,
  segmentTimecode,
  VIDEO_EXPORT_FILES,
  type ExportVideoOptions,
  type ExportVideoResult,
} from "./logic/export";
export {
  emptyQaPayload,
  type VideoJobView,
  type VideoMaterialItem,
  type VideoQaPayload,
  type VideoQaStatus,
  type VideoScriptPayload,
  type VideoScriptSegment,
  type VideoSourceOption,
  type VideoSourceOptions,
  type VideoStoryboardPayload,
  type VideoStoryboardShot,
  type VideoSubtitleLine,
} from "./logic/types";
