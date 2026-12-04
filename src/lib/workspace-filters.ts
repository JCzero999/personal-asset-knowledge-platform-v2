import {
  isLibrary,
  isObjectType,
  isWorkStatus,
  type Library,
  type ObjectType,
  type WorkStatus,
} from "@/domain/objects";
import { libraryLabels, statusLabels } from "@/lib/object-labels";
import type { ListObjectsQuery } from "@/server/ports/object-repository";

/**
 * 工作台列表的筛选状态：URL 是唯一真相，服务端组件据此查询，
 * 客户端控件只负责把变化写回 URL。这里不引入任何 IO。
 */

export const workspaceSorts = ["updated", "created", "title"] as const;
export type WorkspaceSort = (typeof workspaceSorts)[number];

export const sortLabels: Record<WorkspaceSort, string> = {
  updated: "最近更新",
  created: "最近创建",
  title: "标题",
};

/** active = 在用（不含归档）；only = 只看已归档。 */
export type ArchiveScope = "active" | "only";

/**
 * 工作台主区形态（ADR-031）：`galaxy` 是作品星系舞台，`list` 是原来的三栏。
 * 写进 URL 时只记 `list`，缺省即星系，保证地址干净。
 */
export type WorkspaceView = "galaxy" | "list";

/** 新增时间窗：首页「本周新增」等入口带过来的 createdSince 条件。 */
export const addedWindows = ["1d", "7d", "30d"] as const;
export type AddedWindow = (typeof addedWindows)[number];

export const addedWindowLabels: Record<AddedWindow, string> = {
  "1d": "近 24 小时",
  "7d": "近 7 天",
  "30d": "近 30 天",
};

export const addedWindowDays: Record<AddedWindow, number> = {
  "1d": 1,
  "7d": 7,
  "30d": 30,
};

export interface WorkspaceFilters {
  /** 标题或描述关键字，已 trim。 */
  q: string;
  type: ObjectType | null;
  library: Library | null;
  status: WorkStatus | null;
  /** 标签名称（展示写法）；查询前由仓储按归一化键匹配。 */
  tag: string | null;
  /**
   * 分类 code（ADR-033 第 5 条）：星系里单击大类 / 小类节点即把分类写进 URL。
   * 只接受词表标识，展示名由页面用 `vocabulary` 查；查不到就退回 code。
   */
  category: string | null;
  /** 只看最近 N 天创建的内容；null = 不限。 */
  added: AddedWindow | null;
  sort: WorkspaceSort;
  archived: ArchiveScope;
  view: WorkspaceView;
  /**
   * 列表页码，1 起（ADR-034 修订）。只在列表形态生效；星系不吃分页。
   * 页码不是筛选条件：换任何筛选都回到第 1 页，`hasActiveFilters` 也不看它。
   */
  page: number;
}

export const defaultWorkspaceFilters: WorkspaceFilters = {
  q: "",
  type: null,
  library: null,
  status: null,
  tag: null,
  category: null,
  added: null,
  sort: "updated",
  archived: "active",
  view: "galaxy",
  page: 1,
};

/** 列表每页条数：真分页，URL 用 `page` 记页码（1 起）。 */
export const LIST_LIMIT = 100;

/** 页码上限：手改地址也不至于把 offset 推到离谱的量级。 */
export const MAX_PAGE = 10_000;

/**
 * URL 里允许的分类值：只认词表 code 的安全子集（≤64 位字母 / 数字 / `_` / `-`）。
 * 比 `CATEGORY_CODE_PATTERN` 宽松一档（大小写、长度），因为这里是「读别人给的地址」，
 * 不合法就退回 null，而不是像写词表那样报错。
 */
export const WORKSPACE_CATEGORY_PATTERN = /^[a-z0-9_-]{1,64}$/i;

export type WorkspaceSearchParams = Record<string, string | string[] | undefined>;

