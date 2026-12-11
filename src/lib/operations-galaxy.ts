/**
 * 运营「河系视图」的配置与纯函数（ADR-110）。
 *
 * 六个运营环节 = 河系里的六个大节点；每个节点有若干行星（子区域），
 * 每颗行星有若干卫星（功能块）。列表视图（`/admin/media` 的三段 Tab）
 * 与河系视图共用 `MEDIA_GROUPS`，不另写一套分区。
 *
 * 这里只放数据与纯计算：坐标、面包屑、视图偏好、摘要提取。
 * 组件不自己写死节点，新增节点 / 行星 / 卫星只改这个文件。
 */
import { MEDIA_GROUPS } from "@/lib/media-groups";
import { GALAXY_CONFIG } from "@/lib/galaxy-config";
import type { GalaxyComposition } from "@/lib/galaxy";

export const OPERATIONS_VIEW_STORAGE_KEY = "pakp.operations-view";
export const OPERATIONS_VIEWS = ["list", "galaxy"] as const;
export type OperationsView = (typeof OPERATIONS_VIEWS)[number];
/** 桌面第一次点「运营」落河系；移动端与带锚点的深链仍落列表。 */
export const DEFAULT_OPERATIONS_VIEW: OperationsView = "galaxy";

/** 六个列表页；「列表」按钮回到最近访问的那一个。 */
export const OPERATIONS_LIST_PATHS = [
  "/admin/demand-topics",
  "/admin/ai-news",
  "/admin/capture",
  "/admin/generated-packs",
  "/admin/delivery",
  "/admin/media",
] as const;

export const OPERATIONS_LIST_DEFAULT_HREF = OPERATIONS_LIST_PATHS[0];
export const OPERATIONS_LAST_HREF_STORAGE_KEY = "pakp.operations-last-href";

export function normalizeOperationsView(value: unknown): OperationsView {
  return value === "galaxy" ? "galaxy" : "list";
}

/**
 * 读取显式选择过的视图；从未选过时返回 `null`。
 *
 * 与「默认值」分开是移动端入口需要的：从没选过的手机落列表，
 * 但用户在手机上主动点过「河系」之后要能留在河系。
 */
export function readOperationsViewPreference(
  storage: Pick<Storage, "getItem"> | null | undefined,
): OperationsView | null {
  if (!storage) return null;
  try {
    const value = storage.getItem(OPERATIONS_VIEW_STORAGE_KEY);
    return value === "galaxy" || value === "list" ? value : null;
  } catch {
    return null;
  }
}

/** 兼容旧调用：没有显式选择时返回默认值（桌面河系）。 */
export function readStoredOperationsView(
  storage: Pick<Storage, "getItem"> | null | undefined,
): OperationsView {
  return readOperationsViewPreference(storage) ?? DEFAULT_OPERATIONS_VIEW;
}

export function writeStoredOperationsView(
  storage: Pick<Storage, "setItem"> | null | undefined,
  view: OperationsView,
): void {
  if (!storage) return;
  try {
    storage.setItem(OPERATIONS_VIEW_STORAGE_KEY, view);
  } catch {
    // 隐私模式 / 配额满：记不住选择不影响当前会话。
  }
}

/* ------------------------------------------------------------------ */
/* 河系 / 星系相机交互（ADR-122 / 条目 67）                           */
/* ------------------------------------------------------------------ */

/**
 * 相机交互适用的显示层。河系与星系共用同一套拖拽 / 缩放 / 复位策略，
 * 但各自保存一份偏好，返回河系不会被星系视角影响。
 */
export type OperationsCameraLevel = "river" | "system";

/** 缩放与自转开关在会话之间保持；返回河系不重置。 */
export const RIVER_INTERACTION_STORAGE_KEY = "pakp.operations-river-view";
/** 星系层的缩放 / 自转单独一份，不与河系互相覆盖（条目 67）。 */
export const SYSTEM_INTERACTION_STORAGE_KEY = "pakp.operations-system-view";
/** 缩放下限：再小盘面会碎成点，标签挤在一起。两层共用。 */
export const RIVER_ZOOM_MIN = 0.6;
/** 缩放上限：再大只能看到盘面一角，六个节点会跑出取景。 */
export const RIVER_ZOOM_MAX = 2.5;
/** 按钮 / 键盘一档缩放倍率，与图谱页 2D 舞台一致。 */
export const RIVER_ZOOM_STEP = 1.15;
/** 拖动旋转的俯仰上限（弧度）：越过盘面边缘会看到背面空白。 */
export const RIVER_ORBIT_PITCH_LIMIT = 1.05;
/** 拖动像素 → 旋转弧度的手感系数（横向 / 纵向）。 */
export const RIVER_ORBIT_YAW_SENSITIVITY = 0.006;
export const RIVER_ORBIT_PITCH_SENSITIVITY = 0.004;
/** 超过这个位移才算拖拽，不再当成点击（与 2D 舞台的 4px 同量级）。 */
export const RIVER_DRAG_THRESHOLD = 6;
/** 拖拽结束后这段时间里的 click / dblclick 视为拖拽残余。 */
export const RIVER_DRAG_CLICK_GUARD_MS = 350;

export interface StoredRiverView {
  zoom: number;
  rotation: boolean;
}

/** 星系层与河系层用同一个偏好形状，但各自一份存储键。 */
export type StoredOrbitView = StoredRiverView;

export function clampOrbitZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(RIVER_ZOOM_MAX, Math.max(RIVER_ZOOM_MIN, value));
}

/** 河系层的旧名字，保留给既有场景与测试。 */
export function clampRiverZoom(value: number): number {
  return clampOrbitZoom(value);
}

/** 键盘 / 按钮一档缩放；`direction` 1 放大、-1 缩小。 */
export function stepOrbitZoom(current: number, direction: 1 | -1): number {
  const factor = direction === 1 ? RIVER_ZOOM_STEP : 1 / RIVER_ZOOM_STEP;
  return clampOrbitZoom(clampOrbitZoom(current) * factor);
}

export function stepRiverZoom(current: number, direction: 1 | -1): number {
  return stepOrbitZoom(current, direction);
}

/** 控件上显示的整数百分比。 */
export function orbitZoomPercent(zoom: number): number {
  return Math.round(clampOrbitZoom(zoom) * 100);
}

export function riverZoomPercent(zoom: number): number {
  return orbitZoomPercent(zoom);
}

export function orbitInteractionStorageKey(level: OperationsCameraLevel): string {
  return level === "system" ? SYSTEM_INTERACTION_STORAGE_KEY : RIVER_INTERACTION_STORAGE_KEY;
}

/**
 * 读取某一层的交互偏好；缺省 / 非法值回 `null`，由调用方决定默认。
 * 只认 `{ zoom: 0.6–2.5, rotation: boolean }`，不让损坏的存储把视图带偏。
 */
function readStoredOrbitPreference(
  storage: Pick<Storage, "getItem"> | null | undefined,
  key: string,
): StoredOrbitView | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.zoom !== "number" || !Number.isFinite(record.zoom)) return null;
    return {
      zoom: clampOrbitZoom(record.zoom),
      rotation: typeof record.rotation === "boolean" ? record.rotation : true,
    };
  } catch {
    return null;
  }
}

function writeStoredOrbitPreference(
  storage: Pick<Storage, "setItem"> | null | undefined,
  key: string,
  view: StoredOrbitView,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      key,
      JSON.stringify({ zoom: clampOrbitZoom(view.zoom), rotation: Boolean(view.rotation) }),
    );
  } catch {
    // 隐私模式 / 配额满：记不住偏好不影响当前会话。
  }
}

export function readStoredOrbitView(
  storage: Pick<Storage, "getItem"> | null | undefined,
  level: OperationsCameraLevel,
): StoredOrbitView | null {
  return readStoredOrbitPreference(storage, orbitInteractionStorageKey(level));
}

export function writeStoredOrbitView(
  storage: Pick<Storage, "setItem"> | null | undefined,
  level: OperationsCameraLevel,
  view: StoredOrbitView,
): void {
  writeStoredOrbitPreference(storage, orbitInteractionStorageKey(level), view);
}

