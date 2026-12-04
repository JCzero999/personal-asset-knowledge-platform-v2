import type { ModuleManifest } from "@/core/modules/types";

/** 图谱：LightRAG 邻域、标签与来源文档。图问答仍走原来的接口，不进只读工具。 */
export const graphManifest = {
  id: "graph",
  title: "图谱",
  summary: "按实体查看邻域、标签和来源对象。",
  nav: { key: "graph", label: "图谱", icon: "graph", href: "/graph" },
  routes: [
    "graph/page.tsx",
    "api/graph/route.ts",
    "api/graph/query/route.ts",
    "api/graph/sync/route.ts",
    "api/graph/labels/route.ts",
    "api/graph/retry/route.ts",
    "api/graph/status/route.ts",
    "api/graph/entity/documents/route.ts",
  ],
  tools: ["query_graph", "list_graph_labels", "list_graph_documents"],
  skills: [
    {
      id: "graph.query",
      summary: "查询当前用户内容的实体邻域。",
      applies: "要看子图、标签或某实体的来源对象。",
      avoids: "不调用会走绑定模型的图问答，不写图谱。",
    },
  ],
} satisfies ModuleManifest;
