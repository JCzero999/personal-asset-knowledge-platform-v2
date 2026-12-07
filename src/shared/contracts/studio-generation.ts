/**
 * 跨模块缝：生成知识包的写入口。
 *
 * 自媒体运营的每日装配（ADR-079）从已通过需求生成知识包时只从这里调用，
 * 不直接进 studio 的 logic 目录。只写 generated_packs，不碰 objects、不排评分。
 */
export * from "@/modules/studio/logic/generation";
