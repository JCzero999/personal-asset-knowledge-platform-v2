/**
 * 跨模块缝：数据反馈只读读取视频样本。
 *
 * 视频归因数据在 video 自己的表里；media 的反馈服务通过这个契约拿样本，
 * 不直接读 video 的 logic。只读，不写 video_jobs / video_metrics。
 */
export {
  collectVideoFeedbackWorks,
  type VideoFeedbackData,
  type VideoFeedbackTemplateSource,
  type VideoFeedbackWorkSource,
} from "@/modules/video/logic/feedback-data";
