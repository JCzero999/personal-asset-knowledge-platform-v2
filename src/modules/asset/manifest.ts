import type { ModuleManifest } from "@/core/modules/types";

/** 资产与作品：四阶段、评分、实践结算、使用度、知识包。阈值不在清单里重写。 */
export const assetManifest = {
  id: "asset",
  title: "资产",
  summary: "管理工作台里的作品与资产，以及只读知识包。",
  nav: { key: "workspace", label: "工作台", icon: "grid", href: "/workspace" },
  routes: [
    "workspace/[[...slug]]/page.tsx",
    "api/objects/route.ts",
    "api/objects/reassess/route.ts",
    "api/objects/[id]/route.ts",
    "api/objects/[id]/archive/route.ts",
    "api/objects/[id]/extract/route.ts",
    "api/objects/[id]/library/route.ts",
    "api/objects/[id]/practice/route.ts",
    "api/objects/[id]/review/route.ts",
    "api/objects/[id]/score/route.ts",
    "api/objects/[id]/status/route.ts",
    "api/objects/[id]/use/route.ts",
    "api/objects/[id]/value-assess/route.ts",
    "api/objects/[id]/value-history/route.ts",
    "api/objects/[id]/value-lock/route.ts",
    "api/lifecycle/score/route.ts",
    "api/export/knowledge-pack/route.ts",
  ],
  tools: ["get_asset", "list_assets", "get_knowledge_pack", "get_lifecycle_status"],
  skills: [
    {
      id: "asset.read",
      summary: "读取当前用户的资产，导出只读知识包，或查看评分队列是否停住。",
      applies: "要看一条资产、列出资产、拿走高价值内库包，或确认评分失败后有没有停住。",
      avoids: "不改六维权重、75/60 分档、实践结算或知识包写出规则。不从这里重排或打分。",
    },
  ],
} satisfies ModuleManifest;
