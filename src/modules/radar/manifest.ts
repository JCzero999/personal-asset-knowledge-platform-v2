import type { ModuleManifest } from "@/core/modules/types";

/**
 * 选题雷达。没有独立首页入口：审核区嵌在「运营 → 需求主题」页里。
 *
 * 只读抓公开列表 / 热点页，把候选写进 `radar_candidates`；
 * 通过后生成一条 pending 需求主题，再走既有审核与装配链路。
 */
export const radarManifest = {
  id: "radar",
  title: "选题雷达",
  summary: "只读抓公开列表 / 热点页的选题信号，进待审核候选，通过后生成 pending 需求主题。",
  routes: [
    "api/admin/radar/route.ts",
    "api/admin/radar/collect/route.ts",
    "api/admin/radar/candidates/[id]/route.ts",
    "api/admin/radar/keywords/route.ts",
    "api/admin/keyword-cloud/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "radar.scan",
      summary: "只读公开列表 / 热点页，取标题、链接、热度与 ≤120 字摘要做选题候选。",
      applies: "想从公开信息里找有深度、有热点、好卖的选题时。",
      avoids: "不搬正文、不下载图片、不存作者账号、不点发布、不绕过验证码或风控。",
    },
    {
      id: "radar.keyword-cloud",
      summary: "从 AIHOT、雷达候选、需求主题与手动关键词生成五类领域词云，点选可加入雷达关键词。",
      applies: "想一眼看今天全网在聊什么、把热词直接变成下一轮搜索词时。",
      avoids: "不新增外部采集、不抓私域、不编词、不自动通过需求；刷新只读本地已采集数据。",
    },
  ],
} satisfies ModuleManifest;
