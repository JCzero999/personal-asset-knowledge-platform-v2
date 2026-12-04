import type { RagflowChunkPage } from "../adapters/ragflow";

/**
 * 把 RAGFlow 已解析的分块拼成 Markdown（ADR-032 第 4 条）。
 *
 * 约定：`# 标题` + 分块按顺序以空行连接，空块直接丢弃。
 * 不做「智能排版」——分块本身就是解析器给出的段落，二次改写只会丢结构。
 */

/** 只依赖一个动作，测试可注入假实现；`RagflowClient` 结构上即满足。 */
export interface ChunkGateway {
  listChunks(
    datasetId: string,
    documentId: string,
    query?: { page?: number; pageSize?: number },
  ): Promise<RagflowChunkPage>;
}

/** RAGFlow 单页上限。 */
const PAGE_SIZE = 100;
/** 翻页上限：一页 100 块，5,000 块足够覆盖正常文档，也挡住服务端异常时的死循环。 */
const MAX_PAGES = 50;

/**
 * 逐页取全部分块文本。
 *
 * 翻页终止条件取「本页不足一页」或「已取够 total」，两者任一先到即停；
 * `total` 缺失（老版本响应）时只依赖页长度判断。
 */
export async function collectChunkTexts(
  client: ChunkGateway,
  datasetId: string,
  documentId: string,
  options: { maxChars?: number } = {},
): Promise<string[]> {
  const texts: string[] = [];
  let collectedChars = 0;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await client.listChunks(datasetId, documentId, {
      page,
      pageSize: PAGE_SIZE,
    });
    const chunks = Array.isArray(result.chunks) ? result.chunks : [];

    for (const chunk of chunks) {
      const text = chunk.content.trim();
      if (!text) continue;

      texts.push(text);
      collectedChars += text.length;

      // 预览只要前 N 字：够了就立刻停，不再请求下一页。
      if (options.maxChars !== undefined && collectedChars >= options.maxChars) {
        return texts;
      }
    }

    const total = Number(result.total ?? 0);
    if (chunks.length < PAGE_SIZE) break;
    if (total > 0 && page * PAGE_SIZE >= total) break;
  }

  return texts;
}

/** `# 标题` + 分块；纯函数，便于断言拼接与空块处理。 */
export function buildImportMarkdown(title: string, chunks: readonly string[]): string {
  const heading = title.trim() ? `# ${title.trim()}` : "";
  const body = chunks
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0)
    .join("\n\n");

  if (!heading) return body;
  return body ? `${heading}\n\n${body}` : heading;
}

/**
 * 分类用的正文预览：前 N 字，不拼标题。
 *
 * 与 Markdown 走同一份分块、同一顺序，模型看到的就是提炼时读到的开头。
 */
export async function readChunkPreview(
  client: ChunkGateway,
  datasetId: string,
  documentId: string,
  maxChars: number,
): Promise<string> {
  const texts = await collectChunkTexts(client, datasetId, documentId, { maxChars });
  return texts.join("\n\n").slice(0, maxChars);
}

/** 转换阶段的实际产出：完整 Markdown（标题来自草稿标题）。 */
export async function readDocumentMarkdown(
  client: ChunkGateway,
  datasetId: string,
  documentId: string,
  title: string,
): Promise<string> {
  const texts = await collectChunkTexts(client, datasetId, documentId);
  return buildImportMarkdown(title, texts);
}
