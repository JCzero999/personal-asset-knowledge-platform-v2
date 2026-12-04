import type { AssetSourceType, ValueLevel } from "@/domain/objects";
import { valueLevels } from "@/domain/objects";

import { formatDateTime } from "@/lib/content-format";
import { categoryLabel, type CategoryLabelMap } from "@/lib/category-labels";
import { sourceTypeLabels } from "@/lib/object-labels";

/**
 * 可售知识包：高价值内库资产的 Markdown，加一份机器可读元数据。
 *
 * 纯函数。不读库、不写库。正文只用调用方已经取出的快照或描述，
 * 因此导出本身碰不到 RAGFlow，也不会改源对象。
 */

export const KNOWLEDGE_PACK_KIND = "knowledge-pack";
export const KNOWLEDGE_PACK_VERSION = 1;
export const DEFAULT_MIN_LEVEL: ValueLevel = "A";

const LEVEL_RANK: Record<ValueLevel, number> = { S: 4, A: 3, B: 2, C: 1 };

export interface KnowledgePackAssetInput {
  id: string;
  title: string;
  description: string | null;
  content: string | null;
  valueLevel: ValueLevel;
  valueScoreSum: number | null;
  sourceType: AssetSourceType | null;
  category: string | null;
  tags: string[];
  originWorkId: string | null;
  originWorkTitle: string | null;
  updatedAt: string;
}

export interface KnowledgePackGraphNode {
  id: string;
  label: string;
  kind: "asset" | "work" | "entity";
}

export interface KnowledgePackGraphEdge {
  source: string;
  target: string;
  label: string;
}

export interface KnowledgePackGraph {
  nodes: KnowledgePackGraphNode[];
  edges: KnowledgePackGraphEdge[];
}

export type KnowledgePackLightrag =
  | { status: "not_requested" }
  | { status: "unavailable"; message: string }
  | {
      status: "included";
      center: string;
      nodes: KnowledgePackGraphNode[];
      edges: KnowledgePackGraphEdge[];
    };

export interface KnowledgePackMetadata {
  kind: typeof KNOWLEDGE_PACK_KIND;
  version: typeof KNOWLEDGE_PACK_VERSION;
  exportedAt: string;
  minLevel: ValueLevel;
  truncated: boolean;
  assetCount: number;
  levels: Record<ValueLevel, number>;
  assets: Array<{
    id: string;
    title: string;
    valueLevel: ValueLevel;
    valueScoreSum: number | null;
    sourceType: AssetSourceType | null;
    category: string | null;
    tags: string[];
    originWorkId: string | null;
    updatedAt: string;
  }>;
  graph: {
    local: KnowledgePackGraph;
    lightrag: KnowledgePackLightrag;
  };
  /** 导出不写回源资产、作品或图谱。 */
  readonly: true;
  /** 第一期不做计费、支付或上架。 */
  billing: false;
}

export interface KnowledgePackDocument {
  filename: string;
  markdown: string;
  metadata: KnowledgePackMetadata;
}

export function levelsAtLeast(minLevel: ValueLevel): ValueLevel[] {
  const floor = LEVEL_RANK[minLevel];
  return valueLevels.filter((level) => LEVEL_RANK[level] >= floor);
}

