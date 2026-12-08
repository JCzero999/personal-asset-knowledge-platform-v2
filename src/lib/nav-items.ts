/**
 * 一级导航的唯一导入点（ADR-018）。
 *
 * 图标栏与首页都从这里读。文案、href 与顺序由 `src/core/layout/nav.ts`
 * 按模块清单组装，这里不再抄一份。
 */
export type { NavItem, NavKey } from "@/core/layout/nav";
export { NAV_ITEMS, homeNavItemsFor, navItemsFor } from "@/core/layout/nav";
