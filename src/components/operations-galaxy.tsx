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
} from "react";

import { callJson } from "@/lib/api-fetch";
import {
  DEMAND_CHANNEL_LABEL,
  type DemandChannel,
} from "@/lib/demand-topic";
import { isLowPerformanceDevice } from "@/lib/galaxy";
import { keywordCloudCategoryLabel } from "@/lib/keyword-cloud";
import { isMediaPanelId } from "@/lib/media-panels";
import { isOperationPanelId } from "@/lib/operation-panels";
import {
  OPERATIONS_GALAXY,
  OPERATIONS_NODE_COLORS,
  OPERATIONS_NODE_IDS,
  OPERATIONS_ORBIT,
  buildBreadcrumb,
  nodeById,
  nodeOrbitPoint,
  planetById,
  ringPoint,
  satelliteById,
  summaryFor,
  wordOrbitPoint,
  writeOperationsLastHref,
  writeStoredOperationsView,
  type GalaxyNode,
  type GalaxyPlanet,
  type GalaxyQuickAction,
  type GalaxySatellite,
  type GalaxySummary,
  type OperationsNodeId,
} from "@/lib/operations-galaxy";
import type {
  OperationsFrame,
  OperationsSceneView,
} from "@/lib/operations-scene";

import { Icon } from "./icon";
import { OperationsSceneCanvas, supportsWebGl } from "./operations-scene-canvas";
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

interface CloudWord {
  word: string;
  weight: number;
  category: string;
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

/** 河系词云最多铺 36 个词（后端快照上限 80，ADR-116 收紧成吸积盘旁的一团）。 */
const RIVER_WORD_LIMIT = 36;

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
    });
    if (words.length >= RIVER_WORD_LIMIT) break;
  }
  return words;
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

function fallbackWordPosition(index: number, total: number) {
  const point = wordOrbitPoint(index, total);
  return {
    left: 50 + point.x * 57,
    top: 50 + point.y * 39,
  };
}

export function OperationsGalaxy({ canWrite }: { canWrite: boolean }) {
  const [level, setLevel] = useState<Level>("river");
  const [nodeId, setNodeId] = useState<OperationsNodeId | null>(null);
  const [planetId, setPlanetId] = useState<string | null>(null);
  const [drawerSatelliteId, setDrawerSatelliteId] = useState<string | null>(null);
  const [hoverBody, setHoverBody] = useState<number | null>(null);
  const [words, setWords] = useState<CloudWord[] | null>(null);
  const [wordsError, setWordsError] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);

  const stageMode = useSyncExternalStore(
    subscribeNothing,
    readStageMode,
    readServerStageMode,
  );

  const nodeRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const bodyRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const hasFrameRef = useRef(false);

  const node = nodeById(nodeId);
  const planet = planetById(node, planetId);
  const satellite = satelliteById(planet, drawerSatelliteId);
  const planetIndex = node && planet
    ? node.planets.findIndex((item) => item.id === planet.id)
    : null;
  const nodeIndex = nodeId ? OPERATIONS_NODE_IDS.indexOf(nodeId) : null;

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
    });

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

  const goRiver = useCallback(() => {
    setLevel("river");
    setNodeId(null);
    setPlanetId(null);
    setDrawerSatelliteId(null);
    setHoverBody(null);
  }, []);

  const openNode = useCallback((id: OperationsNodeId) => {
    setLevel("system");
    setNodeId(id);
    setPlanetId(null);
    setDrawerSatelliteId(null);
    setHoverBody(null);
  }, []);

  const openPlanet = useCallback((id: string) => {
    setLevel("moon");
    setPlanetId(id);
    setDrawerSatelliteId(null);
    setHoverBody(null);
  }, []);

  const openSatellite = useCallback((id: string) => {
    setDrawerSatelliteId(id);
  }, []);

  const back = useCallback(() => {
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

  const breadcrumb = buildBreadcrumb({ level, node, planet });
  const nodeCount = OPERATIONS_GALAXY.length;
  const wordCount = words?.length ?? 0;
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
    <div className={`og-galaxy is-${level}`} data-mobile-query={MOBILE_QUERY}>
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
          {level !== "river" || drawerSatelliteId ? (
            <button type="button" className="og-tool-button" onClick={back}>
              <Icon name="arrow-left" size={15} />
              返回上一层
            </button>
          ) : null}
          {level !== "river" ? (
            <button type="button" className="og-tool-button is-primary" onClick={goRiver}>
              <Icon name="galaxy" size={15} />
              白洞
            </button>
          ) : null}
          <OperationsViewToggle current="galaxy" />
        </div>
      </div>

      <div className={`og-canvas is-${level}`} data-scene={hasFrame ? "webgl" : "static"}>
        <OperationsSceneCanvas
          mode={stageMode}
          wordCount={wordCount}
          view={sceneView}
          hoverIndex={hoverBody}
          onFrame={handleFrame}
        />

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
              {(words ?? []).map((word, index) => {
                const point = fallbackWordPosition(index, wordCount);
                return (
                  <span
                    key={`${word.word}-${index}`}
                    ref={(element) => {
                      wordRefs.current[index] = element;
                    }}
                    className="og-word"
                    data-category={word.category}
                    style={{
                      left: `${point.left}%`,
                      top: `${point.top}%`,
                      fontSize: `calc(var(--fs-12) * ${(0.9 + Math.min(1, word.weight) * 1.25).toFixed(2)})`,
                      zIndex: 2 + index,
                    }}
                    title={keywordCloudCategoryLabel(word.category)}
                  >
                    {word.word}
                  </span>
                );
              })}
            </div>

            {words === null ? <p className="og-blackhole-state">正在读取词云…</p> : null}
            {wordsError ? <p className="og-blackhole-state">词云暂不可用</p> : null}

            <a
              className="og-blackhole-link"
              href="/admin/demand-topics#demand-keyword-cloud"
              onClick={() =>
                prepareListNavigation("/admin/demand-topics#demand-keyword-cloud")
              }
            >
              领域关键词
            </a>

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
                  onPointerEnter={() => setHoverBody(index)}
                  onPointerLeave={() => {
                    setHoverBody((current) => (current === index ? null : current));
                  }}
                  onFocus={() => setHoverBody(index)}
                  onBlur={() => {
                    setHoverBody((current) => (current === index ? null : current));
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
              顺时针闭环 · 点节点进入星系 · 右上角雷达可直达
            </p>
          </>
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

            <p className="og-stage-hint">
              {level === "system" ? "点行星进入地月" : "点卫星打开摘要 · ESC 返回"}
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
