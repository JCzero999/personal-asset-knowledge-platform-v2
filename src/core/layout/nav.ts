import { assetManifest } from "@/modules/asset/manifest";
import { contentManifest } from "@/modules/content/manifest";
import { graphManifest } from "@/modules/graph/manifest";
import { adminManifest } from "@/modules/admin/manifest";
import type { ModuleNavItem } from "@/core/modules/types";

export type NavKey = ModuleNavItem["key"];
export type NavItem = ModuleNavItem;

function homeNav(item: ModuleNavItem | undefined, id: string): ModuleNavItem {
  if (!item) throw new Error(`模块 ${id} 缺少首页导航`);
  return item;
}

/**
 * 一级导航的唯一数组。顺序是壳的展示顺序：工作台、检索、图谱、系统。
 * 需求主题没有首页项，入口在系统目录里。
 */
export const NAV_ITEMS: readonly NavItem[] = [
  homeNav(assetManifest.nav, "asset"),
  homeNav(contentManifest.nav, "content"),
  homeNav(graphManifest.nav, "graph"),
  homeNav(adminManifest.nav, "admin"),
];

/** 当前身份可见的导航项。图标栏与首页共用这一份对象。 */
export function navItemsFor(isAdmin: boolean): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
}
