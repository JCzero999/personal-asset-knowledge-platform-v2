/**
 * 模块清单的形状。core 只认识这份数据，不认识业务函数。
 */

export interface ModuleNavItem {
  key: "workspace" | "search" | "graph" | "admin" | "operations";
  label: string;
  icon: "grid" | "search" | "graph" | "settings" | "operations";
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
  id:
    | "content"
    | "asset"
    | "graph"
    | "admin"
    | "demand"
    | "studio"
    | "delivery"
    | "media"
    | "radar"
    | "structure"
    | "video"
    | "model-cost"
    | "ai-news"
    | "capture"
    | "ingest";
  title: string;
  summary: string;
  /** 没有首页导航的模块（需求主题）省略。首页四项不从这里自动增长。 */
  nav?: ModuleNavItem;
  /**
   * 该模块对应的现有 App Router 文件（相对 `src/app`）。
   * 文件仍留在 `src/app`，这里只声明归属，不负责派发。
   */
  routes: readonly string[];
  /** 只读 agent-tools 中由本模块实现的工具名。HTTP 调度不在 core。 */
  tools: readonly string[];
  skills: readonly ModuleSkill[];
}