export function isMinLevel(value: string): value is ValueLevel {
  return (valueLevels as readonly string[]).includes(value);
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function shanghaiStamp(exportedAt: Date): string {
  const formatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(exportedAt);
  return formatted.replaceAll("-", "");
}

export function knowledgePackFileName(exportedAt: Date): string {
  return `知识包-${shanghaiStamp(exportedAt)}.md`;
}

function emptyLevels(): Record<ValueLevel, number> {
  return { S: 0, A: 0, B: 0, C: 0 };
}

/** 资产 → 来源作品。同一作品只出现一次。 */
export function localGraphFor(assets: readonly KnowledgePackAssetInput[]): KnowledgePackGraph {
  const nodes: KnowledgePackGraphNode[] = [];
  const edges: KnowledgePackGraphEdge[] = [];
  const seenWorks = new Set<string>();

  for (const asset of assets) {
    nodes.push({ id: asset.id, label: oneLine(asset.title) || asset.id, kind: "asset" });

    if (!asset.originWorkId || !asset.originWorkTitle) continue;
    if (!seenWorks.has(asset.originWorkId)) {
      seenWorks.add(asset.originWorkId);
      nodes.push({
        id: asset.originWorkId,
        label: oneLine(asset.originWorkTitle) || asset.originWorkId,
        kind: "work",
      });
    }
    edges.push({ source: asset.id, target: asset.originWorkId, label: "来源作品" });
  }

  return { nodes, edges };
}

function appendGraph(lines: string[], title: string, graph: KnowledgePackGraph): void {
  lines.push("", `### ${title}`, "");

  if (graph.nodes.length === 0) {
    lines.push("（没有节点）");
    return;
  }

  lines.push("节点：", "");
  for (const node of graph.nodes) {
    lines.push(`- \`${node.id}\` ${node.label}（${node.kind}）`);
  }

  lines.push("", "边：", "");
  if (graph.edges.length === 0) {
    lines.push("（没有边）");
    return;
  }
  for (const edge of graph.edges) {
    lines.push(`- \`${edge.source}\` → \`${edge.target}\`：${edge.label}`);
  }
}

export function buildKnowledgePack(input: {
  assets: readonly KnowledgePackAssetInput[];
  exportedAt: Date;
  minLevel: ValueLevel;
  truncated: boolean;
  categoryLabels: CategoryLabelMap;
  lightrag: KnowledgePackLightrag;
}): KnowledgePackDocument {
  const levels = emptyLevels();
  for (const asset of input.assets) {
    levels[asset.valueLevel] += 1;
  }

  const local = localGraphFor(input.assets);
  const metadata: KnowledgePackMetadata = {
    kind: KNOWLEDGE_PACK_KIND,
    version: KNOWLEDGE_PACK_VERSION,
    exportedAt: input.exportedAt.toISOString(),
    minLevel: input.minLevel,
    truncated: input.truncated,
    assetCount: input.assets.length,
    levels,
    assets: input.assets.map((asset) => ({
      id: asset.id,
      title: oneLine(asset.title) || asset.id,
      valueLevel: asset.valueLevel,
      valueScoreSum: asset.valueScoreSum,
      sourceType: asset.sourceType,
      category: asset.category,
      tags: [...asset.tags],
      originWorkId: asset.originWorkId,
      updatedAt: asset.updatedAt,
    })),
    graph: { local, lightrag: input.lightrag },
    readonly: true,
    billing: false,
  };

  const lines: string[] = [
    "# 知识包",
    "",
    `导出时间：${formatDateTime(metadata.exportedAt)} · 等级不低于 ${input.minLevel} · 共 ${input.assets.length} 项`,
    "",
    "> 只读导出。未修改源资产、作品与图谱。不含价格、支付或上架信息。",
  ];

  if (input.truncated) {
    lines.push("", "> 资产超过单包上限，这里只含排序后的前若干条。");
  }

  lines.push("", "## 元数据", "", "```json", JSON.stringify(metadata, null, 2), "```", "", "## 资产");

  if (input.assets.length === 0) {
    lines.push("", "（没有达到等级线的内库资产）");
  }

  input.assets.forEach((asset, index) => {
    const title = oneLine(asset.title) || asset.id;
    lines.push("", `### ${index + 1}. ${title}`, "");
    lines.push(`- 编号：${asset.id}`);
    lines.push(`- 等级：${asset.valueLevel}`);
    if (asset.valueScoreSum !== null) {
      lines.push(`- 五维总分：${asset.valueScoreSum}`);
    }
    if (asset.sourceType) {
      lines.push(`- 来源：${sourceTypeLabels[asset.sourceType]}`);
    }
    if (asset.category) {
      lines.push(`- 分类：${categoryLabel(input.categoryLabels, asset.category)}`);
    }
    if (asset.tags.length > 0) {
      lines.push(`- 标签：${asset.tags.map((tag) => `#${oneLine(tag)}`).join(" ")}`);
    }
    if (asset.originWorkId) {
      const work = asset.originWorkTitle ? `${oneLine(asset.originWorkTitle)}（${asset.originWorkId}）` : asset.originWorkId;
      lines.push(`- 来源作品：${work}`);
    }
    lines.push("", "#### 正文", "");
    lines.push(asset.content?.trim() ? asset.content.trim() : "（无正文快照）");
  });

  lines.push("", "## 图谱子图");
  appendGraph(lines, "库内关系", local);
  lines.push("", "### LightRAG 邻域", "");

  if (input.lightrag.status === "not_requested") {
    lines.push("未请求外部图谱。上面的库内关系就是本包的子图。");
  } else if (input.lightrag.status === "unavailable") {
    lines.push(`图谱服务不可用，本包仍只含资产与库内关系。原因：${oneLine(input.lightrag.message) || "未知"}`);
  } else {
    lines.push(`中心：${oneLine(input.lightrag.center) || input.lightrag.center}`);
    appendGraph(lines, "LightRAG", {
      nodes: input.lightrag.nodes,
      edges: input.lightrag.edges,
    });
  }

  return {
    filename: knowledgePackFileName(input.exportedAt),
    markdown: `${lines.join("\n").trimEnd()}\n`,
    metadata,
  };
}
