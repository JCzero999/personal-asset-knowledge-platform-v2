"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

import { galaxyPaletteFor, galaxyPosterFor, GALAXY_CONFIG } from "@/lib/galaxy-config";
import {
  effectivePixelRatio,
  isLowPerformanceDevice,
  resolveGalaxyQuality,
  type GalaxyQuality,
} from "@/lib/galaxy";
import type { OperationsCameraLevel } from "@/lib/operations-galaxy";
import type {
  OperationsFrame,
  OperationsScene,
  OperationsSceneView,
} from "@/lib/operations-scene";
import { useThemeId } from "@/lib/use-theme";

/**
 * 运营河系的 3D 画布（ADR-111 / ADR-112）。
 *
 * 与首页共用 `resolveGalaxyQuality` / `effectivePixelRatio` 与同一套降级链：
 * 1. 低性能设备或没有 WebGL → 静态海报 + CSS 星点，不建场景；
 * 2. `prefers-reduced-motion` → 建场景但只渲染一帧，不挂 rAF；
 * 3. 正常 → 先显示海报，场景就绪后淡入并开始自转 / 视差。
 *
 * 河系 / 星系 / 地月三层共用同一个场景与渲染器：视图状态通过 `setView`
 * 推进相机，节点、词云与天体标签的屏幕坐标通过 `onFrame` 交回覆层；
 * 这些坐标只写 DOM transform，不触发 React 渲染。
 */
export interface OperationsRuntimeStats {
  mode: "pending" | "webgl" | "static";
  tier: "high" | "balanced";
  particles: number;
  dpr: number;
  fpsCap: number;
  frames: number;
  avgFrameMs: number;
  firstFrameMs: number;
  paused: boolean;
  animate: boolean;
  /** 河系目标缩放（ADR-122）；运行时读数，验收脚本据此断言。 */
  zoom?: number;
  /** 银河盘自转是否暂停。 */
  rotationPaused?: boolean;
  /** 星系目标缩放与暂停状态；与河系各自一份。 */
  systemZoom?: number;
  systemRotationPaused?: boolean;
  /** 最近一帧黑洞的屏幕坐标，验收脚本用它检查盘面是否居中。 */
  blackHole?: { x: number; y: number; radius: number };
  /** 场景自检：往返后不应残留星系层（叠影回归）。 */
  debug?: { systemActive: boolean; nodePlanets: number };
  /** 河系 ⇄ 星系转场方向（ADR-128）；验收脚本据此确认不是瞬切。 */
  flight?: "in" | "out" | null;
  /** 当前相机机位（条目 71）：验收脚本对比转场终点与无动画进入。 */
  camera?: {
    x: number;
    y: number;
    z: number;
    lookX: number;
    lookY: number;
    lookZ: number;
    distance: number;
  };
  /** 系统恒星的屏幕圆心与半径；白点与落点居中检查用。 */
  systemStar?: {
    x: number;
    y: number;
    radius: number;
    worldX: number;
    worldY: number;
    worldZ: number;
  } | null;
}

/** 河系 / 星系交互对场景的引用（ADR-122 / 条目 67）；父组件只改相、不改 React 状态。 */
export interface OperationsSceneHandle {
  setZoom(level: OperationsCameraLevel, zoom: number): void;
  orbitBy(level: OperationsCameraLevel, deltaYaw: number, deltaPitch: number): void;
  resetView(level: OperationsCameraLevel): void;
  /** 动画开始前预热目标星系（ADR-129，条目 71）。 */
  warmSystem(nodeIndex: number, planetCount: number): void;
  /** 连续空间转场（ADR-129）：相机飞到终点那一帧才回调，调用方此时切层。 */
  startFlight(
    target: OperationsCameraLevel,
    nodeIndex: number | null,
    durationMs: number,
    onComplete?: () => void,
  ): void;
}

export function supportsWebGl(): boolean {
  try {
    const probe = document.createElement("canvas");
    return Boolean(
      probe.getContext("webgl2")
      || probe.getContext("webgl")
      || probe.getContext("experimental-webgl"),
    );
  } catch {
    return false;
  }
}