export function readStoredRiverView(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StoredRiverView | null {
  return readStoredOrbitView(storage, "river");
}

export function writeStoredRiverView(
  storage: Pick<Storage, "setItem"> | null | undefined,
  view: StoredRiverView,
): void {
  writeStoredOrbitView(storage, "river", view);
}

export function readStoredSystemView(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StoredOrbitView | null {
  return readStoredOrbitView(storage, "system");
}

export function writeStoredSystemView(
  storage: Pick<Storage, "setItem"> | null | undefined,
  view: StoredOrbitView,
): void {
  writeStoredOrbitView(storage, "system", view);
}

/**
 * 自转默认值：`prefers-reduced-motion` 下强制关（系统偏好优先），
 * 其余情况沿用上次显式选择，从没选过默认开。两层共用同一规则。
 */
export function resolveOrbitRotationDefault(input: {
  stored: boolean | null;
  reducedMotion: boolean;
}): boolean {
  if (input.reducedMotion) return false;
  return input.stored ?? true;
}

export function resolveRiverRotationDefault(input: {
  stored: boolean | null;
  reducedMotion: boolean;
}): boolean {
  return resolveOrbitRotationDefault(input);
}

export interface OrbitCameraPose {
  position: { x: number; y: number; z: number };
  look: { x: number; y: number; z: number };
  distance: number;
  zoom: number;
  yaw: number;
  pitch: number;
}

export type RiverCameraPose = OrbitCameraPose;

/** 俯仰夹在 ±上限内；非法值回 0。 */
export function clampOrbitPitch(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(RIVER_ORBIT_PITCH_LIMIT, Math.max(-RIVER_ORBIT_PITCH_LIMIT, value));
}

/**
 * 共用取景：观察一个三维中心，缩放改相机距离，拖拽改方位 / 俯仰。
 * 默认 `zoom = 1, yaw = 0, pitch = 0` 时相机落在中心正前方的
 * `baseDistance` 处，与河系 / 星系原机位完全重合，不改旧构图。
 */
export function resolveOrbitCameraPose(input: {
  center?: { x?: number; y?: number; z?: number };
  baseDistance?: number;
  zoom?: number;
  yaw?: number;
  pitch?: number;
}): OrbitCameraPose {
  const centerX = Number.isFinite(input.center?.x) ? (input.center?.x as number) : 0;
  const centerY = Number.isFinite(input.center?.y) ? (input.center?.y as number) : 0;
  const centerZ = Number.isFinite(input.center?.z) ? (input.center?.z as number) : 0;
  const baseDistance = Number.isFinite(input.baseDistance) && (input.baseDistance as number) > 0
    ? (input.baseDistance as number)
    : GALAXY_CONFIG.camera.distance;
  const zoom = clampOrbitZoom(input.zoom ?? 1);
  const yaw = Number.isFinite(input.yaw) ? (input.yaw as number) : 0;
  const pitch = clampOrbitPitch(input.pitch ?? 0);
  const distance = baseDistance / zoom;
  const horizontal = Math.cos(pitch) * distance;

  return {
    position: {
      x: centerX + Math.sin(yaw) * horizontal,
      y: centerY + Math.sin(pitch) * distance,
      z: centerZ + Math.cos(yaw) * horizontal,
    },
    look: { x: centerX, y: centerY, z: centerZ },
    distance,
    zoom,
    yaw,
    pitch,
  };
}

/** 河系取景：盘面中心在 z = 0，等价于共用取景的二维用法。 */
export function resolveRiverCameraPose(input: {
  centerX?: number;
  centerY?: number;
  baseDistance?: number;
  zoom?: number;
  yaw?: number;
  pitch?: number;
}): RiverCameraPose {
  return resolveOrbitCameraPose({
    center: { x: input.centerX, y: input.centerY, z: 0 },
    baseDistance: input.baseDistance,
    zoom: input.zoom,
    yaw: input.yaw,
    pitch: input.pitch,
  });
}

/**
 * 只接受六个列表页（可带查询与哈希，详情页归到所属列表页），其余回默认页。
 *
 * 词云点词会带 `?keyword=…#demand-radar`，这里必须保留查询，
 * 否则「列表」按钮回来时词就丢了。
 */
export function sanitizeOperationsListHref(value: unknown): string {
  if (typeof value !== "string" || value === "") return OPERATIONS_LIST_DEFAULT_HREF;
  const hashIndex = value.indexOf("#");
  const beforeHash = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const hash = hashIndex >= 0 ? value.slice(hashIndex) : "";
  const queryIndex = beforeHash.indexOf("?");
  const pathname = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const query = queryIndex >= 0 ? beforeHash.slice(queryIndex) : "";
  const matched = OPERATIONS_LIST_PATHS.find(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
  if (!matched) return OPERATIONS_LIST_DEFAULT_HREF;
  return `${matched}${query}${hash}`;
}

export function readOperationsLastHref(
  storage: Pick<Storage, "getItem"> | null | undefined,
): string {
  if (!storage) return OPERATIONS_LIST_DEFAULT_HREF;
  try {
    return sanitizeOperationsListHref(storage.getItem(OPERATIONS_LAST_HREF_STORAGE_KEY));
  } catch {
    return OPERATIONS_LIST_DEFAULT_HREF;
  }
}

export function writeOperationsLastHref(
  storage: Pick<Storage, "setItem"> | null | undefined,
  href: string,
): void {
  if (!storage) return;
  try {
    storage.setItem(OPERATIONS_LAST_HREF_STORAGE_KEY, sanitizeOperationsListHref(href));
  } catch {
    // 同上：记不住不影响当前浏览。
  }
}

/**
 * 首屏选哪个视图（ADR-111）：
 * - 带锚点进入（旧深链）→ 列表，保证锚点能落位；
 * - 明确选过列表 → 列表；
 * - 明确选过河系 → 河系（手机上主动切过也保留）；
 * - 从没选过 → 桌面河系、移动端列表。
 */
export function resolveInitialOperationsView(input: {
  stored: OperationsView | null;
  isMobile: boolean;
  hash: string;
}): OperationsView {
  if (input.hash.trim() !== "") return "list";
  if (input.stored === "list") return "list";
  if (input.stored === "galaxy") return "galaxy";
  return input.isMobile ? "list" : "galaxy";
}

/** 河系节点顺序（顺时针）。闭环流向按这个顺序画弧。 */
export const OPERATIONS_NODE_IDS = [
  "ai-news",
  "demand",
  "packs",
  "media",
  "delivery",
  "capture",
] as const;
export type OperationsNodeId = (typeof OPERATIONS_NODE_IDS)[number];

/** 「AI 热点 / 内容抓取 → 需求主题 → 生成知识包 → 自媒体运营 → 交付与经营 → 回到采集」。 */
export const OPERATIONS_FLOW_EDGES = [
  ["ai-news", "demand"],
  ["capture", "demand"],
  ["demand", "packs"],
  ["packs", "media"],
  ["media", "delivery"],
  ["delivery", "capture"],
] as const satisfies readonly (readonly [OperationsNodeId, OperationsNodeId])[];

/** 只读摘要：打开卫星抽屉时按需请求现有接口，不再新增数据表。 */
export interface GalaxySummary {
  path: string;
  describe: (data: unknown) => string | null;
}

export type GalaxyQuickActionKind = "demand-review" | "radar-review";

export interface GalaxyQuickAction {
  kind: GalaxyQuickActionKind;
  /** 待审列表接口。 */
  listPath: string;
  /** 单条动作接口。 */
  actionPath: (id: string) => string;
  /** 动作请求体；`dismiss` 在需求里表示拒绝。 */
  body: (action: "approve" | "dismiss") => Record<string, unknown>;
  labels: { approve: string; dismiss: string };
}

export interface GalaxySatellite {
  id: string;
  label: string;
  description: string;
  /** 跳到现有页面 / 锚点，不复制功能。 */
  href: string;
  /**
   * 有面板 id 时，抽屉直接渲染该功能区块（ADR-115 / ADR-120）。
   * 自媒体运营的 id 来自 `media-panels.ts`；其余五个节点来自
   * `operation-panels.ts`。每颗卫星都必须有面板，不留空壳。
   */
  panel?: string;
  summary?: GalaxySummary;
  quickAction?: GalaxyQuickAction;
}

export interface GalaxyPlanet {
  id: string;
  label: string;
  summary: string;
  satellites: readonly GalaxySatellite[];
  /** 未单独指定摘要的卫星沿用行星摘要。 */
  summarySource?: GalaxySummary;
}

export type GalaxyIcon =
  | "operations"
  | "sparkles"
  | "search"
  | "file"
  | "archive"
  | "inbox"
  | "grid"
  | "workflow";

export interface GalaxyNode {
  id: OperationsNodeId;
  label: string;
  shortLabel: string;
  tagline: string;
  href: string;
  icon: GalaxyIcon;
  summary: GalaxySummary;
  planets: readonly GalaxyPlanet[];
}

/* ------------------------------------------------------------------ */
/* 摘要提取：只读、宽容，接口缺字段时返回 null，不抛错。               */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
}

function yuan(fen: number | null): string {
  if (fen === null) return "—";
  return `¥${(fen / 100).toFixed(2)}`;
}

const describeDemand: GalaxySummary = {
  path: "/api/admin/demand-topics",
  describe(data) {
    const counts = asRecord(asRecord(data)?.counts);
    const pending = asNumber(counts?.pending);
    const approved = asNumber(counts?.approved);
    const rejected = asNumber(counts?.rejected);
    if (pending === null && approved === null && rejected === null) return null;
    return `待审核 ${pending ?? 0} · 已通过 ${approved ?? 0} · 已拒绝 ${rejected ?? 0}`;
  },
};

const describeRadar: GalaxySummary = {
  path: "/api/admin/radar",
  describe(data) {
    const counts = asRecord(asRecord(data)?.counts);
    const pending = asNumber(counts?.pending);
    const promoted = asNumber(counts?.promoted);
    if (pending === null && promoted === null) return null;
    return `待审候选 ${pending ?? 0} · 已转需求 ${promoted ?? 0}`;
  },
};

const describeKeywordCloud: GalaxySummary = {
  path: "/api/admin/keyword-cloud",
  describe(data) {
    const snapshot = asRecord(asRecord(data)?.snapshot);
    const words = asArray(snapshot?.words);
    if (!words) return null;
    const date = typeof snapshot?.date === "string" ? snapshot.date : null;
    const stale = snapshot?.stale === true ? " · 沿用上一份" : "";
    return `${words.length} 个词${date ? ` · 快照 ${date}` : ""}${stale}`;
  },
};

const describeAiNews: GalaxySummary = {
  path: "/api/admin/ai-news?limit=50",
  describe(data) {
    const record = asRecord(data);
    const summary = asRecord(record?.summary);
    const today = asNumber(summary?.todayCount);
    const items = asArray(record?.items);
    if (today === null && !items) return null;
    return `今日抓取 ${today ?? 0} 条 · 列表 ${items?.length ?? 0} 条`;
  },
};

const describeCapture: GalaxySummary = {
  path: "/api/admin/capture?limit=50",
  describe(data) {
    const summary = asRecord(asRecord(data)?.summary);
    const total = asNumber(summary?.total);
    const today = asNumber(summary?.todayFetched);
    if (total === null && today === null) return null;
    return `素材 ${total ?? 0} 条 · 今日新增 ${today ?? 0} 条`;
  },
};

const describePacks: GalaxySummary = {
  path: "/api/admin/generated-packs",
  describe(data) {
    const items = asArray(asRecord(data)?.items);
    if (!items) return null;
    return `已生成 ${items.length} 份知识包`;
  },
};

const describeDelivery: GalaxySummary = {
  path: "/api/admin/delivery",
  describe(data) {
    const analysis = asRecord(asRecord(data)?.analysis);
    const revenue = asNumber(analysis?.revenueFen);
    const cost = asNumber(analysis?.costFen);
    const net = asNumber(analysis?.netFen);
    if (revenue === null && cost === null && net === null) return null;
    return `本月收入 ${yuan(revenue)} · 开支 ${yuan(cost)} · 净额 ${yuan(net)}`;
  },
};

const describeCosts: GalaxySummary = {
  path: "/api/admin/costs",
  describe(data) {
    const channels = asArray(asRecord(data)?.channels);
    const first = asRecord(channels?.[0]);
    if (!first) return null;
    const name = typeof first.name === "string" ? first.name : "模型余额";
    const balance = asNumber(first.balanceFen);
    const today = asNumber(first.todayConsumptionFen);
    const seven = asNumber(first.sevenDayConsumptionFen);
    return `${name} 余额 ${yuan(balance)} · 今日 ${yuan(today)} · 近 7 天 ${yuan(seven)}`;
  },
};

const describeMedia: GalaxySummary = {
  path: "/api/admin/media",
  describe(data) {
    const record = asRecord(data);
    const today = asRecord(record?.today);
    const leadCounts = asRecord(record?.leadCounts);
    const views = asNumber(today?.views);
    const likes = asNumber(today?.likes);
    const comments = asNumber(today?.comments);
    const collects = asNumber(today?.collects);
    const shares = asNumber(today?.shares);
    const pending = asNumber(leadCounts?.pending);
    if (views === null && likes === null && pending === null) return null;
    const interactions = (likes ?? 0) + (comments ?? 0) + (collects ?? 0) + (shares ?? 0);
    return `今日阅读 ${views ?? 0} · 互动 ${interactions} · 待处理线索 ${pending ?? 0}`;
  },
};

const demandReview: GalaxyQuickAction = {
  kind: "demand-review",
  listPath: "/api/admin/demand-topics?status=pending",
  actionPath: (id) => `/api/admin/demand-topics/${encodeURIComponent(id)}`,
  body: (action) => ({ status: action === "approve" ? "approved" : "rejected" }),
  labels: { approve: "通过", dismiss: "拒绝" },
};

const radarReview: GalaxyQuickAction = {
  kind: "radar-review",
  listPath: "/api/admin/radar",
  actionPath: (id) => `/api/admin/radar/candidates/${encodeURIComponent(id)}`,
  body: (action) => ({ action }),
  labels: { approve: "通过", dismiss: "忽略" },
};

/* ------------------------------------------------------------------ */
/* 六个节点                                                           */
/* ------------------------------------------------------------------ */

const DEMAND_NODE: GalaxyNode = {
  id: "demand",
  label: "需求主题",
  shortLabel: "需求",
  tagline: "题目从哪来、先审哪一条",
  href: "/admin/demand-topics",
  icon: "inbox",
  summary: describeDemand,
  planets: [
    {
      id: "radar",
      label: "选题雷达",
      summary: "公开信号里筛出来的候选；通过后变成待审核需求。",
      summarySource: describeRadar,
      satellites: [
        {
          id: "radar-candidates",
          label: "待审候选",
          description: "最近一轮雷达收集到的候选，可通过或忽略；通过只生成待审核需求。",
          href: "/admin/demand-topics#demand-radar",
          panel: "radar-candidates",
          summary: describeRadar,
          quickAction: radarReview,
        },
        {
          id: "radar-keywords",
          label: "关键词设置",
          description: "决定雷达盯哪些词；词云里点词也能加到雷达关键词。",
          href: "/admin/demand-topics#demand-radar",
          panel: "radar-keywords",
        },
      ],
    },
    {
      id: "queue",
      label: "需求队列",
      summary: "所有题目按收集时间排队，未通过的不当成确定需求。",
      satellites: [
        {
          id: "demand-pending",
          label: "待审核",
          description: "只列出待审核题目；通过 / 拒绝都会写审核人与时间。",
          href: "/admin/demand-topics#demand-queue",
          panel: "demand-pending",
          summary: describeDemand,
          quickAction: demandReview,
        },
        {
          id: "demand-history",
          label: "审核记录",
          description: "已通过、已拒绝的题目仍留在队列里，可按状态切换查看。",
          href: "/admin/demand-topics#demand-queue",
          panel: "demand-history",
        },
      ],
    },
    {
      id: "keywords",
      label: "关键词云",
      summary: "AIHOT、雷达、需求与手动关键词合成的一张词云。",
      summarySource: describeKeywordCloud,
      satellites: [
        {
          id: "keyword-cloud",
          label: "领域词云",
          description: "点词加入雷达关键词，再点取消；字号随权重，颜色分五类。",
          href: "/admin/demand-topics#demand-keyword-cloud",
          panel: "keyword-cloud",
          summary: describeKeywordCloud,
        },
        {
          id: "keyword-refresh",
          label: "刷新快照",
          description: "词云每日生成一次；手动刷新有冷却，失败不会写假快照。",
          href: "/admin/demand-topics#demand-keyword-cloud",
          panel: "keyword-refresh",
        },
      ],
    },
    {
      id: "collect",
      label: "收集状态",
      summary: "每天自动收一次，也可自己补一条题目。",
      satellites: [
        {
          id: "demand-collect",
          label: "每日收集",
          description: "抖音官方热点词与 X 近期搜索；没有合规入口的平台先不接。",
          href: "/admin/demand-topics#demand-collect",
          panel: "demand-collect",
          summary: describeDemand,
        },
        {
          id: "demand-manual",
          label: "自己补一条",
          description: "手动补一条题目，仍要经过审核才算确定需求。",
          href: "/admin/demand-topics#demand-form",
          panel: "demand-manual",
        },
      ],
    },
  ],
};

const AI_NEWS_NODE: GalaxyNode = {
  id: "ai-news",
  label: "AI 热点",
  shortLabel: "热点",
  tagline: "今天的素材池",
  href: "/admin/ai-news",
  icon: "sparkles",
  summary: describeAiNews,
  planets: [
    {
      id: "featured",
      label: "精选",
      summary: "AIHOT 今日精选，按时间倒序。",
      satellites: [
        {
          id: "ai-news-featured",
          label: "今日精选",
          description: "标题在新窗口打开原文；只做素材池，不自动写成需求。",
          href: "/admin/ai-news#ai-news-list",
          panel: "ai-news-featured",
          summary: describeAiNews,
        },
      ],
    },
    {
      id: "hot",
      label: "热榜",
      summary: "按站点分类的热榜条目与热度信号。",
      satellites: [
        {
          id: "ai-news-hot",
          label: "分类热榜",
          description: "热榜名次与信号数在列表里可见；抓取失败只记原因。",
          href: "/admin/ai-news#ai-news-list",
          panel: "ai-news-hot",
          summary: describeAiNews,
        },
      ],
    },
    {
      id: "candidates",
      label: "候选",
      summary: "觉得值得做时，把热点转成待审核需求。",
      satellites: [
        {
          id: "ai-news-candidates",
          label: "候选转需求",
          description: "在需求主题页的「AI 热点候选」里逐条通过，不自动通过。",
          href: "/admin/demand-topics#demand-ai-news",
          panel: "ai-news-candidates",
          summary: describeDemand,
        },
        {
          id: "ai-news-refresh",
          label: "立即刷新",
          description: "手动刷新抓取，最短间隔 5 分钟；失败不写假条目。",
          href: "/admin/ai-news#ai-news-list",
          panel: "ai-news-refresh",
        },
      ],
    },
  ],
};

const CAPTURE_NODE: GalaxyNode = {
  id: "capture",
  label: "内容抓取",
  shortLabel: "抓取",
  tagline: "把公开内容收进素材池",
  href: "/admin/capture",
  icon: "search",
  summary: describeCapture,
  planets: [
    {
      id: "items",
      label: "素材列表",
      summary: "抓到的公开内容，可转成草稿。",
      satellites: [
        {
          id: "capture-items",
          label: "待处理素材",
          description: "B站与公众号单篇都在这里；标题在新窗口打开原文。",
          href: "/admin/capture#capture-list",
          panel: "capture-items",
          summary: describeCapture,
        },
        {
          id: "capture-wechat",
          label: "粘贴公众号链接",
          description: "一次只打开一篇，由本机 ego 浏览器按真实登录态读取。",
          href: "/admin/capture#capture-wechat",
          panel: "capture-wechat",
        },
      ],
    },
    {
      id: "runs",
      label: "最近运行",
      summary: "每轮抓取的平台、条数与失败原因。",
      satellites: [
        {
          id: "capture-runs",
          label: "抓取记录",
          description: "失败按规则停止并留原因，不换 UA、不绕验证码。",
          href: "/admin/capture#capture-runs",
          panel: "capture-runs",
          summary: describeCapture,
        },
      ],
    },
  ],
};

const PACKS_NODE: GalaxyNode = {
  id: "packs",
  label: "生成知识包",
  shortLabel: "生成",
  tagline: "把通过的题目变成可卖的包",
  href: "/admin/generated-packs",
  icon: "file",
  summary: describePacks,
  planets: [
    {
      id: "approved",
      label: "已通过需求",
      summary: "审核通过的题目在这里排队生成。",
      satellites: [
        {
          id: "packs-approved",
          label: "可生成题目",
          description: "每行点一次「生成知识包」，每次追加一版，不覆盖旧结果。",
          href: "/admin/generated-packs#pack-approved",
          panel: "packs-approved",
          summary: describeDemand,
        },
      ],
    },
    {
      id: "generated",
      label: "生成记录",
      summary: "已经生成的知识包与依据。",
      satellites: [
        {
          id: "packs-list",
          label: "生成列表",
          description: "带「生成内容」标记，不自动打分、不自动进内库。",
          href: "/admin/generated-packs#pack-list",
          panel: "packs-list",
          summary: describePacks,
        },
      ],
    },
    {
      id: "external",
      label: "外库草稿",
      summary: "把知识包存进知识库后，成为外库资产。",
      satellites: [
        {
          id: "packs-external",
          label: "外库资产",
          description: "人工点「存进知识库」才入库；入库后不打分、不送六维评估。",
          href: "/workspace?type=asset&library=external&view=list",
          panel: "packs-external",
          summary: describePacks,
        },
      ],
    },
  ],
};

const DELIVERY_NODE: GalaxyNode = {
  id: "delivery",
  label: "交付与经营",
  shortLabel: "交付",
  tagline: "卖什么、怎么交付、有没有回本",
  href: "/admin/delivery",
  icon: "archive",
  summary: describeDelivery,
  planets: [
    {
      id: "overview",
      label: "本月概览",
      summary: "本月收入、开支、净额与回本进度。",
      satellites: [
        {
          id: "delivery-overview",
          label: "收支概览",
          description: "先看净额和还差几单够本；月目标按现有口径算。",
          href: "/admin/delivery#delivery-overview",
          panel: "delivery-overview",
          summary: describeDelivery,
        },
        {
          id: "delivery-daily",
          label: "每日收支",
          description: "本月每天的收支折线，按记账数据生成。",
          href: "/admin/delivery#delivery-daily",
          panel: "delivery-daily",
          summary: describeDelivery,
        },
      ],
    },
    {
      id: "orders",
      label: "订单归因",
      summary: "订单对回商品与资产，避免只记一个总数。",
      satellites: [
        {
          id: "delivery-orders",
          label: "订单列表",
          description: "订单按标题匹配商品；匹配不上时保留原文，不硬猜。",
          href: "/admin/delivery#delivery-orders",
          panel: "delivery-orders",
          summary: describeDelivery,
        },
      ],
    },
    {
      id: "listing-assets",
      label: "商品 ↔ 资产",
      summary: "一件商品对应哪份知识包 / 资产。",
      satellites: [
        {
          id: "delivery-listing-assets",
          label: "关联关系",
          description: "从商品回看资产；关系只读，改资产仍回工作台。",
          href: "/admin/delivery#delivery-listing-assets",
          panel: "delivery-listing-assets",
          summary: describeDelivery,
        },
      ],
    },
    {
      id: "costs",
      label: "经营开支",
      summary: "渠道费、工具费等经营开支。",
      satellites: [
        {
          id: "delivery-operating-costs",
          label: "开支记录",
          description: "开支按分类记，回本分析读同一份数据。",
          href: "/admin/delivery#delivery-costs",
          panel: "delivery-operating-costs",
          summary: describeDelivery,
        },
      ],
    },
    {
      id: "model-cost",
      label: "花费",
      summary: "模型余额与消耗，按渠道轮询。",
      summarySource: describeCosts,
      satellites: [
        {
          id: "cost-balance",
          label: "余额",
          description: "最近一次成功快照的余额；超过 30 分钟标数据滞后。",
          href: "/admin/delivery#delivery-model-cost",
          panel: "cost-balance",
          summary: describeCosts,
        },
        {
          id: "cost-today",
          label: "今日消耗",
          description: "按当天余额差计算；充值单独计，不冲减消耗。",
          href: "/admin/delivery#delivery-model-cost",
          panel: "cost-today",
          summary: describeCosts,
        },
        {
          id: "cost-seven-day",
          label: "近 7 天",
          description: "近 7 天每日消耗与充值；跨天重置，不累计到无限长。",
          href: "/admin/delivery#delivery-model-cost",
          panel: "cost-seven-day",
          summary: describeCosts,
        },
      ],
    },
  ],
};

/** 自媒体运营页的锚点说明。行星来自 `MEDIA_GROUPS`，不另写分组。 */
const MEDIA_SATELLITE_COPY: Record<string, { label: string; description: string }> = {
  "media-structures": {
    label: "结构模板",
    description: "公开样本只拆结构、不搬正文；激活模板按平台注入文案生成。",
  },
  "media-video": {
    label: "视频工位",
    description: "脚本、字幕与分镜在工位里生成；真实发布仍未验证。",
  },
  "media-episodes": {
    label: "内容与发布",
    description: "一期内容的目标平台、文案、配图与发布记录都在这里。",
  },
  "media-leads": {
    label: "线索与需求",
    description: "评论线索匿名保存，转成待审核需求后才算题目。",
  },
  "media-asset-publish": {
    label: "选资产发布",
    description: "从资产起一期，一次生成多个平台的文案。",
  },
  "media-login-status": {
    label: "登录状态",
    description: "只读探活；拿不到就记未知，不猜成未登录。",
  },
  "media-health": {
    label: "运行状态",
    description: "桥接、运营循环与看门狗的心跳；失败不拖垮页面。",
  },
  "media-rules": {
    label: "运营规则",
    description: "自动发布与需求自动通过默认关闭，打开与撤回都留痕。",
  },
  "media-platforms": {
    label: "平台",
    description: "小红书、公众号、抖音图文可用；视频号视频只登记。",
  },
  "media-overview": {
    label: "今日概览",
    description: "今天的发布、阅读、互动与待处理线索。",
  },
  "media-data": {
    label: "作品数据",
    description: "近 7 天作品指标；自动采集不覆盖人工登记。",
  },
  "media-feedback": {
    label: "数据反馈",
    description: "阅读与互动用来复盘选题，不直接给资产打分。",
  },
};

const MEDIA_NODE: GalaxyNode = {
  id: "media",
  label: "自媒体运营",
  shortLabel: "自媒体",
  tagline: "生产、发布、数据三段",
  href: "/admin/media",
  icon: "operations",
  summary: describeMedia,
  planets: MEDIA_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    summary: group.summary,
    summarySource: describeMedia,
    satellites: group.anchors.map((anchor) => {
      const copy = MEDIA_SATELLITE_COPY[anchor] ?? {
        label: anchor,
        description: `跳到「${group.label}」里的对应区块。`,
      };
      return {
        id: anchor,
        label: copy.label,
        description: copy.description,
        href: `/admin/media#${anchor}`,
        panel: anchor,
        summary: describeMedia,
      };
    }),
  })),
};

