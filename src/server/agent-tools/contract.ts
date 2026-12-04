import type { PermissionKey } from "../authz";

/**
 * 只读 agent-tools 契约（ADR-050）。
 *
 * 成功响应是 `{ tool, data }`，`data` 与所映射的现有接口成功体相同。
 * 失败仍是 `{ error: { code, message, details? } }`，不另包一层。
 * 本目录没有写操作。评分、实践结算、上传、同步、图谱写入都不在这里。
 * `get_lifecycle_status` 只读本人的评分队列，不重排、不打分。
 */

export const agentToolNames = [
  "search",
  "get_asset",
  "list_assets",
  "list_asset_content",
  "query_graph",
  "list_graph_labels",
  "list_graph_documents",
  "get_knowledge_pack",
  "get_lifecycle_status",
] as const;

export type AgentToolName = (typeof agentToolNames)[number];

export function isAgentToolName(value: string): value is AgentToolName {
  return (agentToolNames as readonly string[]).includes(value);
}

export interface AgentToolSpec {
  name: AgentToolName;
  permission: PermissionKey;
  mapsTo: string;
  summary: string;
}

export const AGENT_TOOL_CATALOG: readonly AgentToolSpec[] = [
  {
    name: "search",
    permission: "object:read",
    mapsTo: "GET /api/search",
    summary: "检索当前用户的内容。词法与语义规则、命中形状与搜索接口相同，作品命中也会出现。",
  },
  {
    name: "get_asset",
    permission: "object:read",
    mapsTo: "GET /api/objects/{id}",
    summary: "读取当前用户的一条资产。对象形状与对象接口相同。本人的作品不是资产。",
  },
  {
    name: "list_assets",
    permission: "object:read",
    mapsTo: "GET /api/objects?type=asset",
    summary: "列出当前用户的资产。筛选字段与对象列表相同，类型固定为资产。",
  },
  {
    name: "list_asset_content",
    permission: "object:read",
    mapsTo: "GET /api/objects/{id}/content",
    summary: "列出一条资产的内容引用。不下载原文。",
  },
  {
    name: "query_graph",
    permission: "object:read",
    mapsTo: "GET /api/graph",
    summary: "查询实体邻域。这是子图，不是图增强问答。",
  },
  {
    name: "list_graph_labels",
    permission: "object:read",
    mapsTo: "GET /api/graph/labels",
    summary: "列出当前用户内容涉及的实体标签。",
  },
  {
    name: "list_graph_documents",
    permission: "object:read",
    mapsTo: "GET /api/graph/entity/documents",
    summary: "按实体标签列出当前用户的来源对象，最多 10 条。",
  },
  {
    name: "get_knowledge_pack",
    permission: "object:export",
    mapsTo: "GET /api/export/knowledge-pack",
    summary: "只读导出当前用户的高价值内库知识包。不写库、不计费。",
  },
  {
    name: "get_lifecycle_status",
    permission: "object:read",
    mapsTo: "lifecycle_jobs（只读，按会话 sub；没有单独的人机 HTTP）",
    summary: "查看当前用户的评分队列是否还在跑，或已因失败停住。不重排、不打分。",
  },
];

const permissionByTool: Record<AgentToolName, PermissionKey> = {
  search: "object:read",
  get_asset: "object:read",
  list_assets: "object:read",
  list_asset_content: "object:read",
  query_graph: "object:read",
  list_graph_labels: "object:read",
  list_graph_documents: "object:read",
  get_knowledge_pack: "object:export",
  get_lifecycle_status: "object:read",
};

export function permissionForAgentTool(tool: AgentToolName): PermissionKey {
  return permissionByTool[tool];
}

export function agentToolCatalogBody(): {
  readonly: true;
  tools: readonly AgentToolSpec[];
} {
  return { readonly: true, tools: AGENT_TOOL_CATALOG };
}
