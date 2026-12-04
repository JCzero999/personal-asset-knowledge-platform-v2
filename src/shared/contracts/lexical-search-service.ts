/**
 * 跨模块缝（ADR-051）：内容模块的词法检索。图谱标签过滤只从这里调用。
 * 调用方只 import 本文件，不 import 对方的 logic 目录。
 */
export * from "@/modules/content/logic/lexical-search-service";
