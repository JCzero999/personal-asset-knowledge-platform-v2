"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { callJson } from "@/lib/api-fetch";
import {
  DEMAND_CHANNEL_LABEL,
  type DemandChannel,
} from "@/lib/demand-topic";
import { isLowPerformanceDevice } from "@/lib/galaxy";
import {
  describeKeywordSources,
  keywordCloudCategoryLabel,
  type KeywordCloudSourceKey,
} from "@/lib/keyword-cloud";
import { isMediaPanelId } from "@/lib/media-panels";
import { isOperationPanelId } from "@/lib/operation-panels";
import {
  OPERATIONS_GALAXY,
  OPERATIONS_LEVEL_FLIGHT_MS,
  OPERATIONS_NODE_COLORS,
  OPERATIONS_NODE_IDS,
  OPERATIONS_ORBIT,
  RIVER_DRAG_CLICK_GUARD_MS,
  RIVER_DRAG_THRESHOLD,
  RIVER_ORBIT_PITCH_SENSITIVITY,
  RIVER_ORBIT_YAW_SENSITIVITY,
  buildBreadcrumb,
  clampOrbitZoom,
  coreWordFontScale,
  demandRadarWordHref,
  nodeById,
  nodeOrbitPoint,
  operationsWordPlacements,
  orbitZoomPercent,
  planetById,
  readStoredRiverView,
  readStoredSystemView,
  resolveOperationsWordCoreCount,
  resolveOperationsWordHeat,
  resolveRiverRotationDefault,
  ringPoint,
  satelliteById,
  secondaryWordFontScale,
  stepOrbitZoom,
  summaryFor,
  writeOperationsLastHref,
  writeStoredOperationsView,
  writeStoredRiverView,
  writeStoredSystemView,
  type GalaxyNode,
  type GalaxyPlanet,
  type GalaxyQuickAction,
  type GalaxySatellite,
  type GalaxySummary,
  type OperationsCameraLevel,
  type OperationsNodeId,
  type OperationsWordDensity,
} from "@/lib/operations-galaxy";
import type {
  OperationsFrame,
  OperationsSceneView,
} from "@/lib/operations-scene";

import { Icon } from "./icon";
import {
  OperationsSceneCanvas,
  supportsWebGl,
  type OperationsSceneHandle,
} from "./operations-scene-canvas";
import { OperationsViewToggle } from "./operations-view-switch";

/**
 * 自媒体运营面板按需加载（ADR-115）：只有打开卫星抽屉时才下载面板代码，
 * 河系 / 地月首屏不带上 12 个功能区块。
 */
const MediaSatellitePanel = dynamic(
  () => import("./media-satellite-panel").then((mod) => mod.MediaSatellitePanel),
  {
    ssr: false,
    loading: () => (
      <div className="og-panel-state" role="status">
        <span className="og-entry-wait-ring" aria-hidden="true" />
        <p>正在加载功能面板…</p>
      </div>
    ),
  },
);

/**
 * 其余五个运营节点也按需加载（ADR-120）：只有打开卫星抽屉时才下载
 * 需求 / 热点 / 抓取 / 生成 / 交付的面板代码。
 */
const OperationSatellitePanel = dynamic(
  () => import("./operation-satellite-panel").then((mod) => mod.OperationSatellitePanel),
  {
    ssr: false,
    loading: () => (
      <div className="og-panel-state" role="status">
        <span className="og-entry-wait-ring" aria-hidden="true" />
        <p>正在加载功能面板…</p>
      </div>
    ),
  },
);

/**
 * 运营「河系视图」2.0（ADR-111）。
 *
 * 三层放大：河系（六环节闭环）→ 星系（节点下的子区域）→ 地月（子区域
 * 下的功能块）。第四层是右侧抽屉，只给只读摘要、少量已有接口的快捷动作
 * 和「进入功能」；不复制任何页面功能。
 *
 * 河系底层复用首页星系（`@/lib/operations-scene` 与首页共用 `galaxy.ts`
 * 的几何、着色器与相机参数），中心是带吸积盘与光子环的黑洞；六个节点
 * 固定在盘面轨道上，屏幕坐标由 3D 投影回 DOM，词云与雷达都跟着走。
 */

type Level = "river" | "system" | "moon";

const LEVEL_LABEL: Record<Level, string> = {
  river: "河系视角",
  system: "星系视角",
  moon: "地月视角",
};

const MOBILE_QUERY = "(max-width: 720px)";
const TABLET_QUERY = "(max-width: 1100px)";

/** 系统「减少动态效果」：转场与自转的默认值都以此为准。 */
function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface CloudWord {
  word: string;
  weight: number;
  category: string;
  /** 出现该词的真实来源文档数。 */
  sourceCount: number;
  /** 各来源的命中次数，按后端快照原样展示。 */
  sourceStats: Partial<Record<KeywordCloudSourceKey, number>>;
  rank: number;
  lastSeenAt: string | null;
  /** 没有快照时用的内置示例词，必须在标注里明确写「示例」。 */
  isExample: boolean;
}

interface ReviewRow {
  id: string;
  title: string;
  meta: string;
}

type SummaryState =
  | { status: "loading" | "empty" | "error" | "ok"; text: string };

/** 打开过的摘要按接口缓存；审核动作后整表失效。 */
const summaryCache = new Map<string, string>();

