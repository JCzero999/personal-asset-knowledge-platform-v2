import { assetManifest } from "@/modules/asset/manifest";
import { contentManifest } from "@/modules/content/manifest";
import { graphManifest } from "@/modules/graph/manifest";
import { adminManifest } from "@/modules/admin/manifest";
import type { ModuleNavItem } from "@/core/modules/types";

export type NavKey = ModuleNavItem["key"];
export type NavItem = ModuleNavItem;

/**
 * 一级导航的唯一数组。顺序是壳的展示顺序：工作台、检索、图谱、系统。
 * 文案与 href 来自各模块清单，过滤规则与原先的 `navItemsFor` 相同。
 */
export const NAV_ITEMS: readonly NavItem[] = [
  assetManifest.nav,
  contentManifest.nav,
  graphManifest.nav,
  adminManifest.nav,
];

/** 当前身份可见的导航项。图标栏与首页共用这一份对象。 */
export function navItemsFor(isAdmin: boolean): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
}