/** 是否应该直接走静态星河（低性能或无 WebGL）。 */
export function shouldUseStaticStage(input: {
  webgl: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
}): boolean {
  if (!input.webgl) return true;
  return isLowPerformanceDevice({
    hardwareConcurrency: input.hardwareConcurrency,
    deviceMemory: input.deviceMemory,
  });
}

export const OperationsSceneCanvas = forwardRef<
  OperationsSceneHandle,
  {
    /** `static` 只画海报；其余挂 Three.js 场景。 */
    mode: "webgl" | "static";
    wordCount: number;
    /** 词云前多少个是核心词；布局按它分层。 */
    wordCoreCount: number;
    /** 词云密度：手机用更外的核心环和更小的次级词。 */
    wordDensity: "desktop" | "mobile";
    /** 当前层级与选中项；变化时相机在同一场景里过渡。 */
    view: OperationsSceneView;
    /** 当前层里被悬停的天体下标。 */
    hoverIndex: number | null;
    /** 河系目标缩放（0.6–2.5）。 */
    zoom: number;
    /** 银河盘自转开关。 */
    rotationOn: boolean;
    /** 星系目标缩放；与河系各自记忆。 */
    systemZoom: number;
    /** 星系公转 / 恒星自转开关。 */
    systemRotationOn: boolean;
    onFrame: (frame: OperationsFrame) => void;
  }
