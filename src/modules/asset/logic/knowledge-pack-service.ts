import type { ValueLevel } from "@/domain/objects";
import { isValueLevel } from "@/domain/objects";
import { ValidationError } from "@/domain/errors";
import { buildCategoryLabelMap } from "@/lib/category-labels";
import {
  buildKnowledgePack,
  DEFAULT_MIN_LEVEL,
  levelsAtLeast,
  type KnowledgePackAssetInput,
  type KnowledgePackDocument,
  type KnowledgePackGraphEdge,
  type KnowledgePackGraphNode,
  type KnowledgePackLightrag,
} from "./knowledge-pack";
import { LightragClient, type LightragSubgraph } from "@/server/adapters/lightrag";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { SqliteObjectRepository } from "@/server/repositories/sqlite-object-repository";
import { getGraphNeighborhood } from "@/shared/contracts/graph-service";
import { listCategories } from "@/server/services/vocabulary-service";

/**
 * 只读拼出一份可售知识包（ADR-049）。
 *
 * 只调用列表 / 按 id 读取 / 可选的图谱邻域查询。不写对象、内容、
 * 图谱或队列。正文用资产上已有的快照，不回 RAGFlow 取原文。
 */

/** 单包资产上限，避免一次导出把整库正文塞进一个文件。 */
export const KNOWLEDGE_PACK_ASSET_LIMIT = 200;

const LIGHTRAG_TIMEOUT_MS = 4_000;
const GRAPH_LABEL_MAX = 100;

export interface ExportKnowledgePackOptions {
  minLevel?: ValueLevel;
  now?: Date;
  /**
   * skip：不碰 LightRAG（默认，适合未配置或测试）。
   * try：用 label，缺省则用包内第一条资产的标题作中心；失败只记入元数据。
   */
  lightrag?:
    | { mode: "skip" }
    | {
        mode: "try";
        label?: string;
        load?: (label: string) => Promise<LightragSubgraph>;
      };
}

export function parseMinLevel(raw: string | null): ValueLevel {
  if (raw === null || raw.trim() === "") return DEFAULT_MIN_LEVEL;
  const value = raw.trim().toUpperCase();
  if (!isValueLevel(value)) {
    throw new ValidationError("minLevel 必须是 S、A、B、C 之一", { field: "minLevel", value: raw });
  }
  return value;
}

function scoreSum(scores: { dimensions: Array<{ score: number }> } | null): number | null {
  if (!scores) return null;
  return scores.dimensions.reduce((sum, item) => sum + item.score, 0);
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : text.slice(0, max);
}

function lightragGraph(subgraph: LightragSubgraph): {
  nodes: KnowledgePackGraphNode[];
  edges: KnowledgePackGraphEdge[];
} {
  return {
    nodes: subgraph.nodes.map((node) => ({
      id: node.id,
      label: clip(node.id, 200) || node.id,
      kind: "entity" as const,
    })),
    edges: subgraph.edges.map((edge) => ({
      source: edge.source,
      target: edge.target,
      label: clip(edge.description, 120) || "相关",
    })),
  };
}

async function loadLightrag(
  db: AppDatabase,
  ownerSub: string,
  label: string,
  load?: (label: string) => Promise<LightragSubgraph>,
): Promise<LightragSubgraph> {
  if (load) return load(label);

  const baseUrl = process.env.LIGHTRAG_BASE_URL?.trim();
  if (!baseUrl) {
    throw new ValidationError("未配置 LightRAG");
  }

  const client = new LightragClient({
    baseUrl,
    apiKey: process.env.LIGHTRAG_API_KEY,
    timeoutMs: LIGHTRAG_TIMEOUT_MS,
  });

  return getGraphNeighborhood(db, ownerSub, label, { client, depth: 2, maxNodes: 80 });
}

export async function exportKnowledgePack(
  db: AppDatabase,
  actor: ActorContext,
  options: ExportKnowledgePackOptions = {},
): Promise<KnowledgePackDocument> {
  const minLevel = options.minLevel ?? DEFAULT_MIN_LEVEL;
  const exportedAt = options.now ?? new Date();
  const repo = new SqliteObjectRepository(db);
  const wanted = levelsAtLeast(minLevel);
  const found = [];

  for (const level of wanted) {
    const batch = await repo.list({
      ownerSub: actor.sub,
      type: "asset",
      library: "internal",
      valueLevel: level,
      sort: "title",
      limit: KNOWLEDGE_PACK_ASSET_LIMIT + 1,
    });
    found.push(...batch);
  }

  found.sort((left, right) => {
    const byLevel = wanted.indexOf(left.valueLevel!) - wanted.indexOf(right.valueLevel!);
    if (byLevel !== 0) return byLevel;
    return left.title.localeCompare(right.title, "zh");
  });

  const truncated = found.length > KNOWLEDGE_PACK_ASSET_LIMIT;
  const selected = truncated ? found.slice(0, KNOWLEDGE_PACK_ASSET_LIMIT) : found;
  const assets: KnowledgePackAssetInput[] = [];

  for (const asset of selected) {
    let originWorkTitle: string | null = null;
    if (asset.originWorkId) {
      const work = await repo.findById(asset.originWorkId);
      if (work && work.ownerSub === actor.sub && work.type === "work") {
        originWorkTitle = work.title;
      }
    }

    const snapshot = asset.contentSnapshot?.trim() ?? "";
    const description = asset.description?.trim() ?? "";
    assets.push({
      id: asset.id,
      title: asset.title,
      description: asset.description,
      content: snapshot || description || null,
      valueLevel: asset.valueLevel!,
      valueScoreSum: scoreSum(asset.valueScores),
      sourceType: asset.sourceType,
      category: asset.category,
      tags: asset.tags,
      originWorkId: asset.originWorkId,
      originWorkTitle,
      updatedAt: asset.updatedAt,
    });
  }

  const lightrag = await resolveLightrag(db, actor.sub, assets, options.lightrag);
  const categoryLabels = buildCategoryLabelMap(listCategories(db));

  return buildKnowledgePack({
    assets,
    exportedAt,
    minLevel,
    truncated,
    categoryLabels,
    lightrag,
  });
}

async function resolveLightrag(
  db: AppDatabase,
  ownerSub: string,
  assets: readonly KnowledgePackAssetInput[],
  request: ExportKnowledgePackOptions["lightrag"],
): Promise<KnowledgePackLightrag> {
  if (!request || request.mode === "skip") {
    return { status: "not_requested" };
  }

  const center = clip(request.label?.trim() || assets[0]?.title || "", GRAPH_LABEL_MAX);
  if (!center) {
    return { status: "not_requested" };
  }

  try {
    const subgraph = await loadLightrag(db, ownerSub, center, request.load);
    const graph = lightragGraph(subgraph);
    return { status: "included", center, ...graph };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: "unavailable", message: message.slice(0, 200) };
  }
}
