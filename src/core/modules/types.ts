/**
 * 模块清单的形状。core 只认识这份数据，不认识业务函数。
 */

export interface ModuleNavItem {
  key: "workspace" | "search" | "graph" | "admin";
  label: string;
  icon: "grid" | "search" | "graph" | "settings";
  href: string;
  /** 仅管理员可见。过滤仍由壳做，模块只声明。 */
  adminOnly?: boolean;
}

export interface ModuleSkill {
  id: string;
  summary: string;
  applies: string;
  avoids: string;
}

export interface ModuleManifest {
  id: "content" | "asset" | "graph" | "admin";
  title: string;
  summary: string;
  nav: ModuleNavItem;
  /**
   * 该模块对应的现有 App Router 文件（相对 `src/app`）。
   * 文件仍留在 `src/app`，这里只声明归属，不负责派发。
   */
  routes: readonly string[];
  /** 只读 agent-tools 中由本模块实现的工具名。HTTP 调度不在 core。 */
  tools: readonly string[];
  skills: readonly ModuleSkill[];
}
