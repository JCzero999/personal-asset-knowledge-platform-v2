"use client";

/**
 * 星系 3D 形态的客户端包装（ADR-031）。
 *
 * 三件事：
 * 1. 只在浏览器、且确有 WebGL 时才加载 `object-scene`（首屏不背 three 的包）；
 * 2. WebGL 不可用或运行时抛错时，给一个能继续干活的退路（切回列表）；
 * 3. 悬停提示与「已选」提示放在这一层，场景本身不碰文案。
 */

import { Component, type ReactNode, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";

import { readObjectScenePalette } from "@/lib/graph-render";
import type { GalaxyObject, ObjectGalaxyLayout } from "@/lib/object-galaxy";
import { useThemeId } from "@/lib/use-theme";
import type { ObjectSceneProps } from "./object-scene";

const ObjectCanvas = dynamic<ObjectSceneProps>(() => import("./object-scene"), {
  ssr: false,
  loading: () => <div className="galaxy-stage-placeholder">正在铺开星系…</div>,
});

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/** 服务端渲染时按 false 出占位，水合后再切到真实场景，避免两棵树对不上。 */
const subscribeNothing = (): (() => void) => () => {};

function subscribeNarrow(onChange: () => void): () => void {
  const query = window.matchMedia("(max-width: 768px)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isNarrow(): boolean {
  return window.matchMedia("(max-width: 768px)").matches;
}

/* ------------------------------------------------------------------ *
 * 出错兜底
 * ------------------------------------------------------------------ */

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    // 星系只是视图之一，渲染崩了不该把整页带走。
    console.error("[galaxy] 3D 场景渲染失败", error);
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function StageFallback({ listHref, message }: { listHref: string; message: string }) {
  return (
    <div className="galaxy-stage-fallback">
      <p>{message}</p>
      <Link className="galaxy-fallback-link" href={listHref}>
        切到列表视图
      </Link>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 组件
 * ------------------------------------------------------------------ */

export interface ObjectGalaxyProps {
  readonly objects: readonly GalaxyObject[];
  readonly layout: ObjectGalaxyLayout;
  readonly labelIds: readonly string[];
  readonly selectedId: string | null;
  readonly autoRotate: boolean;
  readonly listHref: string;
  /** 分类 code → 展示名；场景用它写大类标签。 */
  readonly categoryLabels: ReadonlyMap<string, string>;
  readonly onSelect: (id: string | null) => void;
  readonly onOpen: (id: string) => void;
  /** 单击大类：按分类筛选（外层拼 URL）。 */
  readonly onCategory: (key: string) => void;
  /** 单击小类：按标签筛选（外层拼 URL）。 */
  readonly onTag: (label: string) => void;
}

export function ObjectGalaxy({
  objects,
  layout,
  labelIds,
  selectedId,
  autoRotate,
  listHref,
  categoryLabels,
  onSelect,
  onOpen,
  onCategory,
  onTag,
}: ObjectGalaxyProps) {
  // 首帧在服务端与占位一致；客户端挂载后自动重渲染，再决定是否画 3D。
  const mounted = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, () => false);
  const [webgl] = useState(() => typeof document !== "undefined" && supportsWebGL());
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const theme = useThemeId();
  // 舞台配色跟着主题走（ADR-035）：挂载之后才读得到 .galaxy-shell 上的令牌，
  // 所以依赖 mounted；切主题时重读，画布按 key 重建。配色本身来自 CSS 变量，
  // 回调里用不到 theme —— 它是「DOM 变了，重读一次」的触发器。
  const palette = useMemo(
    () =>
      readObjectScenePalette(
        !mounted || typeof document === "undefined"
          ? null
          : (document.querySelector("[data-surface-galaxy]") as HTMLElement | null),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme 仅作重读触发器
    [theme, mounted],
  );

  // 窄屏上十个标签会叠成一团：只留当前选中的那一个，其余靠点击提示。
  const visibleLabels = useMemo(
    () => (narrow ? (selectedId ? [selectedId] : []) : labelIds),
    [narrow, selectedId, labelIds],
  );

  const dpr = useMemo(() => {
    if (typeof window === "undefined") return 1;
    const raw = window.devicePixelRatio || 1;
    // 点越多越克制：2000 个实例 × 高 DPR 在集显上会掉帧。
    return Math.min(raw, layout.ids.length > 900 ? 1.5 : 2);
  }, [layout.ids.length]);

  const hovered = useMemo(
    () => (hoveredId ? objects.find((object) => object.id === hoveredId) ?? null : null),
    [hoveredId, objects],
  );

  if (objects.length === 0) {
    return (
      <div className="galaxy-stage-fallback">
        <p>这里还没有星星。创建第一件作品或资产，星系就会亮起来。</p>
      </div>
    );
  }

  if (!mounted) {
    return (
      <div className="galaxy-stage">
        <div className="galaxy-stage-placeholder">正在铺开星系…</div>
      </div>
    );
  }

  if (!webgl) {
    return (
      <StageFallback
        listHref={listHref}
        message="这个浏览器或设备没有可用的 WebGL，星系暂时画不出来。"
      />
    );
  }

  return (
    <div className="galaxy-stage">
      <SceneBoundary
        fallback={<StageFallback listHref={listHref} message="3D 场景没有启动成功，先用列表查看。" />}
      >
        <ObjectCanvas
          key={theme}
          palette={palette}
          objects={objects}
          layout={layout}
          labelIds={visibleLabels}
          selectedId={selectedId}
          autoRotate={autoRotate}
          dpr={dpr}
          categoryLabels={categoryLabels}
          onSelect={onSelect}
          onOpen={onOpen}
          onHover={setHoveredId}
          onCategory={onCategory}
          onTag={onTag}
        />
      </SceneBoundary>
      {hovered ? (
        <div className="galaxy-hover" role="status">
          <span className="galaxy-hover-title">{hovered.title}</span>
          <span className="galaxy-hover-meta">
            {hovered.type === "work" ? "作品" : "资产"} · 双击打开
          </span>
        </div>
      ) : null}
    </div>
  );
}

export default ObjectGalaxy;
