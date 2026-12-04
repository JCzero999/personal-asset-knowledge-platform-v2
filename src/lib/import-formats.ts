/**
 * 批量导入的格式白名单（ADR-032）。
 *
 * 只列 RAGFlow 能解析的类型；图片依赖 OCR 配置，解析失败会落到单条失败，
 * 不影响同批其它文件。前后端共用同一份列表，避免「能选但传不上去」。
 */

export const IMPORT_EXTENSIONS = [
  ".pdf",
  ".doc",
  ".docx",
  ".ppt",
  ".pptx",
  ".xls",
  ".xlsx",
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".json",
  ".html",
  ".htm",
  ".eml",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
] as const;

export const IMPORT_ACCEPT = IMPORT_EXTENSIONS.join(",");

export const IMPORT_MAX_FILES = 100;

const EXTENSION_SET = new Set<string>(IMPORT_EXTENSIONS);

export function importExtension(filename: string): string {
  const match = /\.[A-Za-z0-9]+$/.exec(filename);
  return match ? match[0].toLowerCase() : "";
}

export function isImportableFilename(filename: string): boolean {
  return EXTENSION_SET.has(importExtension(filename));
}

/** 已经是纯文本的类型不再额外生成 Markdown。 */
export function isTextDocument(filename: string): boolean {
  return [".md", ".markdown", ".txt"].includes(importExtension(filename));
}
