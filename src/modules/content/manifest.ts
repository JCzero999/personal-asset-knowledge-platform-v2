import type { ModuleManifest } from "@/core/modules/types";

/** 内容底座：上传、解析、同步、检索。评分与实践结算不在这里。 */
export const contentManifest = {
  id: "content",
  title: "内容",
  summary: "把文件放进 RAGFlow，并提供词法与语义检索。",
  nav: { key: "search", label: "检索", icon: "search", href: "/search" },
  routes: [
    "search/page.tsx",
    "api/search/route.ts",
    "api/parse/run/route.ts",
    "api/sync/run/route.ts",
    "api/objects/[id]/content/route.ts",
    "api/objects/[id]/content/[refId]/route.ts",
  ],
  tools: ["search", "list_asset_content"],
  skills: [
    {
      id: "content.search",
      summary: "按现有搜索规则检索当前用户的内容。",
      applies: "已知关键词，要找作品或资产。",
      avoids: "不打分、不改状态、不下载原文二进制。",
    },
  ],
} satisfies ModuleManifest;
