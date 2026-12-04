import { describe, expect, it } from "vitest";

import {
  buildKnowledgePack,
  knowledgePackFileName,
  levelsAtLeast,
  localGraphFor,
  type KnowledgePackAssetInput,
} from "../../src/lib/knowledge-pack";

const exportedAt = new Date("2026-12-03T16:30:00.000Z");

function asset(overrides: Partial<KnowledgePackAssetInput> = {}): KnowledgePackAssetInput {
  return {
    id: "asset-1",
    title: "可售方法",
    description: null,
    content: "先写结论。",
    valueLevel: "S",
    valueScoreSum: 25,
    sourceType: "practiced_work",
    category: "course",
    tags: ["复盘"],
    originWorkId: "work-1",
    originWorkTitle: "如何做一门课",
    updatedAt: "2026-12-04T00:00:00.000Z",
    ...overrides,
  };
}

describe("knowledge pack markdown", () => {
  it("文件名用上海日期，元数据嵌在 Markdown 里且声明只读、不计费", () => {
    const pack = buildKnowledgePack({
      assets: [asset()],
      exportedAt,
      minLevel: "A",
      truncated: false,
      categoryLabels: new Map([["course", "课程"]]),
      lightrag: { status: "not_requested" },
    });

    expect(knowledgePackFileName(exportedAt)).toBe("知识包-20261204.md");
    expect(pack.filename).toBe("知识包-20261204.md");
    expect(pack.markdown).toContain("等级不低于 A");
    expect(pack.markdown).toContain("分类：课程");
    expect(pack.markdown).toContain("先写结论。");
    expect(pack.markdown).toContain("未请求外部图谱");

    const json = pack.markdown.match(/```json\n([\s\S]*?)\n```/)?.[1];
    expect(json).toBeTruthy();
    expect(JSON.parse(json!)).toEqual(pack.metadata);
    expect(pack.metadata.readonly).toBe(true);
    expect(pack.metadata.billing).toBe(false);
    expect(pack.metadata.assetCount).toBe(1);
    expect(pack.metadata.levels.S).toBe(1);
  });

  it("库内子图把资产连到来源作品，作品节点不重复", () => {
    const graph = localGraphFor([
      asset(),
      asset({ id: "asset-2", title: "另一条", originWorkId: "work-1", originWorkTitle: "如何做一门课" }),
    ]);

    expect(graph.nodes.filter((node) => node.kind === "work")).toHaveLength(1);
    expect(graph.edges).toEqual([
      { source: "asset-1", target: "work-1", label: "来源作品" },
      { source: "asset-2", target: "work-1", label: "来源作品" },
    ]);
  });

  it("等级线只含不低于门槛的等级", () => {
    expect(levelsAtLeast("A")).toEqual(["S", "A"]);
    expect(levelsAtLeast("C")).toEqual(["S", "A", "B", "C"]);
  });

  it("LightRAG 失败时正文仍在，并写明不可用", () => {
    const pack = buildKnowledgePack({
      assets: [asset({ content: "正文还在" })],
      exportedAt,
      minLevel: "A",
      truncated: false,
      categoryLabels: new Map(),
      lightrag: { status: "unavailable", message: "连接被拒绝" },
    });

    expect(pack.markdown).toContain("正文还在");
    expect(pack.markdown).toContain("图谱服务不可用");
    expect(pack.markdown).toContain("连接被拒绝");
    expect(pack.metadata.graph.lightrag).toEqual({ status: "unavailable", message: "连接被拒绝" });
  });
});
