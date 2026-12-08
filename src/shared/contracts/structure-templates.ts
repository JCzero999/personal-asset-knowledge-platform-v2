/**
 * 跨模块缝：平台结构模板的只读注入。
 *
 * 媒体文案生成只从这里取当前平台 active 模板与「组织要求」，不直接进
 * structure 的 logic 目录。结构模板库自身仍通过 `@/modules/structure`
 * 公开入口给页面和接口使用。
 */
export {
  buildStructurePromptSection,
  buildVideoStructurePromptSection,
  getStructurePromptContext,
  getVideoStructurePromptContext,
  listActiveTemplatesForPlatform,
  listStructureTemplatesByIds,
  type StructurePromptContext,
  type VideoStructurePromptContext,
} from "@/modules/structure/logic/templates";