>(function OperationsSceneCanvas(
  {
    mode,
    wordCount,
    wordCoreCount,
    wordDensity,
    view,
    hoverIndex,
    zoom,
    rotationOn,
    systemZoom,
    systemRotationOn,
    onFrame,
  },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeId = useThemeId();
  const [dataMode, setDataMode] = useState<"pending" | "webgl" | "static">(
    mode === "static" ? "static" : "pending",
  );
  const onFrameRef = useRef(onFrame);
  const wordCountRef = useRef(wordCount);
  const wordCoreCountRef = useRef(wordCoreCount);
  const wordDensityRef = useRef(wordDensity);
  const viewRef = useRef(view);
  const hoverRef = useRef(hoverIndex);
  const zoomRef = useRef(zoom);
  const rotationRef = useRef(rotationOn);
  const systemZoomRef = useRef(systemZoom);
  const systemRotationRef = useRef(systemRotationOn);
  const qualityAnimateRef = useRef(true);
  const sceneRef = useRef<OperationsScene | null>(null);
  const statsRef = useRef<OperationsRuntimeStats | null>(null);
  const loopRef = useRef<{
    start(): void;
    stop(): void;
    isStopped(): boolean;
    renderStill(): void;
  } | null>(null);

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  useEffect(() => {
    zoomRef.current = zoom;
    sceneRef.current?.setZoom("river", zoom);
    if (statsRef.current) statsRef.current.zoom = zoom;
  }, [zoom]);

  useEffect(() => {
    systemZoomRef.current = systemZoom;
    sceneRef.current?.setZoom("system", systemZoom);
    if (statsRef.current) statsRef.current.systemZoom = systemZoom;
  }, [systemZoom]);

  /**
   * 两层共用同一个 rAF：只要任一层还在自转，场景就继续跑；
   * reduced-motion 下两层都暂停后补一帧，冻结在当前位置。
   */
  function syncLoopForRotation(): void {
    const loop = loopRef.current;
    if (!loop) return;
    if (rotationRef.current || systemRotationRef.current) {
      loop.start();
    } else if (!qualityAnimateRef.current) {
      loop.stop();
      loop.renderStill();
    }
  }

  useEffect(() => {
    rotationRef.current = rotationOn;
    sceneRef.current?.setRotationPaused(!rotationOn, "river");
    if (statsRef.current) statsRef.current.rotationPaused = !rotationOn;
    syncLoopForRotation();
  }, [rotationOn]);

  useEffect(() => {
    systemRotationRef.current = systemRotationOn;
    sceneRef.current?.setRotationPaused(!systemRotationOn, "system");
    if (statsRef.current) statsRef.current.systemRotationPaused = !systemRotationOn;
    syncLoopForRotation();
  }, [systemRotationOn]);

  useImperativeHandle(
    ref,
    () => ({
      setZoom(level: OperationsCameraLevel, nextZoom: number) {
        sceneRef.current?.setZoom(level, nextZoom);
      },
      orbitBy(level: OperationsCameraLevel, deltaYaw: number, deltaPitch: number) {
        sceneRef.current?.orbitBy(level, deltaYaw, deltaPitch);
      },
      resetView(level: OperationsCameraLevel) {
        sceneRef.current?.resetView(level);
      },
      warmSystem(nodeIndex, planetCount) {
        sceneRef.current?.warmSystem(nodeIndex, planetCount);
      },
      startFlight(target, nodeIndex, durationMs, onComplete) {
        if (statsRef.current) {
          statsRef.current.flight = target === "system" ? "in" : "out";
        }
        // 自转暂停时 rAF 也停了；转场必须自己把循环拉起来，走完再交还给自转开关。
        loopRef.current?.start();
        sceneRef.current?.startFlight(target, nodeIndex, durationMs, () => {
          if (statsRef.current) statsRef.current.flight = null;
          // 减少动态效果的同步回调里 loop 可能还没起来，这里只做一次恢复。
          syncLoopForRotation();
          onComplete?.();
        });
      },
    }),
    [],
  );

  useEffect(() => {
    wordCountRef.current = wordCount;
    wordCoreCountRef.current = wordCoreCount;
    wordDensityRef.current = wordDensity;
  }, [wordCoreCount, wordCount, wordDensity]);

  useEffect(() => {
    viewRef.current = view;
    sceneRef.current?.setView(view);
  }, [view]);

  useEffect(() => {
    hoverRef.current = hoverIndex;
    sceneRef.current?.setHover(hoverIndex);
  }, [hoverIndex]);

  const poster = galaxyPosterFor(themeId);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas || mode !== "webgl") return;

    const wrapElement: HTMLDivElement = wrap;
    const palette = galaxyPaletteFor(themeId);
    const canvasElement: HTMLCanvasElement = canvas;
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false;
    let scene: OperationsScene | null = null;
    let rafId = 0;
    let lastDrawAt = 0;
    let startedAt = 0;
    let frames = 0;
    let frameTotal = 0;
    let observer: ResizeObserver | null = null;

    const quality: GalaxyQuality = resolveGalaxyQuality({
      viewportWidth: Math.max(320, wrapElement.clientWidth),
      reducedMotion: motionQuery.matches,
      lowPerformance: false,
    });
    qualityAnimateRef.current = quality.animate;

    const stats: OperationsRuntimeStats = {
      mode: "pending",
      tier: quality.tier,
      particles: quality.particleCount,
      dpr: 1,
      fpsCap: quality.fpsCap,
      frames: 0,
      avgFrameMs: 0,
      firstFrameMs: 0,
      paused: false,
      animate: quality.animate,
      zoom: zoomRef.current,
      rotationPaused: !rotationRef.current,
      systemZoom: systemZoomRef.current,
      systemRotationPaused: !systemRotationRef.current,
    };
    statsRef.current = stats;

    function publish(partial: Partial<OperationsRuntimeStats> = {}) {
      Object.assign(stats, partial, {
        frames,
        avgFrameMs: frames > 0 ? frameTotal / Math.min(frames, GALAXY_CONFIG.frameSampleFrames) : 0,
      });
      (window as Window & { __operationsGalaxyStats?: OperationsRuntimeStats })
        .__operationsGalaxyStats = stats;
    }

    function readSize() {
      const rect = wrapElement.getBoundingClientRect();
      return {
        width: Math.max(320, Math.round(rect.width)),
        height: Math.max(320, Math.round(rect.height)),
      };
    }

    function frame(timestamp: number) {
      if (disposed || !scene) return;
      rafId = window.requestAnimationFrame(frame);
      if (document.hidden) {
        stats.paused = true;
        return;
      }

      const minInterval = 1000 / quality.fpsCap;
      if (lastDrawAt && timestamp - lastDrawAt < minInterval - 1.5) return;

      const delta = lastDrawAt ? timestamp - lastDrawAt : 16;
      lastDrawAt = timestamp;

      const drawStart = performance.now();
      scene.render(timestamp - startedAt, delta);
      const cost = performance.now() - drawStart;

      frames += 1;
      if (frames <= GALAXY_CONFIG.frameSampleFrames) frameTotal += cost;
      if (frames % 30 === 0) publish({ mode: "webgl", paused: false });
    }

    function startLoop() {
      // 普通模式常驻 rAF；reduced-motion 下只有用户主动打开自转时才跑。
      if (disposed || rafId || !scene) return;
      if (!quality.animate && !rotationRef.current && !systemRotationRef.current) return;
      if (document.hidden) return;
      startedAt = performance.now() - frames * 16;
      lastDrawAt = 0;
      rafId = window.requestAnimationFrame(frame);
    }

    function stopLoop() {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function renderStill() {
      if (!scene) return;
      scene.render(performance.now() - startedAt, 16, true);
    }

    loopRef.current = {
      start: startLoop,
      stop: stopLoop,
      isStopped: () => rafId === 0,
      renderStill,
    };

    const size = readSize();
    const dpr = effectivePixelRatio(quality, window.devicePixelRatio || 1);

    void import("@/lib/operations-scene")
      .then(({ createOperationsScene }) => {
        if (disposed) return null;
        const created = createOperationsScene({
          canvas: canvasElement,
          quality,
          width: size.width,
          height: size.height,
          dpr,
          palette,
          onFrame: (next) => {
            stats.blackHole = next.blackHole;
            stats.debug = next.debug;
            stats.camera = next.camera;
            stats.systemStar = next.systemStar;
            onFrameRef.current(next);
          },
        });
        if (!created) return null;

        scene = created;
        sceneRef.current = created;
        created.setWordCount(
          wordCountRef.current,
          wordCoreCountRef.current,
          wordDensityRef.current,
        );
        created.setView(viewRef.current);
        created.setHover(hoverRef.current);
        created.setZoom("river", zoomRef.current);
        created.setZoom("system", systemZoomRef.current);
        created.setRotationPaused(!rotationRef.current, "river");
        created.setRotationPaused(!systemRotationRef.current, "system");
        stats.zoom = zoomRef.current;
        stats.rotationPaused = !rotationRef.current;
        stats.systemZoom = systemZoomRef.current;
        stats.systemRotationPaused = !systemRotationRef.current;

        const motionEnabled = quality.animate
          || rotationRef.current
          || systemRotationRef.current;
        const drawStart = performance.now();
        created.render(0, 16, !motionEnabled);
        stats.dpr = dpr;
        stats.firstFrameMs = performance.now() - drawStart;
        frames = 1;
        frameTotal = stats.firstFrameMs;
        publish({ mode: "webgl" });
        setDataMode("webgl");

        if (motionEnabled) startLoop();

        return created;
      })
      .catch((error: unknown) => {
        if (disposed) return;
        console.error("[operations] 3D 场景启动失败", error);
        scene?.dispose();
        scene = null;
        sceneRef.current = null;
        setDataMode("static");
      });

    const onResize = () => {
      if (!scene) return;
      const next = readSize();
      const nextDpr = effectivePixelRatio(quality, window.devicePixelRatio || 1);
      stats.dpr = nextDpr;
      scene.setViewport(next.width, next.height, nextDpr);
      if (loopRef.current?.isStopped()) scene.render(0, 16, true);
    };
    observer = new ResizeObserver(onResize);
    observer.observe(wrap);

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const rect = wrapElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
      scene?.setPointer(x, y);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
        stats.paused = true;
        publish({ mode: "webgl", paused: true });
      } else {
        stats.paused = false;
        publish({ mode: "webgl", paused: false });
        startLoop();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    publish({ mode: "pending", dpr });

    return () => {
      disposed = true;
      stopLoop();
      loopRef.current = null;
      statsRef.current = null;
      observer?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      scene?.dispose();
      scene = null;
      sceneRef.current = null;
    };
  }, [mode, themeId]);

  useEffect(() => {
    sceneRef.current?.setWordCount(wordCount, wordCoreCount, wordDensity);
  }, [wordCoreCount, wordCount, wordDensity]);

  return (
    <div className="og-3d" data-mode={dataMode} ref={wrapRef} aria-hidden="true">
      <picture className="og-3d-poster">
        <source
          media={`(max-width: ${GALAXY_CONFIG.mobileBreakpoint - 1}px)`}
          srcSet={poster.mobile}
        />
        <img alt="" decoding="async" src={poster.desktop} />
      </picture>
      <canvas className="og-3d-canvas" ref={canvasRef} />
      <div className="og-3d-stars" />
    </div>
  );
});
