import type { ModuleManifest } from "@/core/modules/types";

/**
 * 视频工位。没有独立首页入口：区域嵌在「运营 → 自媒体运营」页里。
 *
 * 第一期只做「生成与审」：从生成知识包或已通过需求出脚本与分镜，
 * 人工标已审后导出素材包。草稿箱上传、剪映工程与平台推送留给第二期。
 */
export const videoManifest = {
  id: "video",
  title: "视频工位",
  summary:
    "从生成知识包或已通过需求生成短视频脚本、字幕与分镜；人工审后导出素材包，不自动发布。",
  routes: [
    "api/admin/media/video-jobs/route.ts",
    "api/admin/media/video-jobs/[id]/route.ts",
    "api/admin/media/video-jobs/[id]/regenerate/route.ts",
    "api/admin/media/video-jobs/[id]/export/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "video.storyboard",
      summary:
        "把已有素材整理成平台短视频脚本、逐行字幕与分镜表，只输出文本素材包。",
      applies: "需要把知识包或已通过题目做成一条可开拍的短视频时。",
      avoids:
        "不接未审核题目、不编造事实、不自动写知识库、不合成视频、不上传草稿箱、不推送平台。",
    },
  ],
} satisfies ModuleManifest;
