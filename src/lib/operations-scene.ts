import * as THREE from "three";

import { GALAXY_CONFIG, type GalaxyPalette } from "./galaxy-config";
import {
  buildDiskHaze,
  buildDustLanes,
  buildSpiralArms,
  buildStarField,
  computeParallaxTarget,
  dampValue,
  galaxyRotation,
  type GalaxyQuality,
} from "./galaxy";
import { createGlowTexture, createPointsLayer, withAlpha } from "./galaxy-three";
import {
  OPERATIONS_FLOW_EDGES,
  OPERATIONS_NODE_IDS,
  OPERATIONS_ORBIT,
  nodeOrbitPoint,
  resolveOperationsComposition,
  wordOrbitPoint,
} from "./operations-galaxy";

/**
 * 运营河系的 Three.js 场景（ADR-111）。
 *
 * 与首页共用同一套粒子几何、着色器、配色与相机参数（`galaxy.ts` /
 * `galaxy-three.ts`），在盘面中心加一颗带吸积盘与光子环的黑洞，
 * 六个运营节点固定在盘面轨道上。DOM 覆层（节点按钮、词云、雷达）
 * 通过 `onFrame` 拿到投影后的屏幕坐标，自己写 transform，不触发 React 渲染。
 *
 * 不引入付费库；只在客户端动态 import。
 */

const TAU = Math.PI * 2;

/** 黑洞与吸积盘的局部尺寸（盘面局部坐标，1 = 星系半径）。 */
const BLACK_HOLE = {
  eventHorizon: 0.078,
  photonInner: 0.086,
  photonOuter: 0.094,
  diskSize: 0.62,
  diskSpinSeconds: 16,
  haloScale: 0.62,
} as const;

export interface OperationsNodeFrame {
  /** 相对画布左上角的像素坐标。 */
  x: number;
  y: number;
  /** 近大远小系数。 */
  scale: number;
  visible: boolean;
}

export interface OperationsWordFrame {
  x: number;
  y: number;
  opacity: number;
  visible: boolean;
}

export interface OperationsFrame {
  width: number;
  height: number;
  nodes: OperationsNodeFrame[];
  words: OperationsWordFrame[];
}

export interface OperationsScene {
  readonly particleCount: number;
  render(elapsedMs: number, deltaMs: number, still?: boolean): void;
  setViewport(width: number, height: number, dpr: number): void;
  setPointer(normalizedX: number, normalizedY: number): void;
  setWordCount(count: number): void;
  /** 推近到第 index 个节点；传 null 拉回河系全景。 */
  setFocus(index: number | null): void;
  dispose(): void;
}