function clearSummaryCache(): void {
  summaryCache.clear();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 河系词云最多铺 80 个词（后端快照上限，ADR-121 不再截到 36）。 */
const RIVER_WORD_LIMIT = 80;

/** 没有快照时的内置示例词；只在标注明确写「示例」时使用，不冒充真实统计。 */
const EXAMPLE_WORDS: readonly CloudWord[] = [
  { word: "简历", weight: 1, category: "career", sourceCount: 0, sourceStats: {}, rank: 1, lastSeenAt: null, isExample: true },
  { word: "面试", weight: 0.92, category: "career", sourceCount: 0, sourceStats: {}, rank: 2, lastSeenAt: null, isExample: true },
  { word: "转行", weight: 0.84, category: "career", sourceCount: 0, sourceStats: {}, rank: 3, lastSeenAt: null, isExample: true },
  { word: "AI", weight: 0.8, category: "frontier", sourceCount: 0, sourceStats: {}, rank: 4, lastSeenAt: null, isExample: true },
  { word: "作品集", weight: 0.72, category: "career", sourceCount: 0, sourceStats: {}, rank: 5, lastSeenAt: null, isExample: true },
  { word: "公众号", weight: 0.66, category: "hot", sourceCount: 0, sourceStats: {}, rank: 6, lastSeenAt: null, isExample: true },
  { word: "副业", weight: 0.6, category: "career", sourceCount: 0, sourceStats: {}, rank: 7, lastSeenAt: null, isExample: true },
  { word: "知识库", weight: 0.54, category: "tool", sourceCount: 0, sourceStats: {}, rank: 8, lastSeenAt: null, isExample: true },
  { word: "小红书", weight: 0.48, category: "hot", sourceCount: 0, sourceStats: {}, rank: 9, lastSeenAt: null, isExample: true },
  { word: "提示词", weight: 0.42, category: "tool", sourceCount: 0, sourceStats: {}, rank: 10, lastSeenAt: null, isExample: true },
];

function readSourceStats(value: unknown): Partial<Record<KeywordCloudSourceKey, number>> {
  const row = asRecord(value);
  if (!row) return {};
  const out: Partial<Record<KeywordCloudSourceKey, number>> = {};
  for (const key of ["selected", "hot", "radar", "demand", "manual"] as const) {
    const count = row[key];
    if (typeof count === "number" && Number.isFinite(count) && count > 0) {
      out[key] = Math.round(count);
    }
  }
  return out;
}

function readCloudWords(data: unknown): CloudWord[] {
  const snapshot = asRecord(asRecord(data)?.snapshot);
  const raw = Array.isArray(snapshot?.words) ? snapshot.words : [];
  const words: CloudWord[] = [];
  for (const item of raw) {
    const row = asRecord(item);
    const word = typeof row?.word === "string" ? row.word : null;
    if (!word) continue;
    words.push({
      word,
      weight: typeof row?.weight === "number" ? row.weight : 0,
      category: typeof row?.category === "string" ? row.category : "hot",
      sourceCount: typeof row?.sourceCount === "number" ? row.sourceCount : 0,
      sourceStats: readSourceStats(row?.sourceStats),
      rank: typeof row?.rank === "number" ? row.rank : words.length + 1,
      lastSeenAt: typeof row?.lastSeenAt === "string" ? row.lastSeenAt : null,
      isExample: false,
    });
    if (words.length >= RIVER_WORD_LIMIT) break;
  }
  return words;
}

/** tooltip 的纯文本摘要：词、分类、权重与真实来源。 */
function wordTooltipMeta(word: CloudWord): string {
  const category = keywordCloudCategoryLabel(word.category);
  if (word.isExample) return `示例词 · ${category} · 还没有真实快照`;
  return `${category} · 权重 ${Math.round(Math.min(1, Math.max(0, word.weight)) * 100)}`
    + ` · 出现 ${word.sourceCount} 条来源（${describeKeywordSources(word.sourceStats)}）`;
}

function readReviewRows(action: GalaxyQuickAction, data: unknown): ReviewRow[] {
  const record = asRecord(data);
  if (action.kind === "demand-review") {
    const items = Array.isArray(record?.items) ? record.items : [];
    return items
      .flatMap((item): ReviewRow[] => {
        const row = asRecord(item);
        if (!row || typeof row.id !== "string") return [];
        const channel = typeof row.channel === "string" ? row.channel : "";
        const label = DEMAND_CHANNEL_LABEL[channel as DemandChannel] ?? channel;
        return [{
          id: row.id,
          title: typeof row.topicText === "string" ? row.topicText : "未命名题目",
          meta: label,
        }];
      })
      .slice(0, 50);
  }

  const candidates = Array.isArray(record?.candidates) ? record.candidates : [];
  return candidates
    .flatMap((item): ReviewRow[] => {
      const row = asRecord(item);
      if (!row || typeof row.id !== "string") return [];
      return [{
        id: row.id,
        title: typeof row.title === "string" ? row.title : "未命名候选",
        meta: typeof row.platform === "string" ? row.platform : "",
      }];
    })
    .slice(0, 50);
}

/**
 * 河系里任何「去功能页」的动作都先把视图偏好写成列表，并记下目标地址；
 * 这样列表页的「河系」按钮能回到河系，河系的「列表」按钮也能回到这里。
 */
function prepareListNavigation(href: string): void {
  if (typeof window === "undefined") return;
  writeStoredOperationsView(window.localStorage, "list");
  writeOperationsLastHref(window.localStorage, href);
}

function SatelliteDrawer({
  node,
  planet,
  satellite,
  canWrite,
  onClose,
}: {
  node: GalaxyNode;
  planet: GalaxyPlanet;
  satellite: GalaxySatellite;
  canWrite: boolean;
  onClose: () => void;
}) {
  const mediaPanelId =
    satellite.panel && isMediaPanelId(satellite.panel) ? satellite.panel : null;
  const operationPanelId =
    !mediaPanelId && satellite.panel && isOperationPanelId(satellite.panel)
      ? satellite.panel
      : null;
  const hasPanel = Boolean(mediaPanelId || operationPanelId);
  const summary: GalaxySummary | null = hasPanel
    ? null
    : summaryFor(node, planet, satellite);
  const [summaryState, setSummaryState] = useState<SummaryState>(() => {
    if (!summary) return { status: "empty", text: "这个功能没有单独摘要。" };
    const cached = summaryCache.get(summary.path);
    return cached ? { status: "ok", text: cached } : { status: "loading", text: "" };
  });
  const [refreshToken, setRefreshToken] = useState(0);
  const [maximized, setMaximized] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // 焦点管理（ADR-115）：打开时记住触发元素并把焦点放到关闭按钮；
  // 关闭后把焦点还回去，键盘用户不会掉到页面顶部。
  useEffect(() => {
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      restoreFocusRef.current?.focus?.();
    };
  }, []);

  useEffect(() => {
    if (!summary) return;

    let cancelled = false;
    void (async () => {
      const call = await callJson<unknown>(summary.path);
      if (cancelled) return;
      if (!call.ok) {
        setSummaryState({ status: "error", text: call.message });
        return;
      }
      const text = summary.describe(call.data);
      if (!text) {
        setSummaryState({ status: "empty", text: "暂时没有可展示的数据。" });
        return;
      }
      summaryCache.set(summary.path, text);
      setSummaryState({ status: "ok", text });
    })();

    return () => {
      cancelled = true;
    };
  }, [summary, refreshToken]);

  return (
    <aside
      className={`og-drawer${maximized ? " is-max" : ""}`}
      role="dialog"
      aria-modal="false"
      aria-labelledby="og-drawer-title"
    >
      <header className="og-drawer-head">
        <div className="og-drawer-head-main">
          <p className="og-drawer-kicker">
            {node.label} · {planet.label}
          </p>
          <h2 className="og-drawer-title" id="og-drawer-title">
            {satellite.label}
          </h2>
          <a
            className="og-drawer-fallback"
            href={satellite.href}
            onClick={() => prepareListNavigation(satellite.href)}
          >
            在列表视图中打开
          </a>
        </div>
        <div className="og-drawer-head-actions">
          <button
            type="button"
            className="og-drawer-tool"
            onClick={() => setMaximized((value) => !value)}
            aria-pressed={maximized}
            title={maximized ? "还原抽屉宽度" : "全屏显示"}
          >
            {maximized ? "还原" : "全屏"}
          </button>
          <button
            type="button"
            className="og-drawer-close"
            ref={closeRef}
            onClick={onClose}
            aria-label="关闭抽屉"
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      </header>

      <div className="og-drawer-body">
        {mediaPanelId ? (
          <MediaSatellitePanel panelId={mediaPanelId} canWrite={canWrite} />
        ) : operationPanelId ? (
          <OperationSatellitePanel panelId={operationPanelId} canWrite={canWrite} />
        ) : (
          <>
            <p className="og-drawer-desc">{satellite.description}</p>

            <section className="og-drawer-summary" aria-label="最新摘要">
              <p className="og-drawer-summary-label">最新摘要</p>
              <p
                className={`og-drawer-summary-text is-${summaryState.status}`}
                aria-live="polite"
              >
                {summaryState.status === "loading" ? "正在读取…" : summaryState.text}
              </p>
              <p className="og-drawer-summary-source">
                只读，来自现有接口；不在这里改数据。
              </p>
            </section>

            {satellite.quickAction ? (
              <QuickReview
                action={satellite.quickAction}
                canWrite={canWrite}
                onChanged={() => {
                  clearSummaryCache();
                  setRefreshToken((value) => value + 1);
                }}
              />
            ) : null}
          </>
        )}
      </div>
    </aside>
  );
}