export const OPERATIONS_GALAXY: readonly GalaxyNode[] = [
  AI_NEWS_NODE,
  DEMAND_NODE,
  PACKS_NODE,
  MEDIA_NODE,
  DELIVERY_NODE,
  CAPTURE_NODE,
];

export function nodeById(id: string | null | undefined): GalaxyNode | null {
  if (!id) return null;
  return OPERATIONS_GALAXY.find((node) => node.id === id) ?? null;
}

export function planetById(
  node: GalaxyNode | null | undefined,
  id: string | null | undefined,
): GalaxyPlanet | null {
  if (!node || !id) return null;
  return node.planets.find((planet) => planet.id === id) ?? null;
}

export function satelliteById(
  planet: GalaxyPlanet | null | undefined,
  id: string | null | undefined,
): GalaxySatellite | null {
  if (!planet || !id) return null;
  return planet.satellites.find((satellite) => satellite.id === id) ?? null;
}

/** 卫星摘要：卫星 > 行星 > 节点。 */
export function summaryFor(
  node: GalaxyNode,
  planet: GalaxyPlanet,
  satellite: GalaxySatellite,
): GalaxySummary | null {
  return satellite.summary ?? planet.summarySource ?? node.summary ?? null;
}

/* ------------------------------------------------------------------ */
/* 布局与导航的纯计算                                                 */
/* ------------------------------------------------------------------ */