function createAccretionTexture(palette: GalaxyPalette): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");

  if (context) {
    const half = size / 2;
    context.translate(half, half);

    // 底：从内缘到外缘的径向渐变。
    const base = context.createRadialGradient(0, 0, half * 0.14, 0, 0, half * 0.5);
    base.addColorStop(0, withAlpha(palette.coreWhite, 0));
    base.addColorStop(0.16, withAlpha(palette.coreWhite, 0.95));
    base.addColorStop(0.26, withAlpha(palette.coreWarm, 0.72));
    base.addColorStop(0.44, withAlpha(palette.gold, 0.36));
    base.addColorStop(0.7, withAlpha(palette.dust, 0.14));
    base.addColorStop(0.92, withAlpha(palette.dustDeep, 0.04));
    base.addColorStop(1, withAlpha(palette.voidDeep, 0));
    context.fillStyle = base;
    context.beginPath();
    context.arc(0, 0, half * 0.5, 0, TAU);
    context.fill();

    // 弧状亮纹：黄金角铺开，转到哪一帧都保持同样的花纹密度。
    for (let index = 0; index < 260; index += 1) {
      const angle = index * 2.399963229728653;
      const inner = half * (0.16 + ((index * 7) % 11) / 11 * 0.06);
      const outer = half * (0.24 + ((index * 13) % 17) / 17 * 0.24);
      const width = 1 + ((index * 5) % 7) / 7 * 3.5;
      const alpha = 0.05 + ((index * 3) % 9) / 9 * 0.12;
      context.beginPath();
      context.arc(0, 0, outer, angle, angle + 0.05 + ((index * 11) % 7) * 0.012);
      context.strokeStyle = withAlpha(
        index % 3 === 0 ? palette.coreWhite : palette.gold,
        alpha,
      );
      context.lineWidth = width;
      context.stroke();
      // 内侧再补一段更细的亮线，形成「内侧更热」的层次。
      context.beginPath();
      context.arc(0, 0, inner, angle, angle + 0.04);
      context.strokeStyle = withAlpha(palette.coreWhite, alpha * 0.9);
      context.lineWidth = Math.max(0.6, width * 0.45);
      context.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.LinearSRGBColorSpace;

  return texture;
}

/** 节点在盘面轨道上的辉光（billboard）。 */
function createNodeHalo(
  texture: THREE.Texture,
  palette: GalaxyPalette,
): THREE.Sprite {
  const material = new THREE.SpriteMaterial({
    map: texture,
    color: new THREE.Color(palette.coreWhite),
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.setScalar(0.13);

  return sprite;
}

/** 六节点之间的闭环弧线 + 箭头；capture → demand 用虚线弦补上。 */
function createFlowLines(palette: GalaxyPalette): THREE.Group {
  const group = new THREE.Group();
  const radius = OPERATIONS_ORBIT.nodeRadius + 0.1;
  const count = OPERATIONS_NODE_IDS.length;
  const lineColor = new THREE.Color(palette.gold);

  for (let index = 0; index < count; index += 1) {
    const from = nodeOrbitPoint(index, count, radius);
    const to = nodeOrbitPoint((index + 1) % count, count, radius);
    const mid = (from.angle + to.angle) / 2;
    const points: THREE.Vector3[] = [];
    const steps = 40;
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const angle = from.angle + (to.angle - from.angle) * t;
      points.push(new THREE.Vector3(
        Math.cos(angle) * radius,
        Math.sin(angle) * radius,
        0.02,
      ));
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: lineColor,
      transparent: true,
      opacity: 0.28,
      depthTest: false,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    line.renderOrder = 12;
    group.add(line);

    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.018, 0.05, 8),
      new THREE.MeshBasicMaterial({
        color: lineColor,
        transparent: true,
        opacity: 0.7,
        depthTest: false,
        depthWrite: false,
      }),
    );
    arrow.position.set(Math.cos(mid) * radius, Math.sin(mid) * radius, 0.025);
    arrow.rotation.z = mid + Math.PI / 2;
    arrow.renderOrder = 13;
    group.add(arrow);
  }

  // capture → demand：跨环弦，虚线。
  const captureIndex = OPERATIONS_NODE_IDS.indexOf("capture");
  const demandIndex = OPERATIONS_NODE_IDS.indexOf("demand");
  const hasChord = OPERATIONS_FLOW_EDGES.some(
    ([from, to]) => from === "capture" && to === "demand",
  );
  if (hasChord && captureIndex >= 0 && demandIndex >= 0) {
    const from = nodeOrbitPoint(captureIndex, count, radius);
    const to = nodeOrbitPoint(demandIndex, count, radius);
    const chordGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(from.x, from.y, 0.03),
      new THREE.Vector3(to.x, to.y, 0.03),
    ]);
    const chordMaterial = new THREE.LineDashedMaterial({
      color: lineColor,
      transparent: true,
      opacity: 0.32,
      dashSize: 0.045,
      gapSize: 0.035,
      depthTest: false,
      depthWrite: false,
    });
    const chord = new THREE.Line(chordGeometry, chordMaterial);
    chord.computeLineDistances();
    chord.renderOrder = 12;
    group.add(chord);
  }

  return group;
}

/** 一圈细轨道。 */
function createOrbitRing(
  radius: number,
  palette: GalaxyPalette,
  opacity: number,
): THREE.LineLoop {
  const points: THREE.Vector3[] = [];
  const segments = 180;
  for (let index = 0; index < segments; index += 1) {
    const angle = (index / segments) * TAU;
    points.push(new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, 0.008));
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color: new THREE.Color(palette.gold),
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
  });
  const ring = new THREE.LineLoop(geometry, material);
  ring.renderOrder = 11;

  return ring;
}

