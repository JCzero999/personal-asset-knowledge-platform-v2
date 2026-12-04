/**
 * 跨模块缝（ADR-051）：图谱模块的邻域与同步服务。知识包只从这里取邻域。
 * 调用方只 import 本文件，不 import 对方的 logic 目录。
 */
export * from "@/modules/graph/logic/graph-service";
