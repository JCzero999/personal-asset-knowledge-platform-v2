import type { ModuleManifest } from "@/core/modules/types";

/**
 * 视频工位。没有独立首页入口：区域嵌在「运营 → 自媒体运营」页里。
 *
 * 从生成知识包或已通过需求出脚本与分镜，自动质检；人工标已审后可导出
 * 文本素材包 / 剪映导入包，在本机低成本合成 mp4，并送抖音 / 视频号草稿箱。
 * 发布永远人工点；指标只读采集。
 */
export const videoManifest = {
  id: "video",
  title: "视频工位",
  summary:
    "从生成知识包或已通过需求生成短视频脚本、字幕与分镜；人工审后导出素材包、本地合成 mp4 并送草稿箱，不自动发布。",
  routes: [
    "api/admin/media/video-jobs/route.ts",
    "api/admin/media/video-jobs/[id]/route.ts",
    "api/admin/media/video-jobs/[id]/regenerate/route.ts",
    "api/admin/media/video-jobs/[id]/qa/route.ts",
    "api/admin/media/video-jobs/[id]/export/route.ts",
    "api/admin/media/video-jobs/[id]/video-file/route.ts",
    "api/admin/media/video-jobs/[id]/render/route.ts",
    "api/admin/media/video-jobs/[id]/draft/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "video.storyboard",
      summary:
        "把已有素材整理成平台短视频脚本、逐行字幕与分镜表；已审脚本可在本机合成 mp4。",
      applies: "需要把知识包或已通过题目做成一条可开拍、可出片的短视频时。",
      avoids:
        "不接未审核题目、不编造事实、不自动写知识库、不做云渲染或付费 TTS、不自动发布、不伪造剪映工程。",
    },
  ],
} satisfies ModuleManifest;
