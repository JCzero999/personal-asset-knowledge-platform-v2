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
 * 「运营」不是独立业务模块，而是五个运营页（需求主题 / AI 热点 / 生成
 * 知识包 / 交付与经营 / 自媒体运营）在壳上的共同入口，所以直接写在布局层。
 * 点开先落到需求主题，第二列由 `OperationsDirectory` 给出五项。
 */
const operationsNav: ModuleNavItem = {
  key: "operations",
  label: "运营",
  icon: "operations",
  href: "/admin/demand-topics",
  adminOnly: true,
};

/**
 * 一级导航的唯一数组。顺序是壳的展示顺序：工作台、检索、图谱、系统、运营。
 * 需求主题没有首页项，入口在「运营」下的目录里。
 */
export const NAV_ITEMS: readonly NavItem[] = [
  homeNav(assetManifest.nav, "asset"),
  homeNav(contentManifest.nav, "content"),
  homeNav(graphManifest.nav, "graph"),
  homeNav(adminManifest.nav, "admin"),
  operationsNav,
];

/** 当前身份可见的导航项。图标栏使用这一份。 */
export function navItemsFor(isAdmin: boolean): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
}

/**
 * 首页左侧导航：仍是工作台、检索、图谱、系统四项。
 * 「运营」只在登录后的图标栏出现，首页入口不变。
 */
export function homeNavItemsFor(isAdmin: boolean): NavItem[] {
  return navItemsFor(isAdmin).filter((item) => item.key !== "operations");
}