function readParam(params: WorkspaceSearchParams, key: string): string {
  const raw = params[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value?.trim() ?? "";
}

/**
 * 把 URL 参数解析成筛选状态。
 *
 * 这里刻意「宽松」：页面不该因为一个手改坏的 URL 整页报错，非法值退回默认。
 * API 层（`parseListObjectsQuery`）仍然对非法值返回 400，两者职责不同。
 *
 * 状态只对作品有意义：类型为资产时直接丢弃 status，避免拼出必然为空的组合。
 */
export function parseWorkspaceFilters(params: WorkspaceSearchParams): WorkspaceFilters {
  const typeRaw = readParam(params, "type");
  const type = isObjectType(typeRaw) ? typeRaw : null;

  const libraryRaw = readParam(params, "library");
  const library = isLibrary(libraryRaw) ? libraryRaw : null;

  const statusRaw = readParam(params, "status");
  const status = isWorkStatus(statusRaw) && type !== "asset" ? statusRaw : null;

  const sortRaw = readParam(params, "sort");
  const sort = workspaceSorts.includes(sortRaw as WorkspaceSort)
    ? (sortRaw as WorkspaceSort)
    : defaultWorkspaceFilters.sort;

  const archived: ArchiveScope = readParam(params, "archived") === "only" ? "only" : "active";
  const tag = readParam(params, "tag").slice(0, 64) || null;

  // 分类只认 code（ADR-023 的词表标识），不接受中文名：URL 里出现别的一律当没选。
  const categoryRaw = readParam(params, "category");
  const category = WORKSPACE_CATEGORY_PATTERN.test(categoryRaw) ? categoryRaw : null;

  const addedRaw = readParam(params, "added");
  const added = addedWindows.includes(addedRaw as AddedWindow) ? (addedRaw as AddedWindow) : null;

  // 只有 `list` 是显式的：星系是默认形态，旧书签因此自动落到新默认。
  const view: WorkspaceView = readParam(params, "view") === "list" ? "list" : "galaxy";

  // 页码：非法值（空、0、负数、小数、超上限）一律退回第 1 页，绝不整页报错。
  const pageRaw = Number(readParam(params, "page"));
  const page =
    Number.isInteger(pageRaw) && pageRaw >= 1 ? Math.min(pageRaw, MAX_PAGE) : 1;

  return {
    q: readParam(params, "q"),
    type,
    library,
    status,
    tag,
    category,
    added,
    sort,
    archived,
    view,
    page,
  };
}

/** 是否偏离了默认视图（决定标题、空状态文案与「清空筛选」是否出现）。 */
export function hasActiveFilters(filters: WorkspaceFilters): boolean {
  return (
    filters.q !== "" ||
    filters.type !== null ||
    filters.library !== null ||
    filters.status !== null ||
    filters.tag !== null ||
    filters.category !== null ||
    filters.added !== null ||
    filters.sort !== defaultWorkspaceFilters.sort ||
    filters.archived !== defaultWorkspaceFilters.archived
  );
}

/**
 * 生成筛选链接：默认值不写进 URL，保证地址干净、历史记录稳定。
 * 类型切到资产时会自动丢掉 status（两者不可能同时成立）。
 *
 * 页码规则：显式给了 `patch.page` 就翻到那一页；只改筛选（含视图切换）一律回第 1 页；
 * 不带任何 patch 时沿用当前页——「返回列表」因此能回到刚才那一页。
 */
export function buildWorkspaceHref(
  filters: WorkspaceFilters,
  patch: Partial<WorkspaceFilters> = {},
): string {
  const next: WorkspaceFilters = { ...filters, ...patch };
  if (next.type === "asset") {
    next.status = null;
  }
  if (patch.page === undefined && Object.keys(patch).length > 0) {
    next.page = 1;
  }

  const params = new URLSearchParams();
  if (next.view === "list") params.set("view", "list");
  if (next.q) params.set("q", next.q);
  if (next.type) params.set("type", next.type);
  if (next.category) params.set("category", next.category);
  if (next.library) params.set("library", next.library);
  if (next.status) params.set("status", next.status);
  if (next.tag) params.set("tag", next.tag);
  if (next.added) params.set("added", next.added);
  if (next.sort !== "updated") params.set("sort", next.sort);
  if (next.archived === "only") params.set("archived", "only");
  if (next.page > 1) params.set("page", String(next.page));

  const query = params.toString();
  return query ? `/workspace?${query}` : "/workspace";
}

/** 总条数换算成页数：空结果也算 1 页，UI 不会出现「第 1 / 0 页」。 */
export function pageCountFor(total: number, pageSize: number = LIST_LIMIT): number {
  if (total <= 0 || pageSize <= 0) return 1;
  return Math.ceil(total / pageSize);
}

/** 越界页码夹到 [1, 最后一页]；查询与链接共用，保证地址和内容一致。 */
export function clampPage(
  page: number,
  total: number,
  pageSize: number = LIST_LIMIT,
): number {
  const last = pageCountFor(total, pageSize);
  const requested = Number.isInteger(page) && page >= 1 ? page : 1;
  return Math.min(requested, last);
}

/** 交给 `listObjects` 的查询条件（ownerSub 由调用方补）。 */
export function toListObjectsQuery(
  filters: WorkspaceFilters,
  limit: number,
  now: Date = new Date(),
): Omit<ListObjectsQuery, "ownerSub"> {
  // 页码越界由调用方先用 `clampPage` 夹好；这里只把页码换成 offset。
  const page = Number.isInteger(filters.page) && filters.page > 1 ? filters.page : 1;

  return {
    ...(filters.q ? { search: filters.q } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.library ? { library: filters.library } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.tag ? { tag: filters.tag } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.added
      ? {
          createdSince: new Date(
            now.getTime() - addedWindowDays[filters.added] * 86_400_000,
          ).toISOString(),
        }
      : {}),
    sort: filters.sort,
    ...(filters.archived === "only" ? { archivedOnly: true } : {}),
    limit,
    ...(page > 1 ? { offset: (page - 1) * limit } : {}),
  };
}

export interface ActiveFilterChip {
  key: string;
  label: string;
}

/**
 * 空状态与标题里用的中文条件清单，顺序与工具条一致。
 *
 * 分类的展示名只能来自词表（ADR-016 / ADR-023），所以调用方把 `category` → `label`
 * 的映射传进来；词表里没有这条 code 时显示 code 本身，至少不会把条件藏起来。
 */
export function activeFilterChips(
  filters: WorkspaceFilters,
  categoryLabels?: ReadonlyMap<string, string>,
): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];

  if (filters.q) chips.push({ key: "q", label: `关键字「${filters.q}」` });
  if (filters.type) {
    chips.push({ key: "type", label: filters.type === "asset" ? "资产" : "作品" });
  }
  if (filters.category) {
    const label = categoryLabels?.get(filters.category) ?? filters.category;
    chips.push({ key: "category", label: `分类「${label}」` });
  }
  if (filters.library) {
    chips.push({ key: "library", label: libraryLabels[filters.library] });
  }
  if (filters.status) {
    chips.push({ key: "status", label: statusLabels[filters.status] });
  }
  if (filters.tag) {
    chips.push({ key: "tag", label: `标签「${filters.tag}」` });
  }
  if (filters.added) {
    chips.push({ key: "added", label: addedWindowLabels[filters.added] });
  }
  if (filters.archived === "only") chips.push({ key: "archived", label: "已归档" });
  if (filters.sort !== "updated") {
    chips.push({ key: "sort", label: `按${sortLabels[filters.sort]}排序` });
  }

  return chips;
}
