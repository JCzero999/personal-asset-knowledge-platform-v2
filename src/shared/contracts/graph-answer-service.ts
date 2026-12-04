/**
 * 跨模块缝（ADR-051）：图谱问答的模型调用辅助。资产评分只从这里取 URL 与错误文案，不改评分规则。
 * 调用方只 import 本文件，不 import 对方的 logic 目录。
 */
export * from "@/modules/graph/logic/graph-answer-service";
