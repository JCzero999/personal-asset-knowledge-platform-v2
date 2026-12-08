/**
 * 跨模块缝：只读读取自媒体运营设置。
 *
 * 视频指标采集要用「作品数据自动采集」开关，但不应直接进 media 的 logic
 * 目录。这里只暴露读取视图；写入仍由 media 自己负责。
 */
export {
  readMediaSettings,
  type MediaSettingsView,
} from "@/modules/media/logic/settings-service";