export interface RingPoint {
  /** 百分比坐标（0–100），直接写进 inline style。 */
  x: number;
  y: number;
  /** 弧度，0 = 正右，-90° = 正上。 */
  angle: number;
}

const DEG = Math.PI / 180;

export function ringAngle(index: number, count: number, startDeg = -90): number {
  if (count <= 0) return startDeg * DEG;
  return (startDeg + (360 / count) * index) * DEG;
}

export function ringPoint(
  index: number,
  count: number,
  radius = 38,
  startDeg = -90,
): RingPoint {
  const angle = ringAngle(index, count, startDeg);
  return {
    x: 50 + Math.cos(angle) * radius,
    y: 50 + Math.sin(angle) * radius,
    angle,
  };
}

/** 相邻节点之间的顺时针圆弧路径（viewBox 0 0 100 100）。 */
export function ringArcPath(
  fromIndex: number,
  toIndex: number,
  count: number,
  radius = 38,
  shrinkDeg = 5,
): string {
  const from = ringAngle(fromIndex, count) + shrinkDeg * DEG;
  const to = ringAngle(toIndex, count) - shrinkDeg * DEG;
  const x0 = 50 + Math.cos(from) * radius;
  const y0 = 50 + Math.sin(from) * radius;
  const x1 = 50 + Math.cos(to) * radius;
  const y1 = 50 + Math.sin(to) * radius;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${radius} ${radius} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** 跨环弦（capture → demand）：直线，两端各留 4 个单位。 */
export function chordPath(
  from: RingPoint,
  to: RingPoint,
  shrink = 4,
): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const x0 = from.x + ux * shrink;
  const y0 = from.y + uy * shrink;
  const x1 = to.x - ux * shrink;
  const y1 = to.y - uy * shrink;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/**
 * 词云落点：黄金角螺旋，确定性、无需测量。
 * `index` 从 0 开始；越靠前的词越靠近圆心。
 */
export function cloudWordPoint(
  index: number,
  count: number,
  maxRadius = 40,
): RingPoint {
  const golden = 137.508 * DEG;
  const angle = index * golden - Math.PI / 2;
  const step = count > 1 ? Math.sqrt(index / (count - 1)) * maxRadius : 0;
  return {
    x: 50 + Math.cos(angle) * step,
    y: 50 + Math.sin(angle) * step,
    angle,
  };
}

export interface BreadcrumbItem {
  label: string;
  /** 可点返回的层级；`null` 表示当前层不可点。 */
  target: "river" | "system" | "moon" | null;
}

export function buildBreadcrumb(input: {
  level: "river" | "system" | "moon";
  node: GalaxyNode | null;
  planet: GalaxyPlanet | null;
}): BreadcrumbItem[] {
  const items: BreadcrumbItem[] = [{ label: "河系", target: "river" }];
  if (input.node) {
    items.push({
      label: input.node.label,
      target: input.level === "system" ? null : "system",
    });
  }
  if (input.planet) {
    items.push({
      label: input.planet.label,
      target: input.level === "moon" ? null : "moon",
    });
  }
  return items;
}

/** 移动端断点：与 CSS 的 `max-width: 720px` 保持一致。 */
export const OPERATIONS_MOBILE_QUERY = "(max-width: 720px)";
export const OPERATIONS_MOBILE_MAX_WIDTH = 720;

export function isMobileOperationsViewport(width: number): boolean {
  return width <= OPERATIONS_MOBILE_MAX_WIDTH;
}

/* ------------------------------------------------------------------ */
/* 3D 河系（ADR-111）：构图与轨道                                      */
/* ------------------------------------------------------------------ */

/**
 * 河系在容器里的构图。与首页共用相机参数（fov / distance / tilt），
 * 只把中心放回画面中央，盘面略小一点，给六个节点与雷达留边。
 *
 * ADR-116：中心从 0.53 抬到 0.5，黑洞在视口上下居中；节点改小球后
 * 占位比原来的悬浮卡片小，底部不再被裁切。
 *
 * ADR-130（条目 72）：记忆缩放 127% 时，最下方的节点星球仍会探出画布
 * 下缘。把中心抬到 0.42，并把纵向构图余量从 0.49 收到 0.47；镜头仍
 * 追着星系中心，屏幕上的整体上移由场景的 `setViewOffset` 完成。
 */
export const OPERATIONS_COMPOSITION = {
  desktop: { centerX: 0.5, centerY: 0.42, fill: 0.47, rollDeg: -12 },
  mobile: { centerX: 0.5, centerY: 0.42, fill: 0.62, rollDeg: -18 },
} as const;

/**
 * 高度约束时，节点轨道占「整个视口高度」的比例上限（ADR-130）。
 *
 * 0.49 是 ADR-116 的取值：盘面纵向半高 49% 视口高，上下各留 1%。
 * 条目 72 实测记忆缩放 127% 时底部节点仍探出 16–68px，收到 0.47 后
 * 再配合 centerY 0.42 的上移，1440×900 / 1440×1000 / 1920×1080 的
 * 最下方星球与标签都在画布内。
 */
export const RIVER_VERTICAL_FILL = 0.47;

/** 河系盘面局部坐标里，六个节点所在轨道半径、星球尺寸与词云环带。 */
export const OPERATIONS_ORBIT = {
  nodeRadius: 0.7,
  nodeLift: 0.012,
  /**
   * 节点星球的局部半径（1 = 星系半径）。河系层里是一颗有体积的发光星球，
   * 不是贴片；桌面约 94px 直径，移动端约 34px。
   */
  nodePlanetRadius: 0.075,
  /** 节点星球周围两颗极小的卫星（暗示「星系门户」）。 */
  nodeSatelliteRadius: 0.011,
  nodeSatelliteOrbit: 0.17,
  /**
   * 词云环带（ADR-121 重做）：核心词一圈贴在内层光晕外缘，次级词在
   * 外圈形成连贯的星环带。半径仍是盘面局部单位，随盘自转。
   */
  wordMinRadius: 0.365,
  wordMaxRadius: 0.54,
  wordRings: 3,
  wordFlatten: 0.94,
  wordLift: 0.1,
  /** 核心词环：贴在黑洞内层光晕（半径 0.31）外缘。 */
  wordCoreRadius: 0.315,
} as const;

/**
 * 星环词云的分层规则（ADR-121）。
 *
 * - 核心词 6–8 个：均匀贴在内层光晕外缘，字号约小词的 2.5–2.9 倍；
 * - 次级词：黄金角 + 平方根半径铺成外圈环带，低透明度；
 * - 最小间距：桌面局部坐标 0.045（约 24px 横向）、手机 0.05，避免聚堆；
 * - 总词数 60–80 由数据决定，布局本身不造词。
 */
export const OPERATIONS_WORD_LAYOUT = {
  coreMin: 6,
  coreMax: 8,
  /** 平板 / 手机放不下 8 个大词，各自收紧，仍保持两层结构。 */
  tabletCoreCount: 6,
  mobileCoreCount: 4,
  coreRadius: OPERATIONS_ORBIT.wordCoreRadius,
  /**
   * 盘面投影到屏幕后的竖直压缩比（相机俯角固定）。核心词按这个椭圆
   * 的等弧长排布，而不是按盘面等角度排布；否则左右两端在屏幕上会挤
   * 成一列（ADR-121 验收时 reduced-motion 首帧暴露）。
   */
  coreScreenFlatten: 0.42,
  secondaryMinRadius: OPERATIONS_ORBIT.wordMinRadius,
  secondaryMaxRadius: OPERATIONS_ORBIT.wordMaxRadius,
  /** 半径随 index 的平方根增长：外圈周长更大，词也更多，避免大片空洞。 */
  secondarySpiralTightness: 5.2,
  /** 局部坐标里的最小中心距；松弛只推开过近的点，不改半径带。 */
  secondaryMinDistance: 0.045,
  secondaryMinDistanceMobile: 0.05,
  /** 字号系数，乘以 `--fs-12`。 */
  coreFontScaleMin: 2.5,
  coreFontScaleMax: 2.9,
  secondaryFontScaleMin: 0.88,
  secondaryFontScaleMax: 1.1,
  /**
   * 手机竖屏：画布窄，核心词环外移、字号收一档，次级词更小更淡，
   * 保证 4 个大词与 22 个小词不互相压。桌面仍用上面的 6–8 大词。
   */
  mobileCoreRadius: 0.46,
  /**
   * 手机四个核心词的盘面角度：取六个节点（-90° 起每 60°）之间的空档，
   * 避免小屏投影后核心词正好落在节点星球上被淡出。
   */
  mobileCoreAnglesDeg: [0, 120, 180, 300],
  mobileSecondaryMinRadius: 0.4,
  mobileSecondaryMaxRadius: 0.54,
  mobileCoreFontScaleMin: 1.95,
  mobileCoreFontScaleMax: 2.2,
  mobileSecondaryFontScaleMin: 0.72,
  mobileSecondaryFontScaleMax: 0.94,
  /** 低透明度：核心 1，次级 0.70（手机 0.72，小屏更需要可读性）。
   *  条目 67：从 0.58 提到 0.70，冷色词在深空底上仍能看清。 */
  secondaryOpacity: 0.7,
  mobileSecondaryOpacity: 0.72,
  /** 核心词在远侧也不完全消失。 */
  coreDepthFloor: 0.62,
  secondaryDepthFloor: 0.5,
  /** 局部 z 厚度：投影后近大远小。 */
  coreLift: 0.055,
  secondaryLift: 0.09,
} as const;

export type OperationsWordDensity = "desktop" | "tablet" | "mobile";

/** 「核心词 / 次级词」两层；总词数不足时核心也相应减少。 */
export function resolveOperationsWordCoreCount(
  total: number,
  density: OperationsWordDensity = "desktop",
): number {
  const safe = Math.max(0, Math.floor(total));
  if (safe === 0) return 0;
  if (safe <= 4) return safe;
  const max = density === "mobile"
    ? OPERATIONS_WORD_LAYOUT.mobileCoreCount
    : density === "tablet"
      ? OPERATIONS_WORD_LAYOUT.tabletCoreCount
      : OPERATIONS_WORD_LAYOUT.coreMax;
  if (safe < 18) return Math.min(max, Math.max(3, Math.round(safe * 0.3)));
  return max;
}

/** 核心词字号系数（乘以 `--fs-12`）。次级词见 `secondaryWordFontScale`。 */
export function coreWordFontScale(
  weight: number,
  density: OperationsWordDensity = "desktop",
): number {
  const safe = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  const min = density === "mobile"
    ? OPERATIONS_WORD_LAYOUT.mobileCoreFontScaleMin
    : OPERATIONS_WORD_LAYOUT.coreFontScaleMin;
  const max = density === "mobile"
    ? OPERATIONS_WORD_LAYOUT.mobileCoreFontScaleMax
    : OPERATIONS_WORD_LAYOUT.coreFontScaleMax;
  return min + (max - min) * safe;
}

/** 次级词字号系数（乘以 `--fs-12`）。 */
export function secondaryWordFontScale(
  weight: number,
  density: OperationsWordDensity = "desktop",
): number {
  const safe = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  const min = density === "mobile"
    ? OPERATIONS_WORD_LAYOUT.mobileSecondaryFontScaleMin
    : OPERATIONS_WORD_LAYOUT.secondaryFontScaleMin;
  const max = density === "mobile"
    ? OPERATIONS_WORD_LAYOUT.mobileSecondaryFontScaleMax
    : OPERATIONS_WORD_LAYOUT.secondaryFontScaleMax;
  return min + (max - min) * safe;
}

/**
 * 星环词云的热力色阶（条目 67）：颜色只表达热度，不跟主题走。
 *
 * 权重已经归一化到 0–1，字号同时按权重放大。五个档位固定为暖白 → 暖金
 * → 紫粉 → 蓝紫 → 灰紫；相邻档位在深空底色上可肉眼区分，最低档也保持
 * 足够亮度，不会低到看不清。颜色不读 `--cosmic-accent`，切主题不变。
 */
export interface OperationsWordHeat {
  /** 0 = 最热，4 = 最冷。 */
  tier: number;
  /** 文字颜色（固定色值，与主题无关）。 */
  color: string;
  /** 核心词光晕；次级词只用文字本身的对比度。 */
  glow: string;
  /** 更外圈的柔光。 */
  glowSoft: string;
  /** 图例 / 无障碍短标签。 */
  label: string;
}

export const OPERATIONS_WORD_HEAT_TIERS: readonly OperationsWordHeat[] = [
  { tier: 0, color: "#FFF3E2", glow: "rgba(255, 220, 178, 0.72)", glowSoft: "rgba(255, 198, 138, 0.28)", label: "最热" },
  { tier: 1, color: "#FFC574", glow: "rgba(255, 176, 82, 0.55)", glowSoft: "rgba(255, 160, 60, 0.22)", label: "热" },
  { tier: 2, color: "#F0A6DE", glow: "rgba(232, 138, 214, 0.46)", glowSoft: "rgba(220, 120, 200, 0.2)", label: "温" },
  { tier: 3, color: "#AEB6FF", glow: "rgba(150, 162, 255, 0.4)", glowSoft: "rgba(132, 146, 255, 0.18)", label: "凉" },
  { tier: 4, color: "#B6BED8", glow: "rgba(146, 156, 190, 0.32)", glowSoft: "rgba(126, 136, 176, 0.16)", label: "冷" },
] as const;

/**
 * 权重 → 热力档位。前三名强制最亮（即使权重差距很小，也保证主次一眼
 * 可见）；其余按权重阈值分档，权重与 rank 同向（后端按分数排序）。
 */
export function resolveOperationsWordHeat(
  weight: number,
  rank: number,
): OperationsWordHeat {
  const safeWeight = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  const safeRank = Number.isFinite(rank)
    ? Math.max(1, Math.floor(rank))
    : Number.MAX_SAFE_INTEGER;

  if (safeRank <= 3 || safeWeight >= 0.82) return OPERATIONS_WORD_HEAT_TIERS[0]!;
  if (safeWeight >= 0.6) return OPERATIONS_WORD_HEAT_TIERS[1]!;
  if (safeWeight >= 0.42) return OPERATIONS_WORD_HEAT_TIERS[2]!;
  if (safeWeight >= 0.26) return OPERATIONS_WORD_HEAT_TIERS[3]!;
  return OPERATIONS_WORD_HEAT_TIERS[4]!;
}

/** 点词去「需求主题 → 选题雷达」，并把词带在查询里。 */
export function demandRadarWordHref(word: string): string {
  const trimmed = word.normalize("NFKC").trim();
  const query = trimmed ? `?keyword=${encodeURIComponent(trimmed)}` : "";
  return `/admin/demand-topics${query}#demand-radar`;
}

/**
 * 六个节点星球各自固定的配色（ADR-116）。
 *
 * 不跟主题变：深空里六颗星体需要一眼区分，「AI 热点」不是今天的蓝、
 * 「需求主题」不是今天的琥珀，下一次换主题就认不出来。色相只表达身份，
 * 明暗与光晕仍由场景按距离和悬停调整。
 */
export const OPERATIONS_NODE_COLORS: Record<
  OperationsNodeId,
  { core: string; accent: string; deep: string }
> = {
  "ai-news": { core: "#7DD3FC", accent: "#BAE6FD", deep: "#0E7490" },
  demand: { core: "#FBBF24", accent: "#FDE68A", deep: "#B45309" },
  packs: { core: "#C4B5FD", accent: "#DDD6FE", deep: "#6D28D9" },
  media: { core: "#F472B6", accent: "#FBCFE8", deep: "#BE185D" },
  delivery: { core: "#34D399", accent: "#A7F3D0", deep: "#047857" },
  capture: { core: "#60A5FA", accent: "#BFDBFE", deep: "#1D4ED8" },
};

export type OperationsLabelAlign = "start" | "center" | "end";

/**
 * 节点标签相对星球的横向对齐：靠近画布左右边时改为贴边对齐，
 * 避免词 / 星球转到边缘时标签被裁掉。纯函数，便于测试。
 */
export function resolveOperationsLabelAlign(
  centerX: number,
  width: number,
  edge = 96,
): OperationsLabelAlign {
  if (!Number.isFinite(centerX) || !Number.isFinite(width) || width <= 0) {
    return "center";
  }
  if (centerX < edge) return "start";
  if (centerX > width - edge) return "end";
  return "center";
}

export function resolveOperationsComposition(input: {
  aspect: number;
  mobile: boolean;
}): GalaxyComposition {
  const aspect = Number.isFinite(input.aspect)
    ? Math.min(3.6, Math.max(0.3, input.aspect))
    : 1.6;
  const camera = GALAXY_CONFIG.camera;
  const preset = input.mobile ? OPERATIONS_COMPOSITION.mobile : OPERATIONS_COMPOSITION.desktop;

  const visibleHeight = 2 * camera.distance * Math.tan((camera.fovDeg * DEG) / 2);
  const visibleWidth = visibleHeight * aspect;
  const facingRad = GALAXY_CONFIG.facingDeg * DEG;
  const tiltRad = camera.tiltDeg * DEG;

  // ADR-116：宽度构图只适合 16:10 左右。超宽屏按宽度放大后，盘面在竖直
  // 方向会超出画布——六个节点里最靠近相机的那颗被底边裁掉。这里同时用
  // 高度约束：节点轨道 + 星球本体必须留在画布内，宽屏因此略微缩小盘面。
  const tiltSin = Math.abs(Math.sin(tiltRad));
  const verticalExtent =
    OPERATIONS_ORBIT.nodeRadius * tiltSin + OPERATIONS_ORBIT.nodePlanetRadius * 1.2;
  const widthScale = preset.fill * visibleWidth;
  // ADR-130：0.49 → 0.47。127% 记忆缩放下，最下方节点星球在 16:9 / 16:10
  // 视口仍会探出底边约 0.5–1.5%；收 4% 纵向余量后，上移构图留出安全边。
  const heightScale = (visibleHeight * RIVER_VERTICAL_FILL) / verticalExtent;

  return {
    visibleHeight,
    visibleWidth,
    scale: Math.min(widthScale, heightScale),
    offsetX: (preset.centerX - 0.5) * visibleWidth,
    offsetY: (0.5 - preset.centerY) * visibleHeight,
    tiltRad,
    rollRad: preset.rollDeg * DEG,
    facingRad,
    spinSign: Math.abs(facingRad % (Math.PI * 2)) > Math.PI / 2 ? -1 : 1,
  };
}

export interface OrbitPoint {
  x: number;
  y: number;
  z: number;
  /** 弧度，0 = 正右，-90° = 正上。 */
  angle: number;
}

/** 第 `index` 个节点在盘面局部坐标里的位置（从正上方顺时针）。 */
export function nodeOrbitPoint(
  index: number,
  count: number,
  radius: number = OPERATIONS_ORBIT.nodeRadius,
): OrbitPoint {
  const angle = ringAngle(index, count);
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    z: OPERATIONS_ORBIT.nodeLift,
    angle,
  };
}

