"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { callJson } from "@/lib/api-fetch";
import {
  DEMAND_CHANNEL_LABEL,
  type DemandChannel,
} from "@/lib/demand-topic";
import { keywordCloudCategoryLabel } from "@/lib/keyword-cloud";
import {
  OPERATIONS_GALAXY,
  OPERATIONS_NODE_IDS,
  buildBreadcrumb,
  chordPath,
  cloudWordPoint,
  nodeById,
  planetById,
  ringArcPath,
  ringPoint,
  satelliteById,
  summaryFor,
  type GalaxyNode,
  type GalaxyPlanet,
  type GalaxyQuickAction,
  type GalaxySatellite,
  type GalaxySummary,
  type OperationsNodeId,
} from "@/lib/operations-galaxy";

import { Icon } from "./icon";

/**
 * 运营「河系视图」（ADR-110）。
 *
 * 三层放大：河系（六环节闭环）→ 星系（节点下的子区域）→ 地月（子区域
 * 下的功能块）。第四层是右侧抽屉，只给只读摘要、少量已有接口的快捷动作
 * 和「进入功能」；不复制任何页面功能。
 *
 * 全部是静态 DOM + CSS transform，没有 WebGL；持续旋转只在装饰轨道上，
 * `prefers-reduced-motion` 下停止。
 */

type Level = "river" | "system" | "moon";

