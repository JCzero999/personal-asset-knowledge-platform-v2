/**
 * 跨模块缝（ADR-067）：内容模块的内容上传入口。
 * 生成物入库只从这里调用，不 import 内容模块内部实现。
 */
export * from "@/modules/content/logic/content-service";
