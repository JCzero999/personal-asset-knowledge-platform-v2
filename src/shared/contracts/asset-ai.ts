/**
 * 跨模块缝（ADR-051）：资产模块的模型调用层与 JSON 解析。
 * 生成知识包只从这里取得「已绑定的模型」和统一的解析错误，不改评分规则。
 */
export * from "@/modules/asset/logic/asset-ai";
