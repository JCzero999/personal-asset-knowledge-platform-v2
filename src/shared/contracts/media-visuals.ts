/**
 * 跨模块缝：知识包视觉图的只读入口（ADR-103）。
 *
 * 视频合成按知识包找运营侧生成过的 cover / flow / data 图；不直接进
 * media 的 logic 目录，也不读写 media 的表。
 */
export {
  listPackEpisodeVisuals,
  type EpisodeVisualAsset,
} from "@/modules/media/logic/episode-visuals";
