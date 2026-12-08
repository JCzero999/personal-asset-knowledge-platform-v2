import type { ModuleManifest } from "@/core/modules/types";

/**
 * AIHOT 热点与精选（ADR-102）。
 *
 * 没有首页入口：页面在「运营 → AI 热点」（/admin/ai-news），需求主题页
 * 保留一小块可一键转需求的候选。只读站点公开 JSON 接口，不抓 HTML、
 * 不登录、不存正文全文或作者账号；通过条目只生成 pending 需求主题。
 */
export const aiNewsManifest = {
  id: "ai-news",
  title: "AI 热点",
  summary: "只读抓取 AIHOT 的精选与热点，供运营页查看和需求主题转候选；不自动发文。",
  routes: [
    "api/admin/ai-news/route.ts",
    "api/admin/ai-news/refresh/route.ts",
    "api/admin/ai-news/[id]/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "ai-news.latest",
      summary: "看今天 AIHOT 精选与热榜的条数、分类分布、标题、来源、时间与热度。",
      applies: "想找每日 AI 新闻素材、判断今天 AI 圈发生了什么时。",
      avoids: "不搬正文全文、不下图、不存作者账号；不自动发文、不自动通过需求。",
    },
  ],
} satisfies ModuleManifest;