function QuickReview({
  action,
  canWrite,
  onChanged,
}: {
  action: GalaxyQuickAction;
  canWrite: boolean;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<ReviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const call = await callJson<unknown>(action.listPath);
      if (cancelled) return;
      if (!call.ok) {
        setError(call.message);
        return;
      }
      setRows(readReviewRows(action, call.data));
      setError(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [action, nonce]);

  async function run(id: string, kind: "approve" | "dismiss") {
    if (busy) return;
    setBusy(`${id}:${kind}`);
    setError(null);
    setNotice(null);
    const call = await callJson<unknown>(action.actionPath(id), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(action.body(kind)),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setNotice(`已${action.labels[kind]}。`);
    setNonce((value) => value + 1);
    onChanged();
  }

  if (!canWrite) {
    return (
      <p className="og-drawer-empty">
        需要「修改系统设置」权限才能在抽屉里审核；可进入原页面查看。
      </p>
    );
  }

  return (
    <section className="og-drawer-review" aria-label="快捷审核">
      <p className="og-drawer-summary-label">快捷审核</p>
      {error ? (
        <p className="og-drawer-empty" role="alert">
          读取失败：{error}
        </p>
      ) : null}
      {notice ? <p className="og-drawer-notice">{notice}</p> : null}
      {rows === null && !error ? <p className="og-drawer-empty">正在读取待办…</p> : null}
      {rows && rows.length === 0 ? <p className="og-drawer-empty">没有待处理条目。</p> : null}
      {rows && rows.length > 0 ? (
        <ul className="og-review-list">
          {rows.map((row) => (
            <li className="og-review-row" key={row.id}>
              <div className="og-review-copy">
                <strong>{row.title}</strong>
                {row.meta ? <span>{row.meta}</span> : null}
              </div>
              <div className="og-review-actions">
                <button
                  type="button"
                  className="btn btn-primary og-review-button"
                  disabled={busy !== null}
                  onClick={() => void run(row.id, "approve")}
                >
                  {busy === `${row.id}:approve` ? "处理中…" : action.labels.approve}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary og-review-button"
                  disabled={busy !== null}
                  onClick={() => void run(row.id, "dismiss")}
                >
                  {busy === `${row.id}:dismiss` ? "处理中…" : action.labels.dismiss}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** 右上角圆形雷达：扫描线、方位刻度、六节点光点与当前位置。 */
function PositionRadar({
  current,
  level,
  onPick,
}: {
  current: OperationsNodeId | null;
  level: Level;
  onPick: (id: OperationsNodeId) => void;
}) {
  const count = OPERATIONS_GALAXY.length;
  const ticks = Array.from({ length: 24 }, (_, index) => index);

  return (
    <nav className="og-radar" aria-label="位置雷达">
      <span className="og-radar-title">位置雷达</span>
      <svg className="og-radar-svg" viewBox="0 0 120 120" aria-hidden="true">
        <defs>
          <radialGradient id="og-radar-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.5" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="og-radar-sweep" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.4" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <circle className="og-radar-rim" cx="60" cy="60" r="52" />
        <circle className="og-radar-ring" cx="60" cy="60" r="36" />
        <circle className="og-radar-ring" cx="60" cy="60" r="20" />
        <circle className="og-radar-core-fill" cx="60" cy="60" r="52" fill="url(#og-radar-core)" />
        {ticks.map((tick) => {
          const angle = (tick / ticks.length) * Math.PI * 2 - Math.PI / 2;
          const major = tick % 4 === 0;
          const outer = 52;
          const inner = major ? 45 : 48.5;
          return (
            <line
              key={tick}
              className={`og-radar-tick${major ? " is-major" : ""}`}
              x1={60 + Math.cos(angle) * inner}
              y1={60 + Math.sin(angle) * inner}
              x2={60 + Math.cos(angle) * outer}
              y2={60 + Math.sin(angle) * outer}
            />
          );
        })}
        <line className="og-radar-axis" x1="60" y1="10" x2="60" y2="110" />
        <line className="og-radar-axis" x1="10" y1="60" x2="110" y2="60" />
        <g className="og-radar-sweep">
          <path d="M60 60 L60 10 A50 50 0 0 1 82 15 Z" fill="url(#og-radar-sweep)" />
          <line className="og-radar-sweep-edge" x1="60" y1="60" x2="60" y2="10" />
        </g>
        <circle className="og-radar-center" cx="60" cy="60" r="3" />
      </svg>

      <span className="og-radar-level">{LEVEL_LABEL[level]}</span>

      {OPERATIONS_GALAXY.map((node, index) => {
        const point = ringPoint(index, count, 40);
        return (
          <button
            key={node.id}
            type="button"
            className={`og-radar-dot${current === node.id ? " is-current" : ""}`}
            style={{ left: `${point.x}%`, top: `${point.y}%` }}
            aria-label={`跳到${node.label}`}
            aria-current={current === node.id ? "true" : undefined}
            onClick={() => onPick(node.id)}
          >
            <span aria-hidden="true" />
          </button>
        );
      })}
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* 场景模式：服务端先按静态星河渲染，客户端只算一次                 */
/* ------------------------------------------------------------------ */

let cachedStageMode: "webgl" | "static" | null = null;

function subscribeNothing(): () => void {
  return () => {};
}

function readStageMode(): "webgl" | "static" {
  if (cachedStageMode) return cachedStageMode;
  cachedStageMode = supportsWebGl()
    && !isLowPerformanceDevice({
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    })
    ? "webgl"
    : "static";

  return cachedStageMode;
}

function readServerStageMode(): "webgl" | "static" {
  return "static";
}

/** 静态星河下的百分比坐标（与服务端首帧一致）。 */
function fallbackNodePosition(index: number, total: number) {
  const point = nodeOrbitPoint(index, total);
  return {
    left: 50 + (point.x / OPERATIONS_ORBIT.nodeRadius) * 42,
    top: 50 + (point.y / OPERATIONS_ORBIT.nodeRadius) * 18.5,
  };
}

function fallbackWordPosition(
  point: { x: number; y: number },
) {
  return {
    left: 50 + point.x * 57,
    top: 50 + point.y * 39,
  };
}

type ViewportTier = "desktop" | "tablet" | "mobile";

/** 词云密度分档：手机 26 / 平板 56 / 桌面 80，避免小屏堆叠。 */
function wordLimitForTier(tier: ViewportTier): number {
  if (tier === "mobile") return 26;
  if (tier === "tablet") return 56;
  return RIVER_WORD_LIMIT;
}

/** 响应式密度只影响显示数量；首帧按桌面渲染，挂载后再收敛。 */
function useViewportTier(): ViewportTier {
  const [tier, setTier] = useState<ViewportTier>("desktop");

  useEffect(() => {
    const mobile = window.matchMedia(MOBILE_QUERY);
    const tablet = window.matchMedia(TABLET_QUERY);
    const update = () => {
      setTier(mobile.matches ? "mobile" : tablet.matches ? "tablet" : "desktop");
    };
    update();
    mobile.addEventListener("change", update);
    tablet.addEventListener("change", update);
    return () => {
      mobile.removeEventListener("change", update);
      tablet.removeEventListener("change", update);
    };
  }, []);

  return tier;
}

export function OperationsGalaxy({ canWrite }: { canWrite: boolean }) {
  const [level, setLevel] = useState<Level>("river");
  /** 河系 ⇄ 星系相机的飞行方向；为 null 表示不在转场中（ADR-128）。 */
  const [flight, setFlight] = useState<{ dir: "in" | "out" } | null>(null);
  /** 落点后的 200ms 覆层淡入：避免词云 / 标签整块瞬现被看成掉帧（ADR-130）。 */
  const [settling, setSettling] = useState(false);
  const [nodeId, setNodeId] = useState<OperationsNodeId | null>(null);
  const [planetId, setPlanetId] = useState<string | null>(null);
  const [drawerSatelliteId, setDrawerSatelliteId] = useState<string | null>(null);
  const [hoverBody, setHoverBody] = useState<number | null>(null);
  const [hoverWord, setHoverWord] = useState<number | null>(null);
  const [words, setWords] = useState<CloudWord[] | null>(null);
  const [wordsError, setWordsError] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  // 河系 / 星系视图交互（ADR-122 / 条目 67）：两层各自记忆缩放与自转开关。
  const [riverZoom, setRiverZoom] = useState<number>(() => {
    if (typeof window === "undefined") return 1;
    return readStoredRiverView(window.localStorage)?.zoom ?? 1;
  });
  const [riverRotationOn, setRiverRotationOn] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const stored = readStoredRiverView(window.localStorage);
    return resolveRiverRotationDefault({
      stored: stored ? stored.rotation : null,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
  });
  const [systemZoom, setSystemZoom] = useState<number>(() => {
    if (typeof window === "undefined") return 1;
    return readStoredSystemView(window.localStorage)?.zoom ?? 1;
  });
  const [systemRotationOn, setSystemRotationOn] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const stored = readStoredSystemView(window.localStorage);
    return resolveRiverRotationDefault({
      stored: stored ? stored.rotation : null,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
  });
  const [dragging, setDragging] = useState(false);
  const viewportTier = useViewportTier();

  const stageMode = useSyncExternalStore(
    subscribeNothing,
    readStageMode,
    readServerStageMode,
  );

  const nodeRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const bodyRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wordRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverWordRef = useRef<number | null>(null);
  const hasFrameRef = useRef(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<OperationsSceneHandle | null>(null);
  /** 两层各自的缩放；交互回调只读 ref，存档 / 控件再同步到 React。 */
  const zoomRef = useRef<Record<OperationsCameraLevel, number>>({
    river: riverZoom,
    system: systemZoom,
  });
  /** 当前可交互层的相机状态；切层时在 effect 里更新，回调不必重建。 */
  const cameraLevelRef = useRef<OperationsCameraLevel>("river");
  const zoomRafRef = useRef(0);
  /** 当前这次左键 / 单指拖拽；超过阈值才算拖动，否则仍是一次点击。 */
  const dragRef = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);
  /** 这次手势是拖动 / 捏合：松开时记一笔，吞掉随后那次 click。 */
  const gestureMovedRef = useRef(false);
  const dragEndAtRef = useRef(0);
  /** 转场中：拦截重复点击与相机手势，走完再交还。 */
  const flightRef = useRef(false);
  /** 悬停预热：指针在节点上停一下就把目标星系建好（条目 71）。 */
  const warmTimerRef = useRef<number | null>(null);
  /** 落点覆层淡入计时；新一轮转场开始前必须清掉，避免两套动画打架。 */
  const settleTimerRef = useRef<number | null>(null);
  /**
   * 转场刚结束的那一下，静止指针可能正好压在某个词上；先不弹 tooltip，
   * 等指针真的动过再恢复悬停，避免返回瞬间莫名多一个浮层（条目 71）。
   */
  const hoverArmedRef = useRef(true);

  const node = nodeById(nodeId);
  const planet = planetById(node, planetId);
  const satellite = satelliteById(planet, drawerSatelliteId);
  const planetIndex = node && planet
    ? node.planets.findIndex((item) => item.id === planet.id)
    : null;
  const nodeIndex = nodeId ? OPERATIONS_NODE_IDS.indexOf(nodeId) : null;

  const usingExample = words !== null && words.length === 0;
  const wordSource = useMemo(
    () => (usingExample ? EXAMPLE_WORDS : words ?? []),
    [usingExample, words],
  );
  const displayWords = useMemo(
    () => wordSource.slice(0, wordLimitForTier(viewportTier)),
    [viewportTier, wordSource],
  );
  const wordCount = displayWords.length;
  /** 平板的几何仍按桌面算，只有手机换外环与小字号。 */
  const placementDensity: OperationsWordDensity =
    viewportTier === "mobile" ? "mobile" : "desktop";
  const coreCount = useMemo(
    () => resolveOperationsWordCoreCount(wordCount, viewportTier),
    [viewportTier, wordCount],
  );
  const placements = useMemo(
    () => operationsWordPlacements(wordCount, coreCount, placementDensity),
    [coreCount, placementDensity, wordCount],
  );
  const hoveredWord = hoverWord !== null && hoverWord < wordCount
    ? displayWords[hoverWord] ?? null
    : null;

  const sceneView = useMemo<OperationsSceneView>(() => ({
    level,
    nodeIndex: level === "river" ? null : nodeIndex,
    planetIndex: level === "moon" ? planetIndex : null,
    planetCount: level === "river" ? 0 : node?.planets.length ?? 0,
    satelliteCount: level === "moon" ? planet?.satellites.length ?? 0 : 0,
  }), [level, nodeIndex, node, planetIndex, planet]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const call = await callJson<unknown>("/api/admin/keyword-cloud");
      if (cancelled) return;
      if (!call.ok) {
        setWordsError(true);
        setWords([]);
        return;
      }
      setWords(readCloudWords(call.data));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** 3D 投影回写：直接改 transform / 位置，不触发 React 渲染。 */
  const handleFrame = useCallback((frame: OperationsFrame) => {
    frame.nodes.forEach((nodeFrame, index) => {
      const element = nodeRefs.current[index];
      if (!element) return;
      element.style.left = "0px";
      element.style.top = "0px";
      element.style.transform =
        `translate3d(${nodeFrame.x.toFixed(1)}px, ${nodeFrame.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${nodeFrame.scale.toFixed(3)})`;
      element.style.opacity = nodeFrame.visible ? "1" : "0";
      element.style.pointerEvents = nodeFrame.visible ? "" : "none";
      // 点击圆与星球同屏大小；标签按贴边情况对齐、靠近底边时翻到上方。
      element.style.setProperty(
        "--og-node-r",
        `${Math.max(14, nodeFrame.radius).toFixed(1)}px`,
      );
      element.dataset.labelAlign = nodeFrame.labelAlign;
      element.dataset.labelAbove = nodeFrame.labelAbove ? "true" : "false";
    });

    frame.words.forEach((word, index) => {
      const element = wordRefs.current[index];
      if (!element) return;
      element.style.left = "0px";
      element.style.top = "0px";
      element.style.transform =
        `translate3d(${word.x.toFixed(1)}px, ${word.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${word.scale.toFixed(3)})`;
      element.style.opacity = word.visible ? word.opacity.toFixed(2) : "0";
      // 被黑洞 / 节点淡出的词不再抢悬停；可见的词才接收指针与键盘焦点。
      const interactive = word.visible && word.opacity > 0.14;
      element.style.pointerEvents = interactive ? "" : "none";
      element.tabIndex = interactive ? 0 : -1;
    });

    // 悬停 tooltip 跟着词一起转：坐标来自同一帧，不另起 rAF、不触发 React。
    const tooltip = tooltipRef.current;
    if (tooltip) {
      const hoveredIndex = hoverWordRef.current;
      const wordFrame = hoveredIndex === null ? undefined : frame.words[hoveredIndex];
      if (wordFrame && wordFrame.visible && wordFrame.opacity > 0.14) {
        const above = wordFrame.y > 150;
        tooltip.style.transform =
          `translate3d(${wordFrame.x.toFixed(1)}px, ${(wordFrame.y + (above ? -14 : 14)).toFixed(1)}px, 0) translate(-50%, ${above ? "-100%" : "0"})`;
        tooltip.style.opacity = "1";
      } else {
        tooltip.style.opacity = "0";
      }
    }

    frame.targets.forEach((target, index) => {
      const element = bodyRefs.current[index];
      if (!element) return;
      const offset = target.radius + 10;
      element.style.left = "0px";
      element.style.top = "0px";
      element.style.transform =
        `translate3d(${target.x.toFixed(1)}px, ${target.y.toFixed(1)}px, 0)`;
      element.style.opacity = target.visible ? target.opacity.toFixed(2) : "0";
      element.style.pointerEvents = target.visible ? "" : "none";
      element.style.setProperty("--og-body-r", `${Math.max(6, target.radius).toFixed(1)}px`);
      element.style.setProperty(
        "--og-label-x",
        `${(target.dirX * offset).toFixed(1)}px`,
      );
      element.style.setProperty(
        "--og-label-y",
        `${(target.dirY * offset).toFixed(1)}px`,
      );
      element.style.setProperty("--og-label-scale", target.scale.toFixed(3));
    });

    if (!hasFrameRef.current) {
      hasFrameRef.current = true;
      setHasFrame(true);
    }
  }, []);

  /** 正常切换层时的落点：清掉下层选中项。 */
  const commitRiver = useCallback(() => {
    setLevel("river");
    setNodeId(null);
    setPlanetId(null);
    setDrawerSatelliteId(null);
    setHoverBody(null);
  }, []);

  const commitNode = useCallback((id: OperationsNodeId) => {
    setLevel("system");
    setNodeId(id);
    setPlanetId(null);
    setDrawerSatelliteId(null);
    setHoverBody(null);
  }, []);

  /** 有 WebGL 场景、首帧已出且未开启「减少动态效果」时才跑空间转场。 */
  const canAnimateLevelChange = useCallback(
    () => stageMode === "webgl" && hasFrame && !prefersReducedMotion(),
    [hasFrame, stageMode],
  );

  useEffect(() => () => {
    if (warmTimerRef.current) window.clearTimeout(warmTimerRef.current);
    if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
  }, []);

  /**
   * 冷启动兜底（ADR-130）：首帧之后先编译一个星系。PBR program 跨星系
   * 共享，pointerdown 再预热目标星系时只剩几何与贴图上传，冷首进不会
   * 偶尔顶到 33ms。用户点得比预编译更快时由 pointerdown 自己兜底。
   */
  useEffect(() => {
    if (!hasFrame || stageMode !== "webgl" || prefersReducedMotion()) return;
    const first = nodeById(OPERATIONS_NODE_IDS[0]);
    if (!first) return;
    let cancelled = false;
    const warm = () => {
      if (cancelled || flightRef.current) return;
      sceneRef.current?.warmSystem(0, first.planets.length);
    };
    const raf = window.requestAnimationFrame(() => window.requestAnimationFrame(warm));
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
    };
  }, [hasFrame, stageMode]);

  /** 指针真的动过之后才恢复词云悬停，转场结束那一下不弹旧 tooltip。 */
  useEffect(() => {
    const arm = () => {
      if (flightRef.current) return;
      hoverArmedRef.current = true;
    };
    window.addEventListener("pointermove", arm, { passive: true });
    return () => window.removeEventListener("pointermove", arm);
  }, []);

  const clearHover = useCallback(() => {
    hoverWordRef.current = null;
    hoverArmedRef.current = false;
    setHoverWord(null);
    setHoverBody(null);
  }, []);

  /** 指针在节点上停 90ms 就预热目标星系；真正点击时还会再兜底一次。 */
  const warmSystemSoon = useCallback((index: number, planetCount: number) => {
    if (flightRef.current) return;
    if (warmTimerRef.current) window.clearTimeout(warmTimerRef.current);
    warmTimerRef.current = window.setTimeout(() => {
      warmTimerRef.current = null;
      sceneRef.current?.warmSystem(index, planetCount);
    }, 90);
  }, []);

  const cancelWarm = useCallback(() => {
    if (warmTimerRef.current) {
      window.clearTimeout(warmTimerRef.current);
      warmTimerRef.current = null;
    }
  }, []);

  /** 飞行落点后让新一层的覆层淡入，而不是整块瞬现。 */
  const beginSettle = useCallback(() => {
    if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
    setSettling(true);
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      setSettling(false);
    }, 260);
  }, []);

  const cancelSettle = useCallback(() => {
    if (settleTimerRef.current) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    setSettling(false);
  }, []);

  const goRiver = useCallback(() => {
    if (flightRef.current) return;
    // 只在星系 → 河系这一层做转场；地月返回星系仍立即切。
    if (level !== "system" || !canAnimateLevelChange()) {
      commitRiver();
      return;
    }
    const scene = sceneRef.current;
    if (!scene) {
      commitRiver();
      return;
    }
    cancelWarm();
    cancelSettle();
    clearHover();
    flightRef.current = true;
    setFlight({ dir: "out" });
    scene.startFlight("river", null, OPERATIONS_LEVEL_FLIGHT_MS, () => {
      flightRef.current = false;
      setFlight(null);
      beginSettle();
      commitRiver();
    });
  }, [beginSettle, canAnimateLevelChange, cancelSettle, cancelWarm, clearHover, commitRiver, level]);

  const openNode = useCallback((id: OperationsNodeId) => {
    if (flightRef.current) return;
    // 星系内换节点、从地月返回等不是「河系 → 星系」，保持原行为直接切。
    if (level !== "river" || !canAnimateLevelChange()) {
      commitNode(id);
      return;
    }
    const targetNode = nodeById(id);
    const nodeIndex = OPERATIONS_NODE_IDS.indexOf(id);
    const scene = sceneRef.current;
    if (!scene || nodeIndex < 0 || !targetNode) {
      commitNode(id);
      return;
    }
    cancelWarm();
    cancelSettle();
    clearHover();
    // 预热必须在动画开始前：建场景、编译材质、上传贴图都在这里完成。
    scene.warmSystem(nodeIndex, targetNode.planets.length);
    flightRef.current = true;
    setFlight({ dir: "in" });
    scene.startFlight("system", nodeIndex, OPERATIONS_LEVEL_FLIGHT_MS, () => {
      flightRef.current = false;
      setFlight(null);
      beginSettle();
      commitNode(id);
    });
  }, [beginSettle, canAnimateLevelChange, cancelSettle, cancelWarm, clearHover, commitNode, level]);

  const openPlanet = useCallback((id: string) => {
    if (flightRef.current) return;
    setLevel("moon");
    setPlanetId(id);
    setDrawerSatelliteId(null);
    setHoverBody(null);
  }, []);

  const openSatellite = useCallback((id: string) => {
    setDrawerSatelliteId(id);
  }, []);

  const back = useCallback(() => {
    if (flightRef.current) return;
    if (drawerSatelliteId) {
      setDrawerSatelliteId(null);
      return;
    }
    if (level === "moon") {
      setLevel("system");
      setPlanetId(null);
      return;
    }
    if (level === "system") {
      goRiver();
    }
  }, [drawerSatelliteId, goRiver, level]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      back();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [back]);

  /* ---- 河系 / 星系共用相机交互（ADR-122 / 条目 67） ---- */

  const activeCameraLevel: OperationsCameraLevel = level === "system" ? "system" : "river";
  const activeZoom = activeCameraLevel === "system" ? systemZoom : riverZoom;
  const activeRotationOn = activeCameraLevel === "system" ? systemRotationOn : riverRotationOn;
  /** 地月层不接相机手势，但保留河系 / 星系各自的当前层状态。 */
  const cameraControlsEnabled = level === "river" || level === "system";

  useEffect(() => {
    cameraLevelRef.current = activeCameraLevel;
  }, [activeCameraLevel]);

  const applyZoom = useCallback((next: number) => {
    const target = cameraLevelRef.current;
    const value = clampOrbitZoom(next);
    if (Math.abs(value - zoomRef.current[target]) < 0.001) return;
    zoomRef.current[target] = value;
    sceneRef.current?.setZoom(target, value);
    if (!zoomRafRef.current) {
      zoomRafRef.current = window.requestAnimationFrame(() => {
        zoomRafRef.current = 0;
        setRiverZoom(zoomRef.current.river);
        setSystemZoom(zoomRef.current.system);
      });
    }
  }, []);

  const zoomBy = useCallback((direction: 1 | -1) => {
    const target = cameraLevelRef.current;
    applyZoom(stepOrbitZoom(zoomRef.current[target], direction));
  }, [applyZoom]);

  const resetActiveView = useCallback(() => {
    const target = cameraLevelRef.current;
    sceneRef.current?.resetView(target);
    applyZoom(1);
  }, [applyZoom]);

  const toggleRotation = useCallback(() => {
    if (cameraLevelRef.current === "system") setSystemRotationOn((value) => !value);
    else setRiverRotationOn((value) => !value);
  }, []);

  useEffect(() => {
    zoomRef.current.river = riverZoom;
  }, [riverZoom]);

  useEffect(() => {
    zoomRef.current.system = systemZoom;
  }, [systemZoom]);

  useEffect(() => {
    writeStoredRiverView(window.localStorage, { zoom: riverZoom, rotation: riverRotationOn });
  }, [riverZoom, riverRotationOn]);

  useEffect(() => {
    writeStoredSystemView(window.localStorage, { zoom: systemZoom, rotation: systemRotationOn });
  }, [systemZoom, systemRotationOn]);

  useEffect(() => () => {
    if (zoomRafRef.current) window.cancelAnimationFrame(zoomRafRef.current);
  }, []);

  // 滚轮缩放：React 的 wheel 监听是 passive 的，阻止页面滚动只能自己挂原生监听。
  useEffect(() => {
    const element = canvasRef.current;
    if (!element || (level !== "river" && level !== "system")) return;
    const onWheel = (event: WheelEvent) => {
      if (flightRef.current) return;
      const target = event.target as Element | null;
      if (target?.closest(".og-river-controls, .og-float-switch, .og-radar")) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      const factor = Math.exp(-event.deltaY * unit * 0.0015);
      applyZoom(zoomRef.current[cameraLevelRef.current] * factor);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [applyZoom, level]);

  // 键盘沿用图谱页：+ / − 缩放，0 复位，空格暂停自转；输入区与按钮不抢键。
  useEffect(() => {
    if (level !== "river" && level !== "system") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (flightRef.current) return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (drawerSatelliteId) return;
      const interactive = Boolean(target?.closest("button, a"));
      switch (event.key) {
        case "+":
        case "=":
          event.preventDefault();
          zoomBy(1);
          return;
        case "-":
        case "_":
          event.preventDefault();
          zoomBy(-1);
          return;
        case "0":
          event.preventDefault();
          resetActiveView();
          return;
        case " ":
          if (interactive) return;
          event.preventDefault();
          toggleRotation();
          return;
        default:
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerSatelliteId, level, resetActiveView, toggleRotation, zoomBy]);

  /** 控制条 / 雷达自己的点击不进入拖拽手势。 */
  function ignoresGesture(event: ReactPointerEvent<HTMLDivElement>): boolean {
    const target = event.target as Element | null;
    return Boolean(target?.closest(".og-river-controls, .og-float-switch, .og-radar"));
  }

  const onCanvasPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (flightRef.current
        || (level !== "river" && level !== "system")
        || event.button !== 0
        || ignoresGesture(event)) return;
      // 空白处按下就把焦点交给画布：空格暂停自转才对键盘 / 鼠标用户都可用。
      // 按在节点或词上时保留元素自身的键盘焦点，点击照常跳转。
      const target = event.target as Element | null;
      if (!target?.closest("button, a")) {
        canvasRef.current?.focus({ preventScroll: true });
      }
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointersRef.current.size === 1) {
        dragRef.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          moved: false,
        };
        gestureMovedRef.current = false;
      } else if (pointersRef.current.size === 2) {
        const [a, b] = [...pointersRef.current.values()];
        pinchRef.current = {
          distance: Math.hypot(a.x - b.x, a.y - b.y),
          zoom: zoomRef.current[cameraLevelRef.current],
        };
      }
    },
    [level],
  );

  const onCanvasPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (flightRef.current) return;
      const pointers = pointersRef.current;
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const pinch = pinchRef.current;
        if (!pinch) {
          pinchRef.current = {
            distance,
            zoom: zoomRef.current[cameraLevelRef.current],
          };
          return;
        }
        if (pinch.distance > 0 && distance > 0) {
          gestureMovedRef.current = true;
          applyZoom(pinch.zoom * (distance / pinch.distance));
        }
        return;
      }

      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < RIVER_DRAG_THRESHOLD) return;
        drag.moved = true;
        gestureMovedRef.current = true;
        setDragging(true);
        canvasRef.current?.setPointerCapture?.(event.pointerId);
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      sceneRef.current?.orbitBy(
        cameraLevelRef.current,
        -dx * RIVER_ORBIT_YAW_SENSITIVITY,
        dy * RIVER_ORBIT_PITCH_SENSITIVITY,
      );
    },
    [applyZoom],
  );

  const endCanvasPointer = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchRef.current = null;

    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }

    if (pointers.size === 0) {
      pinchRef.current = null;
      if (gestureMovedRef.current) {
        dragEndAtRef.current = performance.now();
        gestureMovedRef.current = false;
      }
    }
  }, []);

  /** 拖动 / 捏合刚松手的那次 click 是手势残余，不触发节点与词的跳转。 */
  const onCanvasClickCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (performance.now() - dragEndAtRef.current < RIVER_DRAG_CLICK_GUARD_MS) {
      event.preventDefault();
      event.stopPropagation();
      dragEndAtRef.current = 0;
    }
  }, []);

  const onCanvasDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (flightRef.current) return;
      if (level !== "river" && level !== "system") return;
      if (performance.now() - dragEndAtRef.current < RIVER_DRAG_CLICK_GUARD_MS) return;
      const target = event.target as Element | null;
      if (target?.closest("button, a, input, textarea, select")) return;
      resetActiveView();
    },
    [level, resetActiveView],
  );

  const breadcrumb = buildBreadcrumb({ level, node, planet });
  const nodeCount = OPERATIONS_GALAXY.length;
  const showFallbackBlackHole = stageMode === "static" || !hasFrame;

  function goBreadcrumb(target: "river" | "system" | "moon") {
    if (target === "river") {
      goRiver();
      return;
    }
    if (target === "system" && node) {
      setLevel("system");
      setPlanetId(null);
      setDrawerSatelliteId(null);
      setHoverBody(null);
      return;
    }
    if (target === "moon" && planet) {
      setLevel("moon");
      setDrawerSatelliteId(null);
      setHoverBody(null);
    }
  }

  const showFallbackStage = stageMode === "static" || !hasFrame;

  return (
    <div
      className={`og-galaxy is-${level}${flight ? ` is-flight is-flight-${flight.dir}` : ""}${settling ? " is-settling" : ""}`}
      data-mobile-query={MOBILE_QUERY}
      data-level={level}
      data-flight={flight?.dir ?? ""}
      aria-busy={flight ? true : undefined}
    >
      {level !== "river" ? (
        <div className="og-toolbar">
          <nav className="og-breadcrumb" aria-label="面包屑">
            {breadcrumb.map((item, index) => (
              <span className="og-breadcrumb-item" key={`${item.label}-${index}`}>
                {index > 0 ? <span className="og-breadcrumb-sep" aria-hidden="true">›</span> : null}
                {item.target ? (
                  <button
                    type="button"
                    className="og-breadcrumb-link"
                    onClick={() => goBreadcrumb(item.target as "river" | "system" | "moon")}
                  >
                    {item.label}
                  </button>
                ) : (
                  <span className="og-breadcrumb-current" aria-current="page">
                    {item.label}
                  </span>
                )}
              </span>
            ))}
            <span className="og-level-chip">{LEVEL_LABEL[level]}</span>
          </nav>

          <div className="og-toolbar-actions">
            <button type="button" className="og-tool-button" onClick={back}>
              <Icon name="arrow-left" size={15} />
              返回上一层
            </button>
            <button type="button" className="og-tool-button is-primary" onClick={goRiver}>
              <Icon name="galaxy" size={15} />
              白洞
            </button>
          </div>
        </div>
      ) : null}

      <div
        className={`og-canvas is-${level}${dragging ? " is-dragging" : ""}`}
        data-scene={hasFrame ? "webgl" : "static"}
        ref={canvasRef}
        tabIndex={cameraControlsEnabled ? 0 : -1}
        role={cameraControlsEnabled ? "group" : undefined}
        aria-label={
          level === "river"
            ? "河系画布。拖动旋转，滚轮或 + − 缩放，双击或 0 复位取景，空格暂停自转。"
            : level === "system"
              ? "星系画布。拖动旋转，滚轮或 + − 缩放，双击或 0 复位取景，空格暂停公转。"
              : undefined
        }
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={endCanvasPointer}
        onPointerCancel={endCanvasPointer}
        onClickCapture={onCanvasClickCapture}
        onDoubleClick={onCanvasDoubleClick}
      >
        <OperationsSceneCanvas
          ref={sceneRef}
          mode={stageMode}
          wordCount={wordCount}
          wordCoreCount={coreCount}
          wordDensity={placementDensity}
          view={sceneView}
          hoverIndex={hoverBody}
          zoom={riverZoom}
          rotationOn={riverRotationOn}
          systemZoom={systemZoom}
          systemRotationOn={systemRotationOn}
          onFrame={handleFrame}
        />

        <div className="og-float-switch">
          <OperationsViewToggle current="galaxy" />
        </div>

        {level === "river" ? (
          <>
            <div className="og-nebula" aria-hidden="true" />

            {showFallbackBlackHole ? (
              <div className="og-bh" aria-hidden="true">
                <span className="og-bh-halo" />
                <span className="og-bh-disk" />
                <span className="og-bh-ring" />
                <span className="og-bh-core" />
              </div>
            ) : null}

            <div className="og-wordcloud" aria-label="领域关键词词云">
              {displayWords.map((word, index) => {
                const placement = placements[index] ?? { x: 0, y: 0 };
                const point = fallbackWordPosition(placement);
                const isCore = index < coreCount;
                const fontScale = isCore
                  ? coreWordFontScale(word.weight, placementDensity)
                  : secondaryWordFontScale(word.weight, placementDensity);
                const href = demandRadarWordHref(word.word);
                const category = keywordCloudCategoryLabel(word.category);
                const heat = resolveOperationsWordHeat(word.weight, word.rank);
                const ariaMeta = word.isExample
                  ? `示例词，${heat.label}`
                  : `权重 ${Math.round(Math.min(1, Math.max(0, word.weight)) * 100)}，出现 ${word.sourceCount} 条来源，${heat.label}`;
                return (
                  <a
                    key={`${word.word}-${index}`}
                    ref={(element) => {
                      wordRefs.current[index] = element;
                    }}
                    className="og-word"
                    data-tier={isCore ? "core" : "secondary"}
                    data-core-rank={isCore ? index + 1 : undefined}
                    data-category={word.category}
                    data-heat={heat.tier}
                    href={href}
                    style={{
                      left: `${point.left}%`,
                      top: `${point.top}%`,
                      fontSize: `calc(var(--fs-12) * ${fontScale.toFixed(2)})`,
                      zIndex: isCore ? 3 : 2,
                      "--og-word-color": heat.color,
                      "--og-word-glow": heat.glow,
                      "--og-word-glow-soft": heat.glowSoft,
                    } as CSSProperties}
                    aria-label={`${word.word}，${category}，${ariaMeta}；点击去选题雷达并带上这个词`}
                    onPointerEnter={() => {
                      if (!hoverArmedRef.current) return;
                      hoverWordRef.current = index;
                      setHoverWord(index);
                    }}
                    onPointerLeave={() => {
                      if (hoverWordRef.current === index) {
                        hoverWordRef.current = null;
                        setHoverWord(null);
                      }
                    }}
                    onFocus={() => {
                      hoverWordRef.current = index;
                      setHoverWord(index);
                    }}
                    onBlur={() => {
                      if (hoverWordRef.current === index) {
                        hoverWordRef.current = null;
                        setHoverWord(null);
                      }
                    }}
                    onClick={() => prepareListNavigation(href)}
                  >
                    {word.word}
                  </a>
                );
              })}
            </div>

            <div className="og-word-tip" ref={tooltipRef} role="tooltip" aria-hidden="true">
              {hoveredWord ? (
                <>
                  <strong>{hoveredWord.word}</strong>
                  <span>{wordTooltipMeta(hoveredWord)}</span>
                  <span>
                    {hoveredWord.isExample ? "示例占位，不参与真实统计" : "近 7 天 · 点词去选题雷达"}
                  </span>
                </>
              ) : null}
            </div>

            <div className="og-wordcloud-caption" aria-live="polite">
              <span className="og-wordcloud-caption-dot" aria-hidden="true" />
              <span>
                {words === null
                  ? "正在读取词云…"
                  : usingExample
                    ? wordsError
                      ? "词云暂不可用 · 示例占位"
                      : "示例词 · 字号与颜色 = 热度（示例权重）"
                    : `字号与颜色 = 热度（近 7 天出现次数）· ${wordCount} 词`}
              </span>
              <a
                className="og-wordcloud-caption-link"
                href={
                  usingExample || wordsError
                    ? "/admin/demand-topics#demand-keyword-cloud"
                    : "/admin/demand-topics#demand-radar"
                }
                onClick={() =>
                  prepareListNavigation(
                    usingExample || wordsError
                      ? "/admin/demand-topics#demand-keyword-cloud"
                      : "/admin/demand-topics#demand-radar",
                  )
                }
              >
                {usingExample || wordsError ? "去生成 →" : "选题雷达 →"}
              </a>
            </div>

            {OPERATIONS_GALAXY.map((item, index) => {
              const point = fallbackNodePosition(index, nodeCount);
              const colors = OPERATIONS_NODE_COLORS[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`og-node${hoverBody === index ? " is-hover" : ""}`}
                  data-node={item.id}
                  ref={(element) => {
                    nodeRefs.current[index] = element;
                  }}
                  style={{
                    left: `${point.left}%`,
                    top: `${point.top}%`,
                    "--og-node-color": colors.core,
                    "--og-node-glow": colors.accent,
                  } as CSSProperties}
                  aria-label={`${item.label}，${item.planets.length} 个星系`}
                  onPointerDown={() => {
                    // 冷启动直接点击时没有 hover 预热：按下就先同步建好
                    // 目标星系，click 开始时飞行可以立刻起步（ADR-130）。
                    if (flightRef.current) return;
                    cancelWarm();
                    const targetIndex = OPERATIONS_NODE_IDS.indexOf(item.id);
                    if (targetIndex >= 0) {
                      sceneRef.current?.warmSystem(targetIndex, item.planets.length);
                    }
                  }}
                  onPointerEnter={() => {
                    // 转场结束时指针可能正好停在节点上，浏览器会补一次
                    // pointerenter；和词云一样等到真正移动后再弹。
                    if (!hoverArmedRef.current) return;
                    setHoverBody(index);
                    warmSystemSoon(index, item.planets.length);
                  }}
                  onPointerLeave={() => {
                    setHoverBody((current) => (current === index ? null : current));
                    cancelWarm();
                  }}
                  onFocus={() => {
                    setHoverBody(index);
                    warmSystemSoon(index, item.planets.length);
                  }}
                  onBlur={() => {
                    setHoverBody((current) => (current === index ? null : current));
                    cancelWarm();
                  }}
                  onClick={() => openNode(item.id)}
                >
                  <span className="og-node-orb" aria-hidden="true" />
                  <span className="og-node-label">
                    <span className="og-node-dot" aria-hidden="true" />
                    <strong>{item.label}</strong>
                    <span className="og-node-meta">{item.planets.length} 个星系</span>
                  </span>
                </button>
              );
            })}

            <p className="og-river-hint">
              顺时针闭环 · 点节点进入星系 · 拖动旋转 · 滚轮 / +− 缩放 · 双击或 0 复位 · 空格暂停自转
            </p>
          </>
        ) : null}

        {cameraControlsEnabled ? (
          <div className="og-river-controls" role="group" aria-label={`${LEVEL_LABEL[level]}控制`}>
            <button
              type="button"
              className={`og-control-button${activeRotationOn ? " is-on" : ""}`}
              aria-pressed={activeRotationOn}
              onClick={toggleRotation}
              title={
                activeCameraLevel === "system"
                  ? activeRotationOn ? "暂停行星公转" : "继续行星公转"
                  : activeRotationOn ? "暂停银河盘自转" : "继续银河盘自转"
              }
            >
              <Icon name="refresh" size={14} />
              <span>自转 {activeRotationOn ? "开" : "关"}</span>
            </button>
            <div className="og-zoom-controls" role="group" aria-label="缩放与复位">
              <button
                type="button"
                onClick={() => zoomBy(1)}
                aria-label={`放大${LEVEL_LABEL[level]}`}
              >
                ＋
              </button>
              <span
                className="og-zoom-value"
                aria-live="polite"
                aria-label={`当前缩放 ${orbitZoomPercent(activeZoom)}%`}
              >
                {orbitZoomPercent(activeZoom)}%
              </span>
              <button
                type="button"
                onClick={() => zoomBy(-1)}
                aria-label={`缩小${LEVEL_LABEL[level]}`}
              >
                －
              </button>
              <button
                type="button"
                className="og-zoom-reset"
                onClick={resetActiveView}
                aria-label="复位取景与缩放"
              >
                复位
              </button>
            </div>
          </div>
        ) : null}

        {level !== "river" ? <div className="og-focus-scrim" aria-hidden="true" /> : null}

        {/* 无 WebGL / 场景未就绪：保留可点击的静态星系与地月层。 */}
        {level !== "river" && node && showFallbackStage ? (
          level === "system" ? (
            <div className="og-stage og-stage-system">
              <span className="og-orbit og-orbit-outer" aria-hidden="true" />
              <span className="og-orbit og-orbit-inner" aria-hidden="true" />
              <div className="og-core is-star">
                <span className="og-core-icon" aria-hidden="true">
                  <Icon name={node.icon} size={24} />
                </span>
                <strong>{node.label}</strong>
                <span>{node.tagline}</span>
              </div>
              {node.planets.map((item, index) => {
                const point = ringPoint(index, node.planets.length, 33);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="og-planet"
                    style={{ left: `${point.x}%`, top: `${point.y}%` }}
                    aria-label={`${item.label}，${item.satellites.length} 个功能块`}
                    onClick={() => openPlanet(item.id)}
                  >
                    <span className="og-planet-dot" aria-hidden="true" />
                    <strong>{item.label}</strong>
                    <span className="og-planet-meta">{item.satellites.length} 个功能</span>
                  </button>
                );
              })}
            </div>
          ) : planet ? (
            <div className="og-stage og-stage-moon">
              <span className="og-orbit og-orbit-outer" aria-hidden="true" />
              <div className="og-core is-planet">
                <span className="og-core-icon" aria-hidden="true">
                  <Icon name={node.icon} size={22} />
                </span>
                <strong>{planet.label}</strong>
                <span>{planet.summary}</span>
              </div>
              {planet.satellites.map((item, index) => {
                const point = ringPoint(index, planet.satellites.length, 33);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="og-satellite"
                    style={{ left: `${point.x}%`, top: `${point.y}%` }}
                    aria-label={`打开${item.label}抽屉`}
                    onClick={() => openSatellite(item.id)}
                  >
                    <span className="og-satellite-dot" aria-hidden="true" />
                    <strong>{item.label}</strong>
                    <span className="og-satellite-meta">打开</span>
                  </button>
                );
              })}
            </div>
          ) : null
        ) : null}

        {/* WebGL 星系 / 地月：球体在 3D 里，标签按投影贴在球体外侧。 */}
        {level !== "river" && node && !showFallbackStage ? (
          <>
            <div
              className="og-bodies"
              role="group"
              aria-label={level === "system" ? "子区域行星" : "功能卫星"}
            >
              {level === "system"
                ? node.planets.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`og-body${hoverBody === index ? " is-hover" : ""}`}
                    data-body="planet"
                    ref={(element) => {
                      bodyRefs.current[index] = element;
                    }}
                    aria-label={`${item.label}，${item.satellites.length} 个功能块`}
                    style={{ left: 0, top: 0 }}
                    onPointerEnter={() => setHoverBody(index)}
                    onPointerLeave={() => {
                      setHoverBody((current) => (current === index ? null : current));
                    }}
                    onFocus={() => setHoverBody(index)}
                    onBlur={() => {
                      setHoverBody((current) => (current === index ? null : current));
                    }}
                    onClick={() => openPlanet(item.id)}
                  >
                    <span className="og-body-hit" aria-hidden="true" />
                    <span className="og-body-label">
                      <strong>{item.label}</strong>
                      <span className="og-body-meta">{item.satellites.length} 个功能</span>
                    </span>
                  </button>
                ))
                : planet
                  ? planet.satellites.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`og-body is-satellite${hoverBody === index ? " is-hover" : ""}`}
                      data-body="satellite"
                      ref={(element) => {
                        bodyRefs.current[index] = element;
                      }}
                      aria-label={`打开${item.label}抽屉`}
                      style={{ left: 0, top: 0 }}
                      onPointerEnter={() => setHoverBody(index)}
                      onPointerLeave={() => {
                        setHoverBody((current) => (current === index ? null : current));
                      }}
                      onFocus={() => setHoverBody(index)}
                      onBlur={() => {
                        setHoverBody((current) => (current === index ? null : current));
                      }}
                      onClick={() => openSatellite(item.id)}
                    >
                      <span className="og-body-hit" aria-hidden="true" />
                      <span className="og-body-label">
                        <strong>{item.label}</strong>
                        <span className="og-body-meta">打开</span>
                      </span>
                    </button>
                  ))
                  : null}
            </div>

            <div className="og-core-caption" aria-live="polite">
              <span className="og-core-caption-icon" aria-hidden="true">
                <Icon name={node.icon} size={18} />
              </span>
              <div className="og-core-caption-copy">
                <p className="og-core-caption-kicker">
                  {level === "moon" && planet ? node.label : LEVEL_LABEL[level]}
                </p>
                <strong>{level === "moon" && planet ? planet.label : node.label}</strong>
                <span>{level === "moon" && planet ? planet.summary : node.tagline}</span>
              </div>
            </div>

            <p className={`og-stage-hint${level === "system" ? " is-system" : ""}`}>
              {level === "system"
                ? "点行星进入地月 · 拖动旋转 · 滚轮缩放 · 双击复位"
                : "点卫星打开摘要 · ESC 返回"}
            </p>
          </>
        ) : null}

        <PositionRadar current={nodeId} level={level} onPick={openNode} />
      </div>

      {node && planet && satellite ? (
        <SatelliteDrawer
          key={satellite.id}
          node={node}
          planet={planet}
          satellite={satellite}
          canWrite={canWrite}
          onClose={() => setDrawerSatelliteId(null)}
        />
      ) : null}
    </div>
  );
}
