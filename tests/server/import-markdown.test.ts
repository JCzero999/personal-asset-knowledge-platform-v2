import { describe, expect, it } from "vitest";

import {
  buildImportMarkdown,
  collectChunkTexts,
  readChunkPreview,
  readDocumentMarkdown,
  type ChunkGateway,
} from "../../src/server/services/import-markdown";

/**
 * Markdown 拼接（ADR-032 第 4 条）：分块顺序、空块丢弃、翻页取全。
 */

class FakeChunks implements ChunkGateway {
  constructor(private readonly pages: string[][]) {}
  calls: { page: number; pageSize: number }[] = [];

  async listChunks(
    _datasetId: string,
    _documentId: string,
    query: { page?: number; pageSize?: number } = {},
  ) {
    const page = query.page ?? 1;
    this.calls.push({ page, pageSize: query.pageSize ?? 100 });
    const chunks = (this.pages[page - 1] ?? []).map((content, index) => ({
      id: `c${page}_${index}`,
      content,
    }));
    const total = this.pages.flat().length;
    return { chunks, total };
  }
}

describe("buildImportMarkdown", () => {
  it("标题在前，分块按顺序以空行连接", () => {
    expect(buildImportMarkdown("课程复盘", ["第一段", "第二段"])).toBe(
      "# 课程复盘\n\n第一段\n\n第二段",
    );
  });

  it("丢弃空块与纯空白块", () => {
    expect(buildImportMarkdown("标题", ["甲", "   ", "", "\n乙\n"])).toBe(
      "# 标题\n\n甲\n\n乙",
    );
  });

  it("标题为空时只输出正文", () => {
    expect(buildImportMarkdown("   ", ["甲"])).toBe("甲");
  });

  it("没有正文时只输出标题", () => {
    expect(buildImportMarkdown("标题", [])).toBe("# 标题");
  });
});

describe("collectChunkTexts", () => {
  it("翻页取全：首页满页后继续取下一页", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => `第${index + 1}块`);
    const fake = new FakeChunks([firstPage, ["最后一块"]]);

    const texts = await collectChunkTexts(fake, "ds", "doc");

    expect(texts).toHaveLength(101);
    expect(texts[100]).toBe("最后一块");
    expect(fake.calls.map((call) => call.page)).toEqual([1, 2]);
    expect(fake.calls[0].pageSize).toBe(100);
  });

  it("不足一页即停止，不发多余请求", async () => {
    const fake = new FakeChunks([["a", "b"]]);
    await collectChunkTexts(fake, "ds", "doc");
    expect(fake.calls).toHaveLength(1);
  });

  it("maxChars 达到后立即停止，不再翻页", async () => {
    const firstPage = Array.from({ length: 100 }, () => "0123456789");
    const fake = new FakeChunks([firstPage, ["不该被取到"]]);

    const texts = await collectChunkTexts(fake, "ds", "doc", { maxChars: 50 });

    expect(texts).toHaveLength(5);
    expect(texts).not.toContain("不该被取到");
    expect(fake.calls).toHaveLength(1);
  });
});

describe("readDocumentMarkdown / readChunkPreview", () => {
  it("Markdown 带标题，预览只取前 N 字且不带标题", async () => {
    const fake = new FakeChunks([["甲乙丙", "丁戊"]]);

    expect(await readDocumentMarkdown(fake, "ds", "doc", "文档")).toBe(
      "# 文档\n\n甲乙丙\n\n丁戊",
    );

    const preview = await readChunkPreview(fake, "ds", "doc", 3);
    expect(preview).toBe("甲乙丙");
  });
});