const LEVEL_LABEL: Record<Level, string> = {
  river: "河系视角",
  system: "星系视角",
  moon: "地月视角",
};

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
    if (words.length >= 12) break;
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
      .slice(0, 4);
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
    .slice(0, 4);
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
  const summary: GalaxySummary | null = summaryFor(node, planet, satellite);
  const [summaryState, setSummaryState] = useState<SummaryState>(() => {
    if (!summary) return { status: "empty", text: "这个功能没有单独摘要。" };
    const cached = summaryCache.get(summary.path);
    return cached ? { status: "ok", text: cached } : { status: "loading", text: "" };
  });
  const [refreshToken, setRefreshToken] = useState(0);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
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
      className="og-drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby="og-drawer-title"
    >
      <div className="og-drawer-head">
        <p className="og-drawer-kicker">
          {node.label} · {planet.label}
        </p>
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

      <h2 className="og-drawer-title" id="og-drawer-title">
        {satellite.label}
      </h2>
      <p className="og-drawer-desc">{satellite.description}</p>

      <section className="og-drawer-summary" aria-label="最新摘要">
        <p className="og-drawer-summary-label">最新摘要</p>
        <p className={`og-drawer-summary-text is-${summaryState.status}`} aria-live="polite">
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

      <div className="og-drawer-actions">
        <a className="btn btn-primary" href={satellite.href}>
          进入功能
        </a>
        <a className="btn btn-secondary" href={node.href}>
          打开所属页面
        </a>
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

  return (
    <nav className="og-radar" aria-label="位置雷达">
      <span className="og-radar-title">位置雷达</span>
      <div className="og-radar-disk">
        <span className="og-radar-ring" aria-hidden="true" />
        <span className="og-radar-center" aria-hidden="true" />
        {OPERATIONS_GALAXY.map((node, index) => {
          const point = ringPoint(index, count, 34);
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
      </div>
      <span className="og-radar-level">{LEVEL_LABEL[level]}</span>
    </nav>
  );
}

export function OperationsGalaxy({ canWrite }: { canWrite: boolean }) {
  const [level, setLevel] = useState<Level>("river");
  const [nodeId, setNodeId] = useState<OperationsNodeId | null>(null);
  const [planetId, setPlanetId] = useState<string | null>(null);
  const [drawerSatelliteId, setDrawerSatelliteId] = useState<string | null>(null);
  const [words, setWords] = useState<CloudWord[] | null>(null);
  const [wordsError, setWordsError] = useState(false);

  const node = nodeById(nodeId);
  const planet = planetById(node, planetId);
  const satellite = satelliteById(planet, drawerSatelliteId);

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

  const goRiver = useCallback(() => {
    setLevel("river");
    setNodeId(null);
    setPlanetId(null);
    setDrawerSatelliteId(null);
  }, []);

  const openNode = useCallback((id: OperationsNodeId) => {
    setLevel("system");
    setNodeId(id);
    setPlanetId(null);
    setDrawerSatelliteId(null);
  }, []);

  const openPlanet = useCallback((id: string) => {
    setLevel("moon");
    setPlanetId(id);
    setDrawerSatelliteId(null);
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
  const captureIndex = OPERATIONS_NODE_IDS.indexOf("capture");
  const demandIndex = OPERATIONS_NODE_IDS.indexOf("demand");

  function goBreadcrumb(target: "river" | "system" | "moon") {
    if (target === "river") {
      goRiver();
      return;
    }
    if (target === "system" && node) {
      setLevel("system");
      setPlanetId(null);
      setDrawerSatelliteId(null);
      return;
    }
    if (target === "moon" && planet) {
      setLevel("moon");
      setDrawerSatelliteId(null);
    }
  }

  return (
    <div className={`og-galaxy is-${level}`}>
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
        </div>
      </div>

      <div className={`og-canvas is-${level}`}>
        {level === "river" ? (
          <div className="og-stage og-stage-river">
            <svg className="og-arrows" viewBox="0 0 100 100" aria-hidden="true">
              <defs>
                <marker
                  id="og-arrow"
                  viewBox="0 0 8 8"
                  refX="6.5"
                  refY="4"
                  markerWidth="3"
                  markerHeight="3"
                  markerUnits="userSpaceOnUse"
                  orient="auto-start-reverse"
                >
                  <path d="M0 1 L7 4 L0 7 Z" className="og-arrow-head" />
                </marker>
              </defs>
              {OPERATIONS_NODE_IDS.map((id, index) => {
                const next = (index + 1) % nodeCount;
                return (
                  <path
                    key={`${id}-${OPERATIONS_NODE_IDS[next]}`}
                    className="og-arc"
                    d={ringArcPath(index, next, nodeCount, 37, 9)}
                    markerEnd="url(#og-arrow)"
                  />
                );
              })}
              <path
                className="og-chord"
                d={chordPath(
                  ringPoint(captureIndex, nodeCount, 37),
                  ringPoint(demandIndex, nodeCount, 37),
                  8,
                )}
                markerEnd="url(#og-arrow)"
              />
            </svg>

            <div className="og-blackhole">
              <span className="og-blackhole-ring" aria-hidden="true" />
              <span className="og-blackhole-disc" aria-hidden="true" />
              <div className="og-wordcloud" aria-label="领域关键词词云">
                {(words ?? []).map((word, index) => {
                  const point = cloudWordPoint(index, words?.length ?? 1);
                  return (
                    <span
                      key={`${word.word}-${index}`}
                      className="og-word"
                      data-category={word.category}
                      style={{
                        left: `${point.x}%`,
                        top: `${point.y}%`,
                        fontSize: `calc(var(--fs-12) * ${(0.85 + Math.min(1, word.weight) * 0.75).toFixed(2)})`,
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
              <a className="og-blackhole-link" href="/admin/demand-topics#demand-keyword-cloud">
                领域关键词
              </a>
            </div>

            {OPERATIONS_GALAXY.map((item, index) => {
              const point = ringPoint(index, nodeCount, 37);
              return (
                <button
                  key={item.id}
                  type="button"
                  className="og-node"
                  data-node={item.id}
                  style={{ left: `${point.x}%`, top: `${point.y}%` }}
                  aria-label={`${item.label}，${item.planets.length} 个子区域`}
                  onClick={() => openNode(item.id)}
                >
                  <span className="og-node-icon" aria-hidden="true">
                    <Icon name={item.icon} size={18} />
                  </span>
                  <strong>{item.label}</strong>
                  <span className="og-node-tagline">{item.tagline}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {level === "system" && node ? (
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
        ) : null}

        {level === "moon" && node && planet ? (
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