/**
 * 星环词云的确定性落点（ADR-121）。
 *
 * 分两层：
 * - 核心词（前 `coreCount` 个）均匀贴在内层光晕外缘，角度错开半格；
 * - 次级词用黄金角 + 半径平方根铺在外圈，形成连贯的环带，再做少量
 *   排斥松弛保证最小中心距。
 *
 * 不读 DOM、不测量文字，场景与降级布局共用同一份结果。
 */
export interface OperationsWordPlacement {
  index: number;
  /** 是否核心词（前 `coreCount` 个）。 */
  core: boolean;
  x: number;
  y: number;
  z: number;
  /** 弧度，0 = 正右，-90° = 正上。 */
  angle: number;
}

const TAU = Math.PI * 2;

function clampRadius(
  point: { x: number; y: number },
  min: number,
  max: number,
): { x: number; y: number } {
  const flatten = OPERATIONS_ORBIT.wordFlatten;
  const radial = Math.hypot(point.x, point.y / flatten);
  if (radial <= 0.0001) return point;
  const clamped = Math.min(max, Math.max(min, radial));
  if (clamped === radial) return point;
  return {
    x: (point.x / radial) * clamped,
    y: (point.y / radial) * clamped,
  };
}

/**
 * 在投影椭圆上取 `count` 个尽量分散的角度。
 *
 * 盘面是圆的，但相机俯视后会压成椭圆；等角度会让左右两端在屏幕上挤成
 * 一列，等弧长又会在椭圆尖端的曲率里挤成一小段。这里改用最远点采样：
 * 每次挑一个离已选点最远的候选角度，按屏幕欧氏距离均匀铺开。
 */
