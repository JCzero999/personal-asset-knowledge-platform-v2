/**
 * 兼容旧路径（ADR-051）。实现在模块 logic 里，这里只重新导出。
 * 路由、测试、导入编排与 agent-tools 继续从这里引用，对外行为不变。
 * 其它业务模块不要引用本文件绕过 `src/shared/contracts`。
 */
export * from "@/modules/content/logic/lexical-search-service";
