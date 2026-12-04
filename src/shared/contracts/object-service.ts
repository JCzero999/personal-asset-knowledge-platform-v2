/**
 * 跨模块缝（ADR-051）：资产模块的对象服务。内容模块与图谱模块只从这里调用。
 * 调用方只 import 本文件，不 import 对方的 logic 目录。
 */
export * from "@/modules/asset/logic/object-service";