function spreadCoreAngles(count: number, flatten: number): number[] {
  const candidates = 720;
  const points = Array.from({ length: candidates }, (_, index) => {
    const angle = (index / candidates) * TAU;
    return { x: Math.cos(angle), y: Math.sin(angle) * flatten };
  });
  const chosen: number[] = [0];
  const distances = points.map((point) =>
    Math.hypot(point.x - points[0]!.x, point.y - points[0]!.y));
  while (chosen.length < count) {
    let bestIndex = 0;
    let bestDistance = -1;
    for (let index = 0; index < candidates; index += 1) {
      if (distances[index]! > bestDistance + 1e-9) {
        bestDistance = distances[index]!;
        bestIndex = index;
      }
    }
    chosen.push(bestIndex);
    const picked = points[bestIndex]!;
    for (let index = 0; index < candidates; index += 1) {
      const point = points[index]!;
      distances[index] = Math.min(
        distances[index]!,
        Math.hypot(point.x - picked.x, point.y - picked.y),
      );
    }
  }
  return chosen.map((index) => (index / candidates) * TAU);
}

/**
 * 生成 `count` 个词的盘面局部坐标；`coreCount` 为前多少个是核心词。
 * 二次复杂度只在这一个纯函数里跑一次（最多 80 个点）。
 */