export function createOperationsScene(options: {
  canvas: HTMLCanvasElement;
  quality: GalaxyQuality;
  width: number;
  height: number;
  dpr: number;
  palette: GalaxyPalette;
  onFrame?: (frame: OperationsFrame) => void;
}): OperationsScene | null {
  const { canvas, quality, width, height, dpr, palette, onFrame } = options;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: false,
    antialias: false,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(new THREE.Color(palette.voidDeep), 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    GALAXY_CONFIG.camera.fovDeg,
    Math.max(0.2, width / Math.max(1, height)),
    GALAXY_CONFIG.camera.near,
    GALAXY_CONFIG.camera.far,
  );
  let viewWidth = width;
  let viewHeight = height;

  const composition = resolveOperationsComposition({
    aspect: width / Math.max(1, height),
    mobile: quality.mobile,
  });

  const pivot = new THREE.Group();
  const root = new THREE.Group();
  const facing = new THREE.Group();
  const tilt = new THREE.Group();
  const spin = new THREE.Group();
  const nodesGroup = new THREE.Group();
  const blackHole = new THREE.Group();
  const accretionSpin = new THREE.Group();

  root.position.set(composition.offsetX, composition.offsetY, 0);
  root.rotation.z = composition.rollRad;
  root.scale.setScalar(composition.scale);
  facing.rotation.y = composition.facingRad;
  tilt.rotation.x = composition.tiltRad;

  pivot.add(root);
  root.add(facing);
  facing.add(tilt);
  tilt.add(spin, nodesGroup, blackHole);
  blackHole.add(accretionSpin);
  scene.add(pivot);

  /* ---------- 与首页同一套粒子层 ---------- */
  const arms = buildSpiralArms(quality.arms, palette);
  const haze = buildDiskHaze(quality.haze, palette);
  const dust = buildDustLanes(quality.dust, palette);
  const stars = buildStarField(quality.stars, palette);

  const hazeLayer = createPointsLayer(
    haze,
    { twinkle: 0, opacity: 0.9, softness: 1.1, blending: THREE.AdditiveBlending },
    dpr,
    quality.pointScale,
  );
  const armsLayer = createPointsLayer(
    arms,
    {
      twinkle: GALAXY_CONFIG.twinkle.arms,
      opacity: 1,
      softness: 1.7,
      blending: THREE.AdditiveBlending,
    },
    dpr,
    quality.pointScale,
  );
  const starLayer = createPointsLayer(
    stars,
    {
      twinkle: GALAXY_CONFIG.twinkle.stars,
      opacity: 1,
      softness: 1.3,
      blending: THREE.AdditiveBlending,
    },
    dpr,
    quality.pointScale,
  );
  const dustLayer = createPointsLayer(
    dust,
    {
      twinkle: 0,
      opacity: GALAXY_CONFIG.dust.opacity,
      softness: 1.2,
      blending: THREE.NormalBlending,
    },
    dpr,
    quality.pointScale,
  );

  starLayer.points.renderOrder = 0;
  hazeLayer.points.renderOrder = 1;
  armsLayer.points.renderOrder = 3;
  dustLayer.points.renderOrder = 4;

  spin.add(hazeLayer.points, armsLayer.points, dustLayer.points);
  pivot.add(starLayer.points);

  /* ---------- 中心黑洞 ---------- */
  const glowTexture = createGlowTexture(palette);

  const horizon = new THREE.Mesh(
    new THREE.SphereGeometry(BLACK_HOLE.eventHorizon, 32, 32),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
    }),
  );
  horizon.renderOrder = 20;
  blackHole.add(horizon);

  const accretionTexture = createAccretionTexture(palette);
  const accretion = new THREE.Mesh(
    new THREE.PlaneGeometry(BLACK_HOLE.diskSize, BLACK_HOLE.diskSize),
    new THREE.MeshBasicMaterial({
      map: accretionTexture,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
    }),
  );
  accretion.renderOrder = 21;
  accretionSpin.add(accretion);

  const photonRing = new THREE.Mesh(
    new THREE.RingGeometry(BLACK_HOLE.photonInner, BLACK_HOLE.photonOuter, 96),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(palette.coreWhite),
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    }),
  );
  photonRing.renderOrder = 22;
  blackHole.add(photonRing);

  const innerHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color: new THREE.Color(palette.coreWhite),
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.85,
    }),
  );
  innerHalo.scale.setScalar(BLACK_HOLE.haloScale);
  innerHalo.renderOrder = 23;
  blackHole.add(innerHalo);

  const outerHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture,
      color: new THREE.Color(palette.gold),
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.3,
    }),
  );
  outerHalo.scale.setScalar(BLACK_HOLE.haloScale * 2.6);
  outerHalo.renderOrder = 23;
  blackHole.add(outerHalo);

  /* ---------- 轨道、闭环与节点辉光 ---------- */
  nodesGroup.add(createFlowLines(palette));
  nodesGroup.add(createOrbitRing(OPERATIONS_ORBIT.nodeRadius, palette, 0.22));
  nodesGroup.add(createOrbitRing(OPERATIONS_ORBIT.nodeRadius + 0.1, palette, 0.1));

  const nodePositions = OPERATIONS_NODE_IDS.map((_, index) =>
    nodeOrbitPoint(index, OPERATIONS_NODE_IDS.length),
  );
  const nodeSprites = nodePositions.map((point) => {
    const sprite = createNodeHalo(glowTexture, palette);
    sprite.position.set(point.x, point.y, 0.02);
    sprite.renderOrder = 24;
    nodesGroup.add(sprite);
    const halo = createNodeHalo(glowTexture, palette);
    halo.material.color = new THREE.Color(palette.gold);
    halo.material.opacity = 0.32;
    halo.scale.setScalar(0.3);
    halo.position.set(point.x, point.y, 0.01);
    halo.renderOrder = 23;
    nodesGroup.add(halo);

    return sprite;
  });

  /* ---------- 指针视差与相机过渡 ---------- */
  const pointer = { targetX: 0, targetY: 0, currentX: 0, currentY: 0 };
  const maxParallax = (GALAXY_CONFIG.parallax.maxDeg * Math.PI) / 180;
  const cameraState = {
    distance: GALAXY_CONFIG.camera.distance,
    targetDistance: GALAXY_CONFIG.camera.distance,
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
  };
  let wordCount = 0;
  let lastElapsed = 0;

  const projected = new THREE.Vector3();
  const world = new THREE.Vector3();

  function projectPoint(
    point: { x: number; y: number; z: number },
    container: THREE.Object3D,
  ): { x: number; y: number; depth: number; visible: boolean } {
    world.set(point.x, point.y, point.z);
    container.localToWorld(world);
    projected.copy(world).project(camera);

    return {
      x: (projected.x * 0.5 + 0.5) * viewWidth,
      y: (-projected.y * 0.5 + 0.5) * viewHeight,
      depth: camera.position.distanceTo(world),
      visible: projected.z < 1 && projected.z > -1,
    };
  }

  function publishFrame() {
    if (!onFrame) return;
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);

    const nodes = nodePositions.map((point) => {
      const result = projectPoint(point, nodesGroup);
      const scale = Math.min(1.25, Math.max(0.62, GALAXY_CONFIG.camera.distance / Math.max(1, result.depth)));

      return { x: result.x, y: result.y, scale, visible: result.visible };
    });

    const words: OperationsWordFrame[] = [];
    for (let index = 0; index < wordCount; index += 1) {
      const result = projectPoint(wordOrbitPoint(index, wordCount), tilt);
      const depthNdc = projected.z;
      const opacity = Math.min(1, Math.max(0.55, 0.95 - depthNdc * 0.35));

      words.push({
        x: result.x,
        y: result.y,
        opacity: result.visible ? opacity : 0,
        visible: result.visible,
      });
    }

    onFrame({ width: viewWidth, height: viewHeight, nodes, words });
  }

  function applyCamera(instant: boolean) {
    if (instant) {
      cameraState.distance = cameraState.targetDistance;
      cameraState.x = cameraState.targetX;
      cameraState.y = cameraState.targetY;
    }
    camera.position.set(cameraState.x, cameraState.y, cameraState.distance);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
  }

  applyCamera(true);

  function render(elapsedMs: number, deltaMs: number, still = false) {
    lastElapsed = elapsedMs;
    const animate = quality.animate && !still;
    const seconds = elapsedMs / 1000;

    if (animate) {
      const target = computeParallaxTarget(pointer.targetX, pointer.targetY, maxParallax);
      pointer.currentX = dampValue(
        pointer.currentX,
        target.x,
        deltaMs,
        GALAXY_CONFIG.parallax.halfLifeMs,
      );
      pointer.currentY = dampValue(
        pointer.currentY,
        target.y,
        deltaMs,
        GALAXY_CONFIG.parallax.halfLifeMs,
      );

      const breath = GALAXY_CONFIG.breathing.enabled
        ? Math.sin(
            ((seconds % GALAXY_CONFIG.breathing.periodSeconds)
              / GALAXY_CONFIG.breathing.periodSeconds) * TAU,
          )
        : 0;

      pivot.rotation.x =
        pointer.currentX
        + (breath * (GALAXY_CONFIG.breathing.amplitudeDeg * Math.PI)) / 180;
      pivot.rotation.y = pointer.currentY;

      cameraState.distance = dampValue(
        cameraState.distance,
        cameraState.targetDistance,
        deltaMs,
        190,
      );
      cameraState.x = dampValue(cameraState.x, cameraState.targetX, deltaMs, 190);
      cameraState.y = dampValue(cameraState.y, cameraState.targetY, deltaMs, 190);
      applyCamera(false);
    }

    spin.rotation.z =
      (still ? GALAXY_CONFIG.rotation.posterAngleRad : galaxyRotation(elapsedMs))
      * composition.spinSign;
    accretionSpin.rotation.z =
      (still ? 0 : (elapsedMs / (BLACK_HOLE.diskSpinSeconds * 1000)) * TAU)
      * composition.spinSign;

    const time = still ? 0 : seconds;
    for (const layer of [hazeLayer, armsLayer, starLayer, dustLayer]) {
      layer.material.uniforms.uTime.value = time;
    }

    publishFrame();
    renderer.render(scene, camera);
  }

  function applyComposition(nextWidth: number, nextHeight: number) {
    const aspect = nextWidth / Math.max(1, nextHeight);
    const next = resolveOperationsComposition({ aspect, mobile: quality.mobile });

    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    root.position.set(next.offsetX, next.offsetY, 0);
    root.rotation.z = next.rollRad;
    root.scale.setScalar(next.scale);
    facing.rotation.y = next.facingRad;
    tilt.rotation.x = next.tiltRad;
  }

  return {
    particleCount: quality.particleCount,
    render,
    setViewport(nextWidth: number, nextHeight: number, nextDpr: number) {
      viewWidth = nextWidth;
      viewHeight = nextHeight;
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(nextWidth, nextHeight, false);
      for (const layer of [hazeLayer, armsLayer, starLayer, dustLayer]) {
        layer.material.uniforms.uPixelRatio.value = nextDpr;
      }
      applyComposition(nextWidth, nextHeight);
      publishFrame();
    },
    setPointer(normalizedX: number, normalizedY: number) {
      if (!GALAXY_CONFIG.parallax.enabled) return;
      pointer.targetX = normalizedX;
      pointer.targetY = normalizedY;
    },
    setWordCount(nextCount: number) {
      wordCount = Math.max(0, Math.floor(nextCount));
      publishFrame();
    },
    setFocus(index: number | null) {
      if (index === null) {
        cameraState.targetDistance = GALAXY_CONFIG.camera.distance;
        cameraState.targetX = 0;
        cameraState.targetY = 0;
      } else {
        scene.updateMatrixWorld(true);
        world.set(
          nodePositions[index].x,
          nodePositions[index].y,
          nodePositions[index].z,
        );
        nodesGroup.localToWorld(world);
        cameraState.targetDistance = GALAXY_CONFIG.camera.distance * 0.62;
        cameraState.targetX = world.x * 0.34;
        cameraState.targetY = world.y * 0.34;
      }

      if (!quality.animate) {
        applyCamera(true);
        render(lastElapsed, 16, true);
      }
    },
    dispose() {
      for (const layer of [hazeLayer, armsLayer, starLayer, dustLayer]) {
        layer.points.geometry.dispose();
        layer.material.dispose();
      }
      for (const sprite of nodeSprites) {
        sprite.material.dispose();
      }
      nodesGroup.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
          object.geometry.dispose();
          const material = object.material;
          if (Array.isArray(material)) material.forEach((item) => item.dispose());
          else material.dispose();
        }
        if (object instanceof THREE.Sprite) object.material.dispose();
      });
      horizon.geometry.dispose();
      (horizon.material as THREE.Material).dispose();
      accretion.geometry.dispose();
      (accretion.material as THREE.Material).dispose();
      accretionTexture.dispose();
      photonRing.geometry.dispose();
      (photonRing.material as THREE.Material).dispose();
      innerHalo.material.dispose();
      outerHalo.material.dispose();
      glowTexture.dispose();
      renderer.dispose();
    },
  };
}
