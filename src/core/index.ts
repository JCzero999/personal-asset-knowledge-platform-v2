/**
 * 平台壳。只导出布局导航、事件、注册、路由归属、Skills 与工具收集。
 * 业务函数在 `src/modules`，不从这里再导出。
 */
export { platformBus, createEventBus } from "@/core/events/bus";
export type { EventBus, PlatformEvents } from "@/core/events/bus";
export { NAV_ITEMS, navItemsFor } from "@/core/layout/nav";
export type { NavItem, NavKey } from "@/core/layout/nav";
export { getModule, listModules, registerModule } from "@/core/modules/registry";
export type { ModuleManifest, ModuleNavItem, ModuleSkill } from "@/core/modules/types";
export { registerPlatform, PLATFORM_MODULES } from "@/core/register";
export { duplicateRoutes, routeCatalog } from "@/core/routing/catalog";
export { listSkills, philosophySkill } from "@/core/skills/entry";
export { collectModuleTools } from "@/core/tools/collector";