export function operationsWordPlacements(
  count: number,
  coreCount: number,
  density: OperationsWordDensity = "desktop",
): OperationsWordPlacement[] {
  const total = Math.max(0, Math.floor(count));
  if (total === 0) return [];
  const core = Math.min(total, Math.max(0, Math.floor(coreCount)));
  const layout = OPERATIONS_WORD_LAYOUT;
  const mobile = density === "mobile";
  const coreRadius = mobile ? layout.mobileCoreRadius : layout.coreRadius;
  const secondaryMinRadius = mobile
    ? layout.mobileSecondaryMinRadius
    : layout.secondaryMinRadius;
  const secondaryMaxRadius = mobile
    ? layout.mobileSecondaryMaxRadius
    : layout.secondaryMaxRadius;
  const flatten = OPERATIONS_ORBIT.wordFlatten;
  const golden = 137.508 * DEG;
  const placements: OperationsWordPlacement[] = [];

  const coreAngles = mobile && core === layout.mobileCoreCount
    ? layout.mobileCoreAnglesDeg.map((angle) => angle * DEG)
    : spreadCoreAngles(core, layout.coreScreenFlatten);

  for (let index = 0; index < core; index += 1) {
    const angle = coreAngles[index]!;
    const lift = ((index * 0.6180339887498949) % 1) * 2 - 1;
    placements.push({
      index,
      core: true,
      x: Math.cos(angle) * coreRadius,
      y: Math.sin(angle) * coreRadius * flatten,
      z: lift * layout.coreLift,
      angle,
    });
  }

  const secondaryCount = total - core;
  const secondary: OperationsWordPlacement[] = [];
  for (let index = 0; index < secondaryCount; index += 1) {
    const t = secondaryCount === 1 ? 0.5 : (index + 0.5) / secondaryCount;
    const radius = secondaryMinRadius
      + (secondaryMaxRadius - secondaryMinRadius) * Math.sqrt(t);
    // 半径越大角度再拧一点，读起来是旋臂带，不是同心圆点阵。
    const angle = index * golden - Math.PI / 2
      + (radius - secondaryMinRadius) * layout.secondarySpiralTightness;
    const lift = ((index * 0.6180339887498949 + 0.31) % 1) * 2 - 1;
    secondary.push({
      index: core + index,
      core: false,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius * flatten,
      z: lift * layout.secondaryLift,
      angle,
    });
  }

  // 最小间距松弛：只推开过近的点，并保持半径带不被撑破。
  const minDistance = mobile
    ? layout.secondaryMinDistanceMobile
    : layout.secondaryMinDistance;
  for (let pass = 0; pass < 20; pass += 1) {
    let moved = false;
    for (let a = 0; a < secondary.length; a += 1) {
      for (let b = a + 1; b < secondary.length; b += 1) {
        const pointA = secondary[a]!;
        const pointB = secondary[b]!;
        const dx = pointB.x - pointA.x;
        const dy = (pointB.y - pointA.y) * flatten;
        const distance = Math.hypot(dx, dy);
        if (distance >= minDistance || distance < 0.0001) continue;
        moved = true;
        const push = (minDistance - distance) * 0.5;
        const ux = dx / distance;
        const uy = dy / distance;
        pointA.x -= ux * push;
        pointA.y -= (uy * push) / flatten;
        pointB.x += ux * push;
        pointB.y += (uy * push) / flatten;
        const clampedA = clampRadius(
          pointA,
          secondaryMinRadius,
          secondaryMaxRadius,
        );
        pointA.x = clampedA.x;
        pointA.y = clampedA.y;
        const clampedB = clampRadius(
          pointB,
          secondaryMinRadius,
          secondaryMaxRadius,
        );
        pointB.x = clampedB.x;
        pointB.y = clampedB.y;
        pointA.angle = Math.atan2(pointA.y / flatten, pointA.x);
        pointB.angle = Math.atan2(pointB.y / flatten, pointB.x);
      }
    }
    if (!moved) break;
  }

  placements.push(...secondary);
  return placements;
}

/**
 * 兼容旧调用的单点版本：按默认核心词数取第 `index` 个落点。
 * 新代码优先用 `operationsWordPlacements`，一次算完整张词云。
 */
export function wordOrbitPoint(
  index: number,
  count: number,
  coreCount: number = resolveOperationsWordCoreCount(count, "desktop"),
): OrbitPoint {
  const safeIndex = Math.max(0, Math.floor(index));
  const placements = operationsWordPlacements(count, coreCount);
  return placements[safeIndex] ?? {
    x: 0,
    y: 0,
    z: 0,
    angle: -Math.PI / 2,
  };
}

/* ------------------------------------------------------------------ */
/* 星系 / 地月 3D 层（ADR-112）                                        */
/* ------------------------------------------------------------------ */

/**
 * 河系 → 星系 / 星系 → 河系的相机转场时长（ADR-128，条目 70）。
 *
 * 点击节点后相机沿节点方向飞入，转场走完再切到星系视图；返回时反向
 * 缩小。`prefers-reduced-motion` 下不跑转场，直接切层。
 */
export const OPERATIONS_LEVEL_FLIGHT_MS = 780;

/**
 * 星系视图与地月视图的局部尺寸，单位与河系盘面一致（1 = 星系半径），
 * 由 `resolveOperationsComposition().scale` 换算成世界单位（ADR-112）。
 *
 * 这里是唯一的尺寸来源：场景建星体、算相机距离、纯函数测试都读它。
 */
export const OPERATIONS_SYSTEM = {
  /** 恒星半径。比行星大一个量级，屏幕上是明确的体积球。 */
  starRadius: 0.085,
  /** 子区域行星的公转轨道范围（本地单位）。 */
  planetOrbitMin: 0.21,
  planetOrbitMax: 0.4,
  planetRadiusMin: 0.022,
  planetRadiusMax: 0.031,
  /** 每颗行星轨道面相对星系盘面的额外倾角（弧度）：轨道不是同一平面。 */
  orbitInclinationMin: 0.08,
  orbitInclinationMax: 0.26,
  /** 基准公转周期（秒）；不同轨道略有差异。 */
  orbitPeriodSeconds: 92,
  /** 地月层：卫星绕行星的轨道半径与卫星半径。 */
  satelliteOrbitRadius: 0.125,
  satelliteOrbitJitter: 0.014,
  satelliteRadius: 0.0085,
  /** 卫星轨道相对星系盘面的额外倾角，让地月也看得出纵深。 */
  satelliteInclination: 0.4,
  satellitePeriodSeconds: 46,
  /** 相机把外圈轨道放进画面的比例；余量留给外侧标签。 */
  cameraFill: 0.68,
  moonCameraFill: 0.8,
  /**
   * 星系落点：恒星直径占视口高度的目标比例（ADR-130，条目 72）。
   *
   * 旧默认机位只占约 14–20%，点进去像「退后看了一眼」。0.30 让恒星
   * 在稳定后约占总高的 30%（100% 缩放），记忆 87% 缩放时约 26%。
   */
  starScreenFill: 0.3,
  /**
   * 落点最多比「装下最外圈轨道」的机位再拉近多少（1 = 不拉近）。
   *
   * 桌面 0.62：星系数值按 127% 缩放约放大 1.6 倍，最外圈行星仍留在
   * 画布内（横向构图余量约 92%）。手机竖屏受宽度限制，轨道本身已很
   * 窄，取 0.8 避免把行星推出画布。
   */
  landingMaxCloseness: 0.62,
  mobileLandingMaxCloseness: 0.8,
  /** 轨道面在屏幕上的纵向投影系数：星系盘面 64° 倾角 + 层内附加倾角。 */
  orbitVerticalSquash: 0.55,
  moonVerticalSquash: 0.78,
  /** 相机不可能比这更近，避免低宽高比时钻进行星。 */
  cameraMinDistance: 1.72,
  /** 悬停时球体放大的比例。 */
  hoverScale: 0.08,
} as const;

export interface SystemBodyPlacement {
  /** 轨道半径（本地单位）。 */
  orbitRadius: number;
  /** 球体半径（本地单位）。 */
  radius: number;
  /** 轨道面倾角（弧度），绕 X 轴。 */
  inclination: number;
  /** 初始相位（弧度），0 = 正右。 */
  phase: number;
  /** 公转周期（秒）；不同轨道不完全相同。 */
  periodSeconds: number;
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/**
 * 第 `index` 颗子区域行星的轨道参数：轨道半径按数量在 min–max 之间铺开，
 * 行星半径、倾角与周期用确定性的小差异，避免一眼看出复制粘贴。
 */
export function systemPlanetPlacement(
  index: number,
  count: number,
): SystemBodyPlacement {
  const safeCount = Math.max(1, Math.floor(count));
  const safeIndex = Math.min(safeCount - 1, Math.max(0, Math.floor(index)));
  const orbitT = safeCount === 1 ? 0.58 : safeIndex / (safeCount - 1);
  const radiusT = safeCount === 1 ? 0.6 : ((safeIndex * 5) % safeCount) / Math.max(1, safeCount - 1);
  const inclinationT = ((safeIndex * 3) % 4) / 3;

  return {
    orbitRadius: OPERATIONS_SYSTEM.planetOrbitMin
      + (OPERATIONS_SYSTEM.planetOrbitMax - OPERATIONS_SYSTEM.planetOrbitMin) * orbitT,
    radius: OPERATIONS_SYSTEM.planetRadiusMin
      + (OPERATIONS_SYSTEM.planetRadiusMax - OPERATIONS_SYSTEM.planetRadiusMin)
        * (0.25 + 0.75 * clamp01(radiusT)),
    inclination: OPERATIONS_SYSTEM.orbitInclinationMin
      + (OPERATIONS_SYSTEM.orbitInclinationMax - OPERATIONS_SYSTEM.orbitInclinationMin)
        * inclinationT,
    // 等角铺开，首帧的标签不会挤成一团；周期略有差异。
    phase: -Math.PI / 2 + (Math.PI * 2 * safeIndex) / safeCount,
    periodSeconds: OPERATIONS_SYSTEM.orbitPeriodSeconds
      + ((safeIndex * 7) % 5) * 3 - 6,
  };
}

/**
 * 轨道上的位置（本地单位，XY 为轨道面、Z 为倾角带来的纵深）。
 * 同一个秒数永远得到同一个位置，场景与测试共用。
 */
export function systemOrbitPoint(
  placement: SystemBodyPlacement,
  seconds: number,
): OrbitPoint {
  const angle = placement.phase
    + (Math.PI * 2 * seconds) / Math.max(0.001, placement.periodSeconds);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const cosInc = Math.cos(placement.inclination);
  const sinInc = Math.sin(placement.inclination);

  return {
    x: cos * placement.orbitRadius,
    y: sin * placement.orbitRadius * cosInc,
    z: sin * placement.orbitRadius * sinInc,
    angle,
  };
}

export type SatellitePlacement = SystemBodyPlacement;

/** 地月层：卫星等角铺开在同一圈轨道附近，半径略有错开。 */
export function satellitePlacement(
  index: number,
  count: number,
): SatellitePlacement {
  const safeCount = Math.max(1, Math.floor(count));
  const safeIndex = Math.min(safeCount - 1, Math.max(0, Math.floor(index)));

  return {
    orbitRadius: OPERATIONS_SYSTEM.satelliteOrbitRadius
      + (((safeIndex * 3) % 5) - 2) * OPERATIONS_SYSTEM.satelliteOrbitJitter,
    radius: OPERATIONS_SYSTEM.satelliteRadius
      * (0.86 + 0.28 * (((safeIndex * 7) % 3) / 2)),
    inclination: OPERATIONS_SYSTEM.satelliteInclination
      + (((safeIndex * 5) % 3) - 1) * 0.16,
    phase: -Math.PI / 2 + (Math.PI * 2 * safeIndex) / safeCount,
    periodSeconds: OPERATIONS_SYSTEM.satellitePeriodSeconds,
  };
}

export function satelliteOrbitPoint(
  placement: SatellitePlacement,
  seconds: number,
): OrbitPoint {
  return systemOrbitPoint(placement, seconds);
}

/**
 * 相机距离：让「轨道 + 天体 + 一点标签余量」刚好落在画面内。
 *
 * `scale` 是河系构图系数（本地单位 → 世界单位）；`fill` 越小留白越多。
 * 轨道面是倾斜的，纵向投影会被压扁，所以分别用横向半径与
 * `orbitRadius * verticalSquash` 去卡宽高，避免为了高度白白后退。
 * 窄屏按宽度收敛，手机竖屏自动后退，不会把行星挤出画面。
 */
export function sceneCameraDistance(input: {
  aspect: number;
  scale: number;
  orbitRadius: number;
  bodyRadius: number;
  /** 轨道面纵向投影系数（0–1，1 = 正对相机）。 */
  verticalSquash?: number;
  fill?: number;
  fovDeg?: number;
  minDistance?: number;
}): number {
  const aspect = Number.isFinite(input.aspect)
    ? Math.min(3.6, Math.max(0.3, input.aspect))
    : 1.6;
  const fovDeg = input.fovDeg ?? GALAXY_CONFIG.camera.fovDeg;
  const tanHalf = Math.tan((fovDeg * DEG) / 2);
  const fill = Math.min(0.95, Math.max(0.3, input.fill ?? OPERATIONS_SYSTEM.cameraFill));
  const squash = Math.min(1, Math.max(0.1, input.verticalSquash ?? 1));
  const scale = Math.max(0.0001, input.scale);
  const padding = Math.max(0, input.bodyRadius) * 1.3;
  const horizontal = (Math.max(0, input.orbitRadius) + padding) * scale;
  const vertical = (Math.max(0, input.orbitRadius) * squash + padding) * scale;
  const needForHeight = vertical / Math.max(0.0001, tanHalf * fill);
  const needForWidth =
    horizontal / Math.max(0.0001, tanHalf * aspect * fill);

  return Math.max(
    input.minDistance ?? OPERATIONS_SYSTEM.cameraMinDistance,
    needForHeight,
    needForWidth,
  );
}

/**
 * 星系视角：装下最外圈行星轨道，同时把恒星拉到「稳定后占视口高度约
 * 30%」的落点（ADR-130，条目 72）。
 *
 * 两个约束取较远者：
 * - `starDistance`：让 `starRadius` 正好占 `starScreenFill` 视口高的距离；
 * - `fitDistance × maxCloseness`：拉近的上限，避免最外圈行星与标签被
 *   大幅裁掉。手机竖屏用更保守的 0.8。
 *
 * 落点与「无动画进入」共用本函数，所以两条路径的姿态始终一致。
 */
export function resolveSystemCameraDistance(
  aspect: number,
  scale: number,
  fill?: number,
  maxCloseness: number = OPERATIONS_SYSTEM.landingMaxCloseness,
): number {
  const fitDistance = sceneCameraDistance({
    aspect,
    scale,
    orbitRadius: OPERATIONS_SYSTEM.planetOrbitMax,
    bodyRadius: OPERATIONS_SYSTEM.planetRadiusMax,
    verticalSquash: OPERATIONS_SYSTEM.orbitVerticalSquash,
    fill: fill ?? OPERATIONS_SYSTEM.cameraFill,
    minDistance: OPERATIONS_SYSTEM.cameraMinDistance,
  });
  const tanHalf = Math.tan((GALAXY_CONFIG.camera.fovDeg * DEG) / 2);
  const starDistance =
    (OPERATIONS_SYSTEM.starRadius * Math.max(0.0001, scale))
    / Math.max(0.0001, OPERATIONS_SYSTEM.starScreenFill * tanHalf);
  const closeness = Number.isFinite(maxCloseness)
    ? Math.min(1, Math.max(0.2, maxCloseness))
    : OPERATIONS_SYSTEM.landingMaxCloseness;

  return Math.max(
    OPERATIONS_SYSTEM.cameraMinDistance,
    starDistance,
    fitDistance * closeness,
  );
}

/** 地月视角：装下最外圈卫星，同时让行星占据足够大的画面。 */
export function resolveMoonCameraDistance(
  aspect: number,
  scale: number,
  fill?: number,
): number {
  return sceneCameraDistance({
    aspect,
    scale,
    orbitRadius:
      OPERATIONS_SYSTEM.satelliteOrbitRadius
      + OPERATIONS_SYSTEM.satelliteOrbitJitter * 2,
    bodyRadius: OPERATIONS_SYSTEM.satelliteRadius,
    verticalSquash: OPERATIONS_SYSTEM.moonVerticalSquash,
    fill: fill ?? OPERATIONS_SYSTEM.moonCameraFill,
    minDistance: OPERATIONS_SYSTEM.cameraMinDistance,
  });
}
