import * as THREE from "three";

import { GALAXY_CONFIG, type GalaxyPalette } from "./galaxy-config";
import {
  buildDiskHaze,
  buildDustLanes,
  buildSpiralArms,
  buildStarField,
  computeParallaxTarget,
  dampValue,
  type GalaxyQuality,
} from "./galaxy";
import { createGlowTexture, createPointsLayer, withAlpha } from "./galaxy-three";
import {
  OPERATIONS_FLOW_EDGES,
  OPERATIONS_NODE_COLORS,
  OPERATIONS_NODE_IDS,
  OPERATIONS_ORBIT,
  OPERATIONS_SYSTEM,
  OPERATIONS_WORD_LAYOUT,
  clampOrbitPitch,
  clampOrbitZoom,
  nodeOrbitPoint,
  operationsWordPlacements,
  resolveMoonCameraDistance,
  resolveOperationsComposition,
  resolveOperationsLabelAlign,
  resolveOperationsWordCoreCount,
  resolveOrbitCameraPose,
  resolveSystemCameraDistance,
  satelliteOrbitPoint,
  satellitePlacement,
  systemOrbitPoint,
  systemPlanetPlacement,
  type OperationsCameraLevel,
  type OperationsWordPlacement,
  type OperationsWordDensity,
  type OperationsNodeId,
  type SystemBodyPlacement,
} from "./operations-galaxy";

/**
 * 运营河系的 Three.js 场景（ADR-111 / ADR-112）。
 *
 * 三层共用同一个渲染器与同一个相机：
 * - 河系：与首页同源的粒子银河 + 中心黑洞，六个节点在盘面轨道上；
 * - 星系：被点中的节点位置升起一颗有体积的恒星，子区域行星在倾斜的
 *   3D 轨道上公转；
 * - 地月：点中的行星停住公转，卫星在自己的轨道面上环绕，相机在同一
 *   场景里连续推近，不切页面、不换 canvas。
 *
 * 标签不画在 WebGL 里：每帧把天体世界坐标投影回屏幕，DOM 覆层只写
 * transform / opacity，保持文字清晰、可聚焦、可点击，也天然朝向相机。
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

/** 星系层相对河系盘面的额外俯仰，让轨道更开、更像立体的星系仪。 */
const SYSTEM_PLANE_TILT = -0.12;
/** 地月层相对星系轨道面的额外倾角。 */
const SATELLITE_PLANE_TILT = -0.34;
const SATELLITE_PLANE_ROLL = 0.16;
/** 节点星球旁两颗小卫星的轨道面倾角：错开一点，读起来才是立体轨道。 */
const NODE_SATELLITE_TILT = 0.55;

const ATMOSPHERE_VERTEX = `
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const STAR_VERTEX = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const STAR_FRAGMENT = `
  uniform sampler2D uMap;
  uniform vec3 uTint;

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    vec3 tex = texture2D(uMap, vUv).rgb;
    float facing = max(dot(normalize(vNormal), normalize(vView)), 0.0);
    // 临边昏暗：中心最亮，边缘收暗，球体才有体积而不是一张白圆片。
    float limb = 0.3 + 0.7 * pow(facing, 0.62);
    // 压一点高光，保留米粒与暗斑的层次，避免叠加后整颗球削顶成纯白。
    vec3 surface = mix(tex, tex * tex, 0.32) * 1.18;
    gl_FragColor = vec4(surface * uTint * limb, 1.0);
  }
`;

const ATMOSPHERE_FRAGMENT = `
  uniform vec3 uColor;
  uniform float uPower;
  uniform float uStrength;

  varying vec3 vNormal;
  varying vec3 vView;

  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), uPower);
    gl_FragColor = vec4(uColor, rim * uStrength);
  }
`;

const RING_VERTEX = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RING_FRAGMENT = `
  uniform vec3 uColor;
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    float radius = length(vUv - vec2(0.5)) * 2.0;
    float bands = 0.74 + 0.26 * sin(radius * 24.0);
    float edge = smoothstep(0.62, 0.78, radius) * smoothstep(1.0, 0.94, radius);
    gl_FragColor = vec4(uColor, edge * bands * uOpacity);
  }
`;

/** 调色板里的颜色是取样出来的 sRGB；这里不做二次色彩转换。 */
function rawColor(hex: string): THREE.Color {
  return new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);
}

/**
 * 把盘面局部 z（真正的厚度方向）按倍数撑开（ADR-116）。
 *
 * 首页银河是一条很薄的盘；运营河系需要 UFO 一样的体积感，于是在
 * 场景侧只放大 z 分布，不另写一套几何。`center` 保留该层的平均高度。
 */
function inflateDiskThickness(
  geometry: { positions: Float32Array },
  factor: number,
  center = 0,
): void {
  for (let index = 2; index < geometry.positions.length; index += 3) {
    geometry.positions[index] =
      (geometry.positions[index] - center) * factor + center;
  }
}

export type OperationsSceneLevel = "river" | "system" | "moon";

export interface OperationsSceneView {
  level: OperationsSceneLevel;
  /** 当前节点在 `OPERATIONS_NODE_IDS` 里的下标；河系层为 null。 */
  nodeIndex: number | null;
  /** 当前行星在节点 `planets` 里的下标；非地月层为 null。 */
  planetIndex: number | null;
  planetCount: number;
  satelliteCount: number;
}

export interface OperationsNodeFrame {
  /** 相对画布左上角的像素坐标。 */
  x: number;
  y: number;
  /** 近大远小系数。 */
  scale: number;
  /** 星球在屏幕上的半径（像素）；DOM 的点击圆与标签偏移都按它算。 */
  radius: number;
  /** 标签贴边对齐，避免接近画布左右边时被裁切。 */
  labelAlign: "start" | "center" | "end";
  /** 星球在画面下半部时标签翻到上方，避免压到画布底边。 */
  labelAbove: boolean;
  visible: boolean;
}

export interface OperationsWordFrame {
  x: number;
  y: number;
  /** 近大远小：随盘面深度轻微缩放。 */
  scale: number;
  opacity: number;
  visible: boolean;
}

/**
 * 3D 天体的投影结果：DOM 标签放在球体外侧，所以除了屏幕坐标还要给出
 * 屏幕半径与「从星系中心指向该天体」的单位方向。
 */
export interface OperationsBodyFrame {
  x: number;
  y: number;
  /** 球体在屏幕上的半径（像素）。 */
  radius: number;
  /** 标签应该朝向的单位方向（屏幕坐标，已归一化）。 */
  dirX: number;
  dirY: number;
  /** 标签字号缩放（近大远小）。 */
  scale: number;
  /** 被前景恒星 / 行星挡住时压暗，但仍可点击。 */
  opacity: number;
  visible: boolean;
}

export interface OperationsFrame {
  width: number;
  height: number;
  nodes: OperationsNodeFrame[];
  words: OperationsWordFrame[];
  /** 星系层的行星 / 地月层的卫星，顺序与配置数组一致。 */
  targets: OperationsBodyFrame[];
  /** 黑洞中心的屏幕坐标与屏幕半径；验收脚本用它检查是否居中。 */
  blackHole: { x: number; y: number; radius: number };
  /** 当前相机机位；验收脚本用它对比转场终点与无动画进入是否同一姿态。 */
  camera: {
    x: number;
    y: number;
    z: number;
    lookX: number;
    lookY: number;
    lookZ: number;
    distance: number;
  };
  /** 系统恒星的屏幕圆心与半径；转场 / 白点检查都用它。 */
  systemStar: {
    x: number;
    y: number;
    radius: number;
    worldX: number;
    worldY: number;
    worldZ: number;
  } | null;
  /** 场景自检：返回河系后星系层不可见（不叠影），节点星球恒为六颗。 */
  debug: {
    systemActive: boolean;
    nodePlanets: number;
    /** 目标星系是否已经预热（材质 / 贴图预编译过）。 */
    systemWarmed: boolean;
  };
}

export interface OperationsScene {
  readonly particleCount: number;
  render(elapsedMs: number, deltaMs: number, still?: boolean): void;
  setViewport(width: number, height: number, dpr: number): void;
  setPointer(normalizedX: number, normalizedY: number): void;
  /** 词数 + 核心词数 + 密度；布局由 `operationsWordPlacements` 一次算好。 */
  setWordCount(count: number, coreCount?: number, density?: OperationsWordDensity): void;
  /** 切换河系 / 星系 / 地月；相机在同一场景里过渡。 */
  setView(view: OperationsSceneView): void;
  /**
   * 预热目标星系（ADR-129，条目 71）：在动画开始前把恒星、行星、材质与
   * 贴图建好并预编译，飞行期间只动相机，不在中途建场景。预热后保持隐藏。
   */
  warmSystem(nodeIndex: number, planetCount: number): void;
  /**
   * 河系 ⇄ 星系的连续空间转场（ADR-129，条目 71）：相机从当前机位按
   * 缓动插值到目标层的实时机位（每一帧都按场景当前姿态重算，落点与
   * 「无动画进入」完全一致）。相机到终点的那一帧回调 `onComplete`，
   * 调用方此时才切 UI 层。减少动态效果时直接落到目标机位并立即回调。
   */
  startFlight(
    target: OperationsCameraLevel,
    nodeIndex: number | null,
    durationMs: number,
    onComplete?: () => void,
  ): void;
  /** 悬停高亮当前层的第 index 个天体；null 取消。 */
  setHover(index: number | null): void;
  /** 缩放指定层（0.6–2.5）；超出范围由场景夹取。 */
  setZoom(level: OperationsCameraLevel, zoom: number): void;
  /** 拖拽旋转指定层：增量方位角 / 俯仰角（弧度）。 */
  orbitBy(level: OperationsCameraLevel, deltaYaw: number, deltaPitch: number): void;
  /** 回到指定层的默认取景与缩放（不动自转开关）。 */
  resetView(level: OperationsCameraLevel): void;
  /** 暂停 / 继续指定层的自转（河系盘与黑洞吸积盘 / 星系公转与恒星自转）。 */
  setRotationPaused(paused: boolean, level?: OperationsCameraLevel): void;
  dispose(): void;
}

/* ------------------------------------------------------------------ */
/* 画布贴图：星面、行星表面、日冕                                      */
/* ------------------------------------------------------------------ */

interface PlanetSurface {
  light: string;
  base: string;
  dark: string;
  accent: string;
}

/**
 * 七套地表色。主题只决定背景，行星保留各自的地貌色，
 * 否则七颗球在深空里都会糊成同一种灰蓝。
 */
const PLANET_SURFACES: PlanetSurface[] = [
  { light: "#E8A26E", base: "#B8683C", dark: "#5C3020", accent: "#F3C795" },
  { light: "#8FC6EA", base: "#477CA8", dark: "#1E3A58", accent: "#D2ECF9" },
  { light: "#B3D79E", base: "#628C55", dark: "#2C452D", accent: "#E1EFC0" },
  { light: "#C4A6E2", base: "#7A5AA2", dark: "#382850", accent: "#E8D8F5" },
  { light: "#EAD29B", base: "#AE8A54", dark: "#594327", accent: "#F7E7BE" },
  { light: "#D5EEF7", base: "#7CAEC4", dark: "#395B6C", accent: "#F4FCFF" },
  { light: "#93D6C7", base: "#478C80", dark: "#214A42", accent: "#D4F3EA" },
];

/** 行星表面：纬度色带 + 云带 + 细碎斑块，球体自转时能看出体积。 */
function createPlanetTexture(
  palette: GalaxyPalette,
  tintIndex: number,
  seed: number,
): { texture: THREE.CanvasTexture; surface: PlanetSurface } {
  const width = 512;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  const surface = PLANET_SURFACES[Math.abs(tintIndex) % PLANET_SURFACES.length];

  if (context) {
    // 南北向明暗：极区偏暗，赤道附近偏亮。
    const base = context.createLinearGradient(0, 0, 0, height);
    base.addColorStop(0, surface.dark);
    base.addColorStop(0.16, surface.base);
    base.addColorStop(0.42, surface.light);
    base.addColorStop(0.58, surface.light);
    base.addColorStop(0.84, surface.base);
    base.addColorStop(1, surface.dark);
    context.fillStyle = base;
    context.fillRect(0, 0, width, height);

    // 宽窄、明暗都不同的纬向条带。
    for (let band = 0; band < 20; band += 1) {
      const y = (band / 20) * height;
      const bandHeight = (height / 20) * (0.5 + ((band * 7 + seed) % 9) / 9 * 1.1);
      const color = band % 3 === 0
        ? surface.light
        : band % 3 === 1
          ? surface.dark
          : surface.accent;
      context.fillStyle = withAlpha(color, 0.06 + ((band * 5 + seed) % 7) / 7 * 0.16);
      context.fillRect(0, y, width, bandHeight);
    }

    // 斜向云带 / 风暴纹：让表面有方向感，不是均匀噪点。
    for (let index = 0; index < 26; index += 1) {
      const y = ((index * 47 + seed * 13) % height) + 6;
      const startX = (index * 83 + seed * 29) % width;
      const span = width * (0.18 + ((index * 7) % 5) / 5 * 0.42);
      context.strokeStyle = withAlpha(
        index % 2 === 0 ? surface.accent : surface.dark,
        0.1 + ((index * 3) % 5) / 5 * 0.12,
      );
      context.lineWidth = 2 + ((index * 5) % 4);
      context.beginPath();
      context.ellipse(startX, y, span / 2, 3 + ((index * 3) % 5), -0.12, 0, TAU);
      context.stroke();
    }

    // 峡谷 / 陨石坑。
    for (let index = 0; index < 210; index += 1) {
      const x = ((index * 197 + seed * 37) % width) + 3;
      const y = ((index * 313 + seed * 71) % height) + 3;
      const radius = 1 + ((index * 3 + seed) % 8);
      context.fillStyle = withAlpha(
        index % 2 === 0 ? surface.dark : surface.light,
        0.07 + ((index * 11 + seed) % 5) / 5 * 0.12,
      );
      context.beginPath();
      context.arc(x, y, radius, 0, TAU);
      context.fill();
    }

    // 主题色极薄地压一层，保留一点整体色温。
    context.fillStyle = withAlpha(palette.coreWarm, 0.05);
    context.fillRect(0, 0, width, height);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.LinearSRGBColorSpace;

  return { texture, surface };
}

/**
 * 节点星球的表面（ADR-116）：灰白纹理，由材质按每个节点的固定色相乘。
 *
 * 一份贴图六颗球共用，省内存；明暗与斑驳负责「有体积的星体」，
 * 色相交给 `OPERATIONS_NODE_COLORS`，换主题也不改六类身份色。
 */
function createNodeSurfaceTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");

  if (context) {
    const base = context.createLinearGradient(0, 0, 0, height);
    base.addColorStop(0, "#4B4B55");
    base.addColorStop(0.16, "#9A9AA6");
    base.addColorStop(0.44, "#F2F2F7");
    base.addColorStop(0.58, "#DADAE4");
    base.addColorStop(0.84, "#85858F");
    base.addColorStop(1, "#45454E");
    context.fillStyle = base;
    context.fillRect(0, 0, width, height);

    // 宽窄不一的云带：比起均匀噪点，旋转时更像一颗有大气层的星球。
    for (let band = 0; band < 18; band += 1) {
      const y = (band / 18) * height;
      const bandHeight = (height / 18) * (0.55 + ((band * 7) % 9) / 9 * 1.05);
      const light = band % 3 === 0;
      context.fillStyle = light
        ? `rgba(255, 255, 255, ${0.06 + ((band * 5) % 7) / 7 * 0.12})`
        : `rgba(20, 20, 28, ${0.05 + ((band * 3) % 7) / 7 * 0.13})`;
      context.fillRect(0, y, width, bandHeight);
    }

    // 环流纹与细碎斑点。
    for (let index = 0; index < 140; index += 1) {
      const x = ((index * 173) % width) + 6;
      const y = ((index * 271) % height) + 5;
      const radius = 2 + ((index * 5) % 11);
      const bright = index % 3 !== 0;
      context.fillStyle = bright
        ? `rgba(255, 255, 255, ${0.05 + ((index * 7) % 5) / 5 * 0.11})`
        : `rgba(12, 12, 20, ${0.05 + ((index * 11) % 5) / 5 * 0.1})`;
      context.beginPath();
      context.arc(x, y, radius, 0, TAU);
      context.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.LinearSRGBColorSpace;

  return texture;
}

/** 日冕：一圈长短不一的放射状光线，贴在 additive sprite 上。 */function createCoronaTexture(palette: GalaxyPalette): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");

  if (context) {
    const half = size / 2;
    context.translate(half, half);

    for (let index = 0; index < 44; index += 1) {
      const angle = (index / 44) * TAU;
      const length = half * (0.46 + ((index * 7) % 13) / 13 * 0.48);
      const width = 0.8 + ((index * 5) % 7) / 7 * 2.6;
      const alpha = 0.08 + ((index * 3) % 9) / 9 * 0.2;
      // 光线从恒星表面之外开始，别把星面再涂白。
      context.beginPath();
      context.moveTo(Math.cos(angle) * half * 0.3, Math.sin(angle) * half * 0.3);
      context.lineTo(Math.cos(angle) * length, Math.sin(angle) * length);
      context.strokeStyle = withAlpha(
        index % 4 === 0 ? palette.coreWhite : palette.gold,
        alpha,
      );
      context.lineWidth = width;
      context.stroke();
    }

    // 中心留空，只在外圈形成日冕环。
    const glow = context.createRadialGradient(0, 0, half * 0.2, 0, 0, half * 0.78);
    glow.addColorStop(0, withAlpha(palette.coreWarm, 0));
    glow.addColorStop(0.26, withAlpha(palette.coreWarm, 0.16));
    glow.addColorStop(0.42, withAlpha(palette.gold, 0.13));
    glow.addColorStop(0.68, withAlpha(palette.gold, 0.05));
    glow.addColorStop(1, withAlpha(palette.voidDeep, 0));
    context.fillStyle = glow;
    context.beginPath();
    context.arc(0, 0, half, 0, TAU);
    context.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.LinearSRGBColorSpace;

  return texture;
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

/* ------------------------------------------------------------------ */
/* 河系装饰                                                            */
/* ------------------------------------------------------------------ */

/** 六节点之间的闭环弧线；capture → demand 用虚线弦补上。ADR-116 去掉箭头。 */
function createFlowLines(palette: GalaxyPalette): THREE.Group {
  const group = new THREE.Group();
  const radius = OPERATIONS_ORBIT.nodeRadius + 0.1;
  const count = OPERATIONS_NODE_IDS.length;
  const lineColor = new THREE.Color(palette.gold);

  for (let index = 0; index < count; index += 1) {
    const from = nodeOrbitPoint(index, count, radius);
    const to = nodeOrbitPoint((index + 1) % count, count, radius);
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
  color?: string,
): THREE.LineLoop {
  const points: THREE.Vector3[] = [];
  const segments = 180;
  for (let index = 0; index < segments; index += 1) {
    const angle = (index / segments) * TAU;
    points.push(new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, 0));
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color: new THREE.Color(color ?? palette.gold),
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
  });
  const ring = new THREE.LineLoop(geometry, material);
  ring.renderOrder = 11;

  return ring;
}

/* ------------------------------------------------------------------ */
/* 场景                                                                */
/* ------------------------------------------------------------------ */

interface PlanetVisual {
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  shell: THREE.Mesh;
  glow: THREE.Sprite;
  orbit: THREE.LineLoop;
  placement: SystemBodyPlacement;
  seed: number;
  hover: number;
  glowBase: number;
}

/**
 * 河系层的六颗节点星球（ADR-116）。
 *
 * 每颗都是「球形本体 + 大气 rim + 外扩光晕 + 两颗小卫星」的一组；
 * 本体自转、光晕轻微脉动，悬停时整组提亮。DOM 只拿投影坐标画标签。
 */
interface NodePlanetVisual {
  nodeId: OperationsNodeId;
  root: THREE.Group;
  body: THREE.Mesh;
  atmosphere: THREE.Mesh;
  halo: THREE.Sprite;
  corona: THREE.Sprite;
  satellites: Array<{
    mesh: THREE.Mesh;
    radius: number;
    phase: number;
    speed: number;
  }>;
  haloBaseOpacity: number;
  coronaBaseOpacity: number;
  hover: number;
}

interface SatelliteVisual {
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  glow: THREE.Sprite;
  orbit: THREE.LineLoop;
  placement: SystemBodyPlacement;
  hover: number;
  glowBase: number;
}

interface SystemVisual {
  nodeIndex: number;
  root: THREE.Group;
  starGroup: THREE.Group;
  starLight: THREE.PointLight;
  star: {
    core: THREE.Mesh;
    corona: THREE.Sprite;
    haloInner: THREE.Sprite;
    haloOuter: THREE.Sprite;
    coronaScale: number;
    innerScale: number;
    outerScale: number;
  };
  planets: PlanetVisual[];
  orbitFades: Array<{ material: THREE.LineBasicMaterial; base: number }>;
  satellites: SatelliteVisual[];
  satelliteOrbitFades: Array<{ material: THREE.LineBasicMaterial; base: number }>;
  satellitePlanetIndex: number | null;
  satellitesRoot: THREE.Group | null;
  ring: THREE.Mesh | null;
  ringMaterial: THREE.ShaderMaterial | null;
  ringOpacity: number;
  frozenPhase: number | null;
  orbitEpochMs: number;
  /** 材质与贴图是否已预编译 / 上传（转场前预热过就不再重复）。 */
  warmed: boolean;
}

function disposeMaterial(material: THREE.Material | THREE.Material[]): void {
  if (Array.isArray(material)) {
    for (const item of material) item.dispose();
    return;
  }
  material.dispose();
}

/** 只释放几何与材质；贴图由 `ownedTextures` 统一管理，避免误删共享光晕。 */
function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((object) => {
    const candidate = object as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    candidate.geometry?.dispose();
    if (candidate.material) disposeMaterial(candidate.material);
  });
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
  // 生产环境不在每次 program 链接后同步读编译日志（条目 72：冷启动
  // 预热时 getProgramInfoLog/getShaderInfoLog 约 35ms）。开发环境保留，
  // 着色器写错时仍能在控制台看到原因。
  if (process.env.NODE_ENV === "production") {
    renderer.debug.checkShaderErrors = false;
  }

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
  let compositionScale = composition.scale;
  /**
   * 河系构图在屏幕上的整体上移（CSS 像素，ADR-130）。
   *
   * 相机会追着 `root.position` 走，所以只改 `centerY` 不会让画面移动；
   * 这里把「中心从 0.5 抬到 0.42」换算成投影窗口的纵向偏移，再在
   * `applyCamera` 里用 `setViewOffset` 应用。星系层 / 地月层归零，
   * 转场期间按缓动淡入淡出，落点仍然是居中的恒星。
   */
  let riverLiftPx = 0;
  let screenLiftPx = 0;

  const pivot = new THREE.Group();
  const root = new THREE.Group();
  const facing = new THREE.Group();
  const tilt = new THREE.Group();
  const spin = new THREE.Group();
  const riverOrnaments = new THREE.Group();
  const nodesGroup = new THREE.Group();
  const blackHole = new THREE.Group();
  const accretionSpin = new THREE.Group();

  riverLiftPx = (composition.offsetY / Math.max(0.0001, composition.visibleHeight)) * height;
  root.position.set(composition.offsetX, composition.offsetY, 0);
  root.rotation.z = composition.rollRad;
  root.scale.setScalar(composition.scale);
  facing.rotation.y = composition.facingRad;
  tilt.rotation.x = composition.tiltRad;

  pivot.add(root);
  root.add(facing);
  facing.add(tilt);
  // ADR-116：节点星球、闭环弧线与词云锚点都挂进 spin，跟银河盘同一个自转，
  // 不再出现「盘在转、上面的内容不动」的割裂感。黑洞留在 tilt 的中心。
  tilt.add(spin, blackHole);
  spin.add(nodesGroup);
  nodesGroup.add(riverOrnaments);
  blackHole.add(accretionSpin);
  scene.add(pivot);

  scene.add(new THREE.AmbientLight(rawColor(palette.coreWarm), 0.5));
  // 相机侧补光：行星被恒星照亮的一面之外，仍能看出表面与体积。
  const fillLight = new THREE.DirectionalLight(rawColor(palette.coreWarm), 1.25);
  fillLight.position.set(0.6, 0.8, 1);
  scene.add(fillLight);
  /**
   * 恒星点光源常驻场景（ADR-130，条目 72）。
   *
   * 旧实现把 PointLight 挂在星系根节点上，进入星系时灯光数量从
   * 0 变 1，Three 会为河系节点与行星 PBR 材质重编一组 program；
   * 冷启动点击时实测一次 ~174ms 的 program 编译长任务。常驻一盏
   * 强度为 0 的点光源，材质从首帧起就按「1 盏点光」编译，预热
   * 只需处理新几何与自有着色器。
   */
  const starLight = new THREE.PointLight(
    rawColor(palette.coreWarm),
    0,
    18,
    1.6,
  );
  scene.add(starLight);

  /* ---------- 与首页同一套粒子层 ---------- */
  const arms = buildSpiralArms(quality.arms, palette);
  const haze = buildDiskHaze(quality.haze, palette);
  const dust = buildDustLanes(quality.dust, palette);
  const stars = buildStarField(quality.stars, palette);

  // 加厚盘面（ADR-116）：旋臂轻抬、薄雾大幅撑开、尘带略抬，
  // 侧看是一团有厚度的飞碟状星云，而不是一张薄纸。
  inflateDiskThickness(arms, 2.2);
  inflateDiskThickness(haze, 5.5, 0.012);
  inflateDiskThickness(dust, 1.6, 0.005);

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

  const galaxyLayers = [hazeLayer, armsLayer, starLayer, dustLayer];
  const galaxyBaseOpacity = new Map(
    galaxyLayers.map((layer) => [layer.material, layer.material.uniforms.uOpacity.value as number]),
  );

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
  riverOrnaments.add(createFlowLines(palette));
  riverOrnaments.add(createOrbitRing(OPERATIONS_ORBIT.nodeRadius, palette, 0.22));
  riverOrnaments.add(createOrbitRing(OPERATIONS_ORBIT.nodeRadius + 0.1, palette, 0.1));

  const nodePositions = OPERATIONS_NODE_IDS.map((_, index) =>
    nodeOrbitPoint(index, OPERATIONS_NODE_IDS.length),
  );

  /* ---------- 六颗节点星球（Spore 式发光星体，ADR-116） ---------- */
  const nodeSurfaceTexture = createNodeSurfaceTexture();
  const nodePlanets: NodePlanetVisual[] = [];
  const nodePlanetRadius = OPERATIONS_ORBIT.nodePlanetRadius;

  nodePositions.forEach((point, index) => {
    const nodeId = OPERATIONS_NODE_IDS[index];
    const colors = OPERATIONS_NODE_COLORS[nodeId];
    const core = rawColor(colors.core);
    const accent = rawColor(colors.accent);
    const root = new THREE.Group();
    root.position.set(point.x, point.y, point.z + 0.02);
    nodesGroup.add(root);

    const body = new THREE.Mesh(
      new THREE.SphereGeometry(nodePlanetRadius, 36, 24),
      new THREE.MeshStandardMaterial({
        map: nodeSurfaceTexture,
        color: core.clone(),
        roughness: 0.52,
        metalness: 0.06,
        emissive: core.clone().multiplyScalar(0.55),
        emissiveMap: nodeSurfaceTexture,
        emissiveIntensity: 1.15,
        // 首页粒子层全部 depthTest:false、后绘制；球体留到透明队列里用
        // renderOrder 压住它们，才不会出现尘埃与星点穿过星球。
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    body.rotation.z = index * 0.42;
    body.renderOrder = 26;
    root.add(body);

    // 大气边缘光：正对相机的中心透明，只留球体轮廓上的一圈亮边。
    const atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(nodePlanetRadius * 1.14, 28, 20),
      new THREE.ShaderMaterial({
        vertexShader: ATMOSPHERE_VERTEX,
        fragmentShader: ATMOSPHERE_FRAGMENT,
        uniforms: {
          uColor: { value: accent.clone() },
          uPower: { value: 2.1 },
          uStrength: { value: 1.25 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    );
    atmosphere.renderOrder = 27;
    root.add(atmosphere);

    // 内层光晕：贴着球体，depthTest 让球体把中心挡住，只剩外圈辉光。
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: accent.clone(),
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
        transparent: true,
        opacity: 0.5,
      }),
    );
    halo.scale.setScalar(nodePlanetRadius * 4.4);
    halo.renderOrder = 25;
    root.add(halo);

    // 外层日冕：更大更淡的一层，远看就是一团发亮的星体。
    const corona = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: core.clone(),
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
        transparent: true,
        opacity: 0.16,
      }),
    );
    corona.scale.setScalar(nodePlanetRadius * 8.6);
    corona.renderOrder = 24;
    root.add(corona);

    // 两颗极小卫星 + 一圈几乎看不见的轨道，暗示这里是「星系门户」。
    const satelliteOrbit = OPERATIONS_ORBIT.nodeSatelliteOrbit;
    const satelliteRing = createOrbitRing(satelliteOrbit, palette, 0.16, colors.accent);
    satelliteRing.rotation.x = NODE_SATELLITE_TILT;
    satelliteRing.renderOrder = 23;
    root.add(satelliteRing);

    const satellites: NodePlanetVisual["satellites"] = [];
    for (let satelliteIndex = 0; satelliteIndex < 2; satelliteIndex += 1) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(
          OPERATIONS_ORBIT.nodeSatelliteRadius * (satelliteIndex === 0 ? 1 : 0.78),
          12,
          10,
        ),
        new THREE.MeshBasicMaterial({ color: accent.clone() }),
      );
      mesh.renderOrder = 28;
      root.add(mesh);
      satellites.push({
        mesh,
        radius: satelliteOrbit * (satelliteIndex === 0 ? 1 : 0.82),
        phase: index * 1.7 + satelliteIndex * Math.PI,
        speed: satelliteIndex === 0 ? 0.55 : 0.4,
      });
    }

    nodePlanets.push({
      nodeId,
      root,
      body,
      atmosphere,
      halo,
      corona,
      satellites,
      haloBaseOpacity: 0.5,
      coronaBaseOpacity: 0.16,
      hover: 0,
    });
  });

  const riverFadeEntries: Array<{ material: THREE.Material; base: number }> = [];
  riverOrnaments.traverse((object) => {
    const material = (object as THREE.Mesh).material as
      | THREE.Material
      | THREE.Material[]
      | undefined;
    const list = Array.isArray(material) ? material : material ? [material] : [];
    for (const item of list) {
      if (!riverFadeEntries.some((entry) => entry.material === item)) {
        riverFadeEntries.push({ material: item, base: item.opacity });
      }
    }
  });

  /* ---------- 星系 / 地月：星体与轨道 ---------- */
  const ownedTextures: THREE.Texture[] = [];
  const starWorld = new THREE.Vector3();
  const bodyWorld = new THREE.Vector3();
  const worldScale = new THREE.Vector3();
  let system: SystemVisual | null = null;

  function disposeSystem(): void {
    if (!system) return;
    nodesGroup.remove(system.root);
    disposeObject3D(system.root);
    system = null;
    for (const texture of ownedTextures) texture.dispose();
    ownedTextures.length = 0;
  }

  function createPlanetVisual(
    index: number,
    count: number,
    orbitRoot: THREE.Group,
  ): PlanetVisual {
    const placement = systemPlanetPlacement(index, count);
    const pivotGroup = new THREE.Group();
    orbitRoot.add(pivotGroup);

    const { texture, surface } = createPlanetTexture(palette, index, index * 13 + 3);
    ownedTextures.push(texture);
    const atmosphereColor = rawColor(surface.accent);
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.72,
      metalness: 0.04,
      emissive: rawColor(surface.dark),
      emissiveIntensity: 0.36,
    });
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(placement.radius, 32, 24),
      material,
    );
    mesh.rotation.z = 0.1 + (index % 3) * 0.12;
    pivotGroup.add(mesh);

    const atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(placement.radius * 1.12, 28, 20),
      new THREE.ShaderMaterial({
        vertexShader: ATMOSPHERE_VERTEX,
        fragmentShader: ATMOSPHERE_FRAGMENT,
        uniforms: {
          uColor: { value: atmosphereColor.clone() },
          uPower: { value: 2.2 },
          uStrength: { value: 1.1 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    );
    pivotGroup.add(atmosphere);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: atmosphereColor.clone(),
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
        transparent: true,
        opacity: 0.3,
      }),
    );
    const glowBase = 0.26;
    glow.scale.setScalar(placement.radius * 3.4);
    glow.renderOrder = 5;
    pivotGroup.add(glow);

    const orbitRing = createOrbitRing(
      placement.orbitRadius,
      palette,
      0.26,
      index % 2 === 0 ? palette.gold : palette.violetGrey,
    );
    orbitRing.rotation.x = placement.inclination;
    orbitRoot.add(orbitRing);

    return {
      pivot: pivotGroup,
      mesh,
      shell: atmosphere,
      glow,
      orbit: orbitRing,
      placement,
      seed: index * 0.37 + 0.2,
      hover: 0,
      glowBase,
    };
  }

  function buildSystem(nodeIndex: number, planetCount: number): void {
    disposeSystem();
    const count = Math.max(1, Math.floor(planetCount));
    const group = new THREE.Group();
    const orbit = nodeOrbitPoint(nodeIndex, OPERATIONS_NODE_IDS.length);
    group.position.set(orbit.x, orbit.y, orbit.z);
    group.rotation.x = SYSTEM_PLANE_TILT;
    nodesGroup.add(group);

    const starRadius = OPERATIONS_SYSTEM.starRadius;
    // 恒星单独成组：进入地月时整组收缩成远处光点，而不是继续占满画面。
    const starGroup = new THREE.Group();
    group.add(starGroup);

    // ADR-116：星系恒星与河系里的节点星球同色同贴图，进出不换一套皮肤。
    // 共享贴图不进 ownedTextures，否则返回河系时会连节点星球一起掉材质。
    const nodeId = OPERATIONS_NODE_IDS[nodeIndex] ?? OPERATIONS_NODE_IDS[0];
    const nodeColors = OPERATIONS_NODE_COLORS[nodeId];
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(starRadius, 40, 28),
      new THREE.ShaderMaterial({
        vertexShader: STAR_VERTEX,
        fragmentShader: STAR_FRAGMENT,
        uniforms: {
          uMap: { value: nodeSurfaceTexture },
          uTint: { value: rawColor(nodeColors.core) },
        },
      }),
    );
    starGroup.add(core);

    // 与河系节点同一套大气边缘光：点进去前后是同一颗星，不换皮肤。
    const starAtmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(starRadius * 1.14, 28, 20),
      new THREE.ShaderMaterial({
        vertexShader: ATMOSPHERE_VERTEX,
        fragmentShader: ATMOSPHERE_FRAGMENT,
        uniforms: {
          uColor: { value: rawColor(nodeColors.accent) },
          uPower: { value: 2.1 },
          uStrength: { value: 1.25 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    );
    starAtmosphere.renderOrder = 27;
    starGroup.add(starAtmosphere);

    const coronaTexture = createCoronaTexture(palette);
    ownedTextures.push(coronaTexture);
    const corona = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: coronaTexture,
        color: rawColor(nodeColors.core),
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.5,
      }),
    );
    const coronaScale = starRadius * 6.8;
    corona.scale.setScalar(coronaScale);
    corona.renderOrder = 8;
    starGroup.add(corona);

    const haloInner = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: rawColor(nodeColors.accent),
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.24,
      }),
    );
    const innerScale = starRadius * 2.8;
    haloInner.scale.setScalar(innerScale);
    haloInner.renderOrder = 9;
    starGroup.add(haloInner);

    const haloOuter = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: rawColor(nodeColors.core),
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.14,
      }),
    );
    const outerScale = starRadius * 8.2;
    haloOuter.scale.setScalar(outerScale);
    haloOuter.renderOrder = 7;
    starGroup.add(haloOuter);

    const light = starLight;
    light.color.copy(rawColor(nodeColors.accent));

    const planets: PlanetVisual[] = [];
    for (let index = 0; index < count; index += 1) {
      planets.push(createPlanetVisual(index, count, group));
    }
    const orbitFades = planets.map((planet) => ({
      material: planet.orbit.material as THREE.LineBasicMaterial,
      base: (planet.orbit.material as THREE.LineBasicMaterial).opacity,
    }));

    system = {
      nodeIndex,
      root: group,
      starGroup,
      starLight: light,
      star: {
        core,
        corona,
        haloInner,
        haloOuter,
        coronaScale,
        innerScale,
        outerScale,
      },
      planets,
      orbitFades,
      satellites: [],
      satelliteOrbitFades: [],
      satellitePlanetIndex: null,
      satellitesRoot: null,
      ring: null,
      ringMaterial: null,
      ringOpacity: 0,
      frozenPhase: null,
      orbitEpochMs: Math.max(0, lastElapsed),
      warmed: false,
    };
  }

  function disposeSatellites(): void {
    if (!system || !system.satellitesRoot) return;
    const parent = system.satellitesRoot.parent;
    parent?.remove(system.satellitesRoot);
    disposeObject3D(system.satellitesRoot);
    system.satellitesRoot = null;
    system.satellites = [];
    system.satelliteOrbitFades = [];
    system.satellitePlanetIndex = null;
    system.ring = null;
    system.ringMaterial = null;
    system.ringOpacity = 0;
  }

  function buildSatellites(planetIndex: number, satelliteCount: number): void {
    if (!system) return;
    if (
      system.satellitePlanetIndex === planetIndex
      && system.satellites.length === satelliteCount
      && system.satellitesRoot
    ) {
      return;
    }
    disposeSatellites();
    const planet = system.planets[planetIndex];
    if (!planet) return;
    const count = Math.max(1, Math.floor(satelliteCount));
    const satellitesRoot = new THREE.Group();
    satellitesRoot.rotation.set(SATELLITE_PLANE_TILT, 0, SATELLITE_PLANE_ROLL);
    planet.pivot.add(satellitesRoot);

    const satellites: SatelliteVisual[] = [];
    for (let index = 0; index < count; index += 1) {
      const placement = satellitePlacement(index, count);
      const pivotGroup = new THREE.Group();
      satellitesRoot.add(pivotGroup);

      const tint = rawColor(index % 2 === 0 ? palette.coreWarm : palette.violetGrey);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(placement.radius, 20, 14),
        new THREE.MeshStandardMaterial({
          color: tint.clone(),
          roughness: 0.6,
          metalness: 0.2,
          emissive: tint.clone().multiplyScalar(0.42),
          emissiveIntensity: 0.9,
        }),
      );
      pivotGroup.add(mesh);

      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture,
          color: tint.clone(),
          blending: THREE.AdditiveBlending,
          depthTest: true,
          depthWrite: false,
          transparent: true,
          opacity: 0.9,
        }),
      );
      const glowBase = 0.82;
      glow.scale.setScalar(placement.radius * 6.4);
      glow.renderOrder = 10;
      pivotGroup.add(glow);

      const orbitRing = createOrbitRing(
        placement.orbitRadius,
        palette,
        0.32,
        palette.coreWhite,
      );
      orbitRing.rotation.x = placement.inclination;
      satellitesRoot.add(orbitRing);

      satellites.push({
        pivot: pivotGroup,
        mesh,
        glow,
        orbit: orbitRing,
        placement,
        hover: 0,
        glowBase,
      });
    }

    // 行星环：贴在地月轨道面上，进入地月才淡入。
    const ringMaterial = new THREE.ShaderMaterial({
      vertexShader: RING_VERTEX,
      fragmentShader: RING_FRAGMENT,
      uniforms: {
        uColor: { value: rawColor(palette.gold) },
        uOpacity: { value: 0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(
        planet.placement.radius * 1.6,
        planet.placement.radius * 2.35,
        128,
      ),
      ringMaterial,
    );
    ring.renderOrder = 6;
    satellitesRoot.add(ring);

    system.satellites = satellites;
    system.satelliteOrbitFades = satellites.map((satellite) => ({
      material: satellite.orbit.material as THREE.LineBasicMaterial,
      base: (satellite.orbit.material as THREE.LineBasicMaterial).opacity,
    }));
    system.satellitePlanetIndex = planetIndex;
    system.satellitesRoot = satellitesRoot;
    system.ring = ring;
    system.ringMaterial = ringMaterial;
    system.ringOpacity = 0;
  }

  /* ---------- 指针视差与相机过渡 ---------- */
  const pointer = { targetX: 0, targetY: 0, currentX: 0, currentY: 0 };
  const maxParallax = (GALAXY_CONFIG.parallax.maxDeg * Math.PI) / 180;
  const cameraState = {
    position: new THREE.Vector3(0, 0, GALAXY_CONFIG.camera.distance),
    targetPosition: new THREE.Vector3(0, 0, GALAXY_CONFIG.camera.distance),
    look: new THREE.Vector3(0, 0, 0),
    targetLook: new THREE.Vector3(0, 0, 0),
  };
  /**
   * 河系 / 星系共用的相机交互状态（ADR-122 / 条目 67）：缩放、拖拽方位与
   * 俯仰。两层各一份，切层互不覆盖；地月层的机位仍由行星位置决定。
   */
  interface OrbitRig {
    zoom: number;
    yaw: number;
    pitch: number;
  }
  const riverRig: OrbitRig = { zoom: 1, yaw: 0, pitch: 0 };
  const systemRig: OrbitRig = { zoom: 1, yaw: 0, pitch: 0 };
  function rigFor(level: OperationsCameraLevel): OrbitRig {
    return level === "system" ? systemRig : riverRig;
  }

  /**
   * 河系 ⇄ 星系转场（ADR-129，条目 71）。
   *
   * 只动相机，且终点每一帧都按场景当前姿态重算（河系自转、恒星公转、
   * 视差都会让目标点移动），所以相机落点与「无动画进入」的机位逐项一致。
   * 相机走到终点的那一帧回调 `onComplete`；此后继续按实时终点保持机位，
   * 直到 React 真正把层切过来，中间不会先掉回旧层的相机目标。
   */
  interface LevelFlight {
    target: OperationsCameraLevel;
    nodeIndex: number | null;
    startedAt: number;
    durationMs: number;
    fromPosition: THREE.Vector3;
    fromLook: THREE.Vector3;
    done: boolean;
    onComplete?: () => void;
  }
  let levelFlight: LevelFlight | null = null;
  const flightToPosition = new THREE.Vector3();
  const flightToLook = new THREE.Vector3();
  const flightCenter = new THREE.Vector3();

  function easeInOutCubic(value: number): number {
    return value < 0.5
      ? 4 * value * value * value
      : 1 - Math.pow(-2 * value + 2, 3) / 2;
  }

  /** 指定层的默认机位；星系层在场景还没建时也能按节点轨道点算出来。 */
  function resolveLevelPose(
    target: OperationsCameraLevel,
    nodeIndex: number | null,
  ): { position: { x: number; y: number; z: number }; look: { x: number; y: number; z: number } } {
    if (target === "system" && nodeIndex !== null) {
      // 系统建好后直接读恒星的世界坐标：河系盘自转 / 视差都会带着它动，
      // 静态的 nodeOrbitPoint 只作为还没建场景时的兜底。
      if (system && system.nodeIndex === nodeIndex) {
        system.root.getWorldPosition(flightCenter);
      } else {
        const orbit = nodeOrbitPoint(nodeIndex, OPERATIONS_NODE_IDS.length);
        flightCenter.set(orbit.x, orbit.y, orbit.z);
        nodesGroup.localToWorld(flightCenter);
      }
      return resolveOrbitCameraPose({
        center: { x: flightCenter.x, y: flightCenter.y, z: flightCenter.z },
        baseDistance: resolveSystemCameraDistance(
          viewWidth / Math.max(1, viewHeight),
          compositionScale,
          quality.mobile ? 0.78 : undefined,
          quality.mobile ? OPERATIONS_SYSTEM.mobileLandingMaxCloseness : undefined,
        ),
        zoom: systemRig.zoom,
        yaw: systemRig.yaw,
        pitch: systemRig.pitch,
      });
    }

    return resolveOrbitCameraPose({
      center: { x: root.position.x, y: root.position.y, z: root.position.z },
      baseDistance: GALAXY_CONFIG.camera.distance,
      zoom: riverRig.zoom,
      yaw: riverRig.yaw,
      pitch: riverRig.pitch,
    });
  }

  function writeCameraPose(pose: ReturnType<typeof resolveLevelPose>): void {
    cameraState.position.set(pose.position.x, pose.position.y, pose.position.z);
    cameraState.look.set(pose.look.x, pose.look.y, pose.look.z);
    applyCamera();
  }

  function startLevelFlight(
    target: OperationsCameraLevel,
    nodeIndex: number | null,
    durationMs: number,
    onComplete?: () => void,
  ): void {
    // 减少动态效果 / 静态帧：不跑转场，相机直接落到该层机位并立即回调。
    if (!quality.animate) {
      levelFlight = null;
      const pose = resolveLevelPose(target, nodeIndex);
      cameraState.targetPosition.set(pose.position.x, pose.position.y, pose.position.z);
      cameraState.targetLook.set(pose.look.x, pose.look.y, pose.look.z);
      writeCameraPose(pose);
      onComplete?.();
      return;
    }
    levelFlight = {
      target,
      nodeIndex,
      startedAt: performance.now(),
      durationMs: Math.max(120, durationMs),
      fromPosition: cameraState.position.clone(),
      fromLook: cameraState.look.clone(),
      done: false,
      onComplete,
    };
  }
  /** 自转 / 吸积盘角度按帧累加：暂停后停在此刻，继续时不跳一帧。 */
  let spinAngle = 0;
  let diskAngle = 0;
  /** 河系盘 / 吸积盘是否暂停。 */
  let spinPaused = false;
  /** 星系层公转与恒星自转是否暂停；`systemPausedAt` 是暂停时的毫秒数。 */
  let systemMotionPaused = false;
  let systemPausedAt = 0;
  /** 第一帧静态画面是否已经用海报角度播种过累加角。 */
  let spinSeeded = false;
  let view: OperationsSceneView = {
    level: "river",
    nodeIndex: null,
    planetIndex: null,
    planetCount: 0,
    satelliteCount: 0,
  };
  let hoverIndex: number | null = null;
  let wordCount = 0;
  let wordCoreCount = 0;
  let wordDensity: OperationsWordDensity = quality.mobile ? "mobile" : "desktop";
  let wordPlacements: OperationsWordPlacement[] = [];
  let lastElapsed = 0;
  let galaxyFade = 1;
  let riverFade = 1;
  /** 0 = 星系层，1 = 地月层。恒星与兄弟行星按这个系数收缩 / 淡出。 */
  let moonFocus = 0;

  const projected = new THREE.Vector3();
  const world = new THREE.Vector3();
  const tempVector = new THREE.Vector3();

  function projectWorld(point: THREE.Vector3): {
    x: number;
    y: number;
    depth: number;
    visible: boolean;
  } {
    projected.copy(point).project(camera);

    return {
      x: (projected.x * 0.5 + 0.5) * viewWidth,
      y: (-projected.y * 0.5 + 0.5) * viewHeight,
      depth: camera.position.distanceTo(point),
      visible: projected.z < 1 && projected.z > -1,
    };
  }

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

  function screenRadius(worldRadius: number, depth: number): number {
    const tanHalf = Math.tan((GALAXY_CONFIG.camera.fovDeg * Math.PI) / 360);
    const halfHeight = Math.max(0.0001, depth * tanHalf);

    return (Math.max(0, worldRadius) / halfHeight) * (viewHeight / 2);
  }

  function labelScale(depth: number): number {
    return Math.min(1.08, Math.max(0.78, 4.4 / Math.max(0.0001, depth)));
  }

  function bodyFrame(
    point: THREE.Vector3,
    worldRadius: number,
    centerX: number,
    centerY: number,
    hideBehind: { depth: number; radius: number } | null,
    visible: boolean,
  ): OperationsBodyFrame {
    const projectedPoint = projectWorld(point);
    const dx = projectedPoint.x - centerX;
    const dy = projectedPoint.y - centerY;
    const length = Math.hypot(dx, dy);
    const dirX = length > 1 ? dx / length : 0;
    const dirY = length > 1 ? dy / length : 1;
    const occluded = Boolean(
      hideBehind
      && projectedPoint.depth > hideBehind.depth
      && Math.hypot(dx, dy) < hideBehind.radius * 0.9,
    );

    return {
      x: projectedPoint.x,
      y: projectedPoint.y,
      radius: screenRadius(worldRadius, projectedPoint.depth),
      dirX,
      dirY,
      scale: labelScale(projectedPoint.depth),
      opacity: occluded ? 0.22 : 1,
      visible: visible && projectedPoint.visible,
    };
  }

  function publishFrame(): void {
    if (!onFrame) return;
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);

    // 河系缩放时标签跟着轻微放大 / 收缩：只靠投影会让字号相对盘面失衡，
    // 缩小时六个标签挤成一团。夹在 0.8–1.45，避免极端缩放把字撑爆。
    const cameraDistance = camera.position.distanceTo(cameraState.look);
    const riverViewScale = view.level === "river"
      ? Math.min(1.45, Math.max(0.8, GALAXY_CONFIG.camera.distance / Math.max(0.001, cameraDistance)))
      : 1;

    const nodes: OperationsNodeFrame[] = nodePositions.map((point) => {
      const result = projectPoint(point, nodesGroup);
      const scale = Math.min(
        1.45,
        Math.max(0.62, Math.min(
          1.12,
          Math.max(0.72, GALAXY_CONFIG.camera.distance / Math.max(1, result.depth)),
        ) * riverViewScale),
      );
      const radius = screenRadius(
        OPERATIONS_ORBIT.nodePlanetRadius * compositionScale,
        result.depth,
      );

      return {
        x: result.x,
        y: result.y,
        scale,
        radius,
        labelAlign: resolveOperationsLabelAlign(result.x, viewWidth, 96),
        // 下半部的标签翻到星球上方，避免与底部的「领域关键词」入口 / 画布底边相压。
        labelAbove: result.y + radius + 112 > viewHeight,
        visible: result.visible,
      };
    });

    // 词云锚点跟盘面一起转（spin）；只避开黑洞本体 / 光子环，
    // 允许紧紧围着吸积盘外缘，形成「中心星体 + 周围元素」的一团。
    const blackHoleCenter = projectPoint({ x: 0, y: 0, z: 0 }, blackHole);
    const keepOutX = screenRadius(
      BLACK_HOLE.photonOuter * 1.6 * compositionScale,
      blackHoleCenter.depth,
    );
    const keepOutY = keepOutX * 0.62;
    const words: OperationsWordFrame[] = [];

    for (let index = 0; index < wordPlacements.length; index += 1) {
      const placement = wordPlacements[index]!;
      const result = projectPoint(placement, spin);
      const near = Math.min(
        1.16,
        Math.max(0.78, 1 + (blackHoleCenter.depth - result.depth) * 0.12),
      );
      const isCore = placement.core;
      // 远侧（盘面背后）的词压暗，但核心词仍保持可读。
      const depthFloor = isCore
        ? OPERATIONS_WORD_LAYOUT.coreDepthFloor
        : OPERATIONS_WORD_LAYOUT.secondaryDepthFloor;
      const depthFade = Math.min(
        1,
        Math.max(depthFloor, 1 - Math.max(0, result.depth - blackHoleCenter.depth) * 0.2),
      );

      const ex = (result.x - blackHoleCenter.x) / Math.max(1, keepOutX);
      const ey = (result.y - blackHoleCenter.y) / Math.max(1, keepOutY);
      const ellipsis = Math.hypot(ex, ey);
      const keepOut = ellipsis >= 1.12
        ? 1
        : ellipsis <= 0.86
          ? 0.05
          : 0.05 + ((ellipsis - 0.86) / 0.26) * 0.95;

      let nodeFade = 1;
      for (const node of nodes) {
        if (!node.visible) continue;
        const distance = Math.hypot(result.x - node.x, result.y - node.y);
        if (distance < node.radius * 1.25 + 10) nodeFade = Math.min(nodeFade, 0.08);
      }

      const tierFade = isCore
        ? 1
        : wordDensity === "mobile"
          ? OPERATIONS_WORD_LAYOUT.mobileSecondaryOpacity
          : OPERATIONS_WORD_LAYOUT.secondaryOpacity;
      const opacity = Math.min(1, Math.max(0, depthFade * keepOut * nodeFade * tierFade));

      words.push({
        x: result.x,
        y: result.y,
        scale: near * Math.min(1.4, Math.max(0.82, riverViewScale)),
        opacity: result.visible ? opacity : 0,
        visible: result.visible,
      });
    }

    const targets: OperationsBodyFrame[] = [];
    if (system && view.level !== "river") {
      if (view.level === "system") {
        system.root.getWorldPosition(starWorld);
        const starFrame = projectWorld(starWorld);
        const starRadius = screenRadius(
          OPERATIONS_SYSTEM.starRadius * compositionScale,
          starFrame.depth,
        );

        for (const planet of system.planets) {
          planet.mesh.getWorldPosition(bodyWorld);
          planet.mesh.getWorldScale(worldScale);
          targets.push(bodyFrame(
            bodyWorld,
            planet.placement.radius * Math.abs(worldScale.x),
            starFrame.x,
            starFrame.y,
            { depth: starFrame.depth, radius: starRadius },
            true,
          ));
        }
      } else if (view.planetIndex !== null) {
        const planet = system.planets[view.planetIndex];
        if (planet) {
          planet.mesh.getWorldPosition(bodyWorld);
          planet.mesh.getWorldScale(worldScale);
          const planetFrame = projectWorld(bodyWorld);
          const planetRadius = screenRadius(
            planet.placement.radius * Math.abs(worldScale.x),
            planetFrame.depth,
          );

          for (const satellite of system.satellites) {
            satellite.mesh.getWorldPosition(tempVector);
            satellite.mesh.getWorldScale(worldScale);
            targets.push(bodyFrame(
              tempVector,
              satellite.placement.radius * Math.abs(worldScale.x),
              planetFrame.x,
              planetFrame.y,
              { depth: planetFrame.depth, radius: planetRadius },
              system.satellitesRoot?.visible !== false,
            ));
          }
        }
      }
    }

    const systemStarFrame = (() => {
      if (!system || !system.root.visible) return null;
      system.root.getWorldPosition(starWorld);
      const frame = projectWorld(starWorld);
      return {
        x: frame.x,
        y: frame.y,
        radius: screenRadius(OPERATIONS_SYSTEM.starRadius * compositionScale, frame.depth),
        worldX: starWorld.x,
        worldY: starWorld.y,
        worldZ: starWorld.z,
      };
    })();

    onFrame({
      width: viewWidth,
      height: viewHeight,
      nodes,
      words,
      targets,
      blackHole: {
        x: blackHoleCenter.x,
        y: blackHoleCenter.y,
        radius: keepOutY,
      },
      camera: {
        x: cameraState.position.x,
        y: cameraState.position.y,
        z: cameraState.position.z,
        lookX: cameraState.look.x,
        lookY: cameraState.look.y,
        lookZ: cameraState.look.z,
        distance: cameraState.position.distanceTo(cameraState.look),
      },
      systemStar: systemStarFrame,
      debug: {
        // 返回河系后星系层只是隐藏；自检看「可见」而不是「存在」。
        systemActive: system !== null && system.root.visible,
        nodePlanets: nodePlanets.length,
        systemWarmed: system?.warmed ?? false,
      },
    });
  }

  function applyCamera(): void {
    // 河系构图整体上移：等价的投影窗口往下裁一点，画面内容就往上走。
    // 星系 / 地月层必须归零，恒星落点保持画布正中（ADR-130）。
    if (screenLiftPx > 0.1) {
      camera.setViewOffset(viewWidth, viewHeight, 0, screenLiftPx, viewWidth, viewHeight);
    } else if (camera.view?.enabled) {
      camera.clearViewOffset();
    }
    camera.position.copy(cameraState.position);
    camera.lookAt(cameraState.look);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
  }

  function updatePlanetPositions(phaseSeconds: number, satelliteSeconds: number): void {
    if (!system) return;
    for (const planet of system.planets) {
      const point = systemOrbitPoint(planet.placement, phaseSeconds);
      planet.pivot.position.set(point.x, point.y, point.z);
      planet.mesh.rotation.y = phaseSeconds * 0.32 + planet.seed;
    }
    if (system.satellitesRoot) {
      for (const satellite of system.satellites) {
        const point = satelliteOrbitPoint(satellite.placement, satelliteSeconds);
        satellite.pivot.position.set(point.x, point.y, point.z);
        satellite.mesh.rotation.y = satelliteSeconds * 0.8;
      }
    }
  }

  function orbitPhase(): number {
    if (!system) return 0;
    if (system.frozenPhase !== null) return system.frozenPhase;

    const now = systemMotionPaused ? systemPausedAt : lastElapsed;
    return Math.max(0, (now - system.orbitEpochMs) / 1000);
  }

  /** 相机目标：河系看原点，星系看恒星，地月看当前行星。 */
  function updateCameraTarget(instant: boolean): void {
    if (view.level === "system" && system) {
      system.root.getWorldPosition(starWorld);
      // 星系层复用河系的相机交互：绕恒星拖拽 / 缩放，默认姿态与旧机位重合。
      const pose = resolveOrbitCameraPose({
        center: { x: starWorld.x, y: starWorld.y, z: starWorld.z },
        baseDistance: resolveSystemCameraDistance(
          viewWidth / Math.max(1, viewHeight),
          compositionScale,
          quality.mobile ? 0.78 : undefined,
          quality.mobile ? OPERATIONS_SYSTEM.mobileLandingMaxCloseness : undefined,
        ),
        zoom: systemRig.zoom,
        yaw: systemRig.yaw,
        pitch: systemRig.pitch,
      });
      cameraState.targetLook.set(pose.look.x, pose.look.y, pose.look.z);
      cameraState.targetPosition.set(
        pose.position.x,
        pose.position.y,
        pose.position.z,
      );
    } else if (view.level === "moon" && system && view.planetIndex !== null) {
      const planet = system.planets[view.planetIndex];
      if (planet) {
        planet.mesh.getWorldPosition(bodyWorld);
        cameraState.targetLook.copy(bodyWorld);
        cameraState.targetPosition.set(
          bodyWorld.x,
          bodyWorld.y,
          bodyWorld.z + resolveMoonCameraDistance(
            viewWidth / Math.max(1, viewHeight),
            compositionScale,
            quality.mobile ? 0.84 : undefined,
          ),
        );
      }
    } else {
      // 河系：观察盘面中心；缩放 / 拖拽只改相机，不挪动场景构图。
      const pose = resolveOrbitCameraPose({
        center: { x: root.position.x, y: root.position.y, z: root.position.z },
        baseDistance: GALAXY_CONFIG.camera.distance,
        zoom: riverRig.zoom,
        yaw: riverRig.yaw,
        pitch: riverRig.pitch,
      });
      cameraState.targetLook.set(pose.look.x, pose.look.y, pose.look.z);
      cameraState.targetPosition.set(
        pose.position.x,
        pose.position.y,
        pose.position.z,
      );
    }

    if (instant) {
      cameraState.position.copy(cameraState.targetPosition);
      cameraState.look.copy(cameraState.targetLook);
      applyCamera();
    }
  }

  applyCamera();

  function applyLevelFades(animate: boolean, deltaMs: number): void {
    // 地月层只留中心行星：银河再压一档，父级恒星 / 兄弟行星在
    // `applyMoonFocus` 里收缩，避免上一层还在同一画面抢戏。
    // 转场期间按目标层淡：飞入时河系在飞行里退场，飞出时河系提前回来，
    // 到终点切 UI 时画布已经在目标层的淡入淡出值上，不会闪一下。
    const fadedLevel = levelFlight ? levelFlight.target : view.level;
    const galaxyTarget = fadedLevel === "river" ? 1 : fadedLevel === "system" ? 0.26 : 0.05;
    const riverTarget = fadedLevel === "river" ? 1 : fadedLevel === "system" ? 0.03 : 0;
    if (animate) {
      galaxyFade = dampValue(galaxyFade, galaxyTarget, deltaMs, 240);
      riverFade = dampValue(riverFade, riverTarget, deltaMs, 240);
    } else {
      galaxyFade = galaxyTarget;
      riverFade = riverTarget;
    }

    for (const layer of galaxyLayers) {
      const base = galaxyBaseOpacity.get(layer.material) ?? 1;
      layer.material.uniforms.uOpacity.value = base * galaxyFade;
    }
    for (const entry of riverFadeEntries) {
      entry.material.opacity = entry.base * riverFade;
    }
    // 中心黑洞属于河系层：进入星系 / 地月后缩掉，避免宽屏边缘还挂着一轮亮盘。
    blackHole.scale.setScalar(Math.max(0.001, riverFade));
  }

  /** 地月层把上一层的恒星缩成光点、兄弟行星缩掉，并压暗它们绕恒星的轨道。 */
  function applyMoonFocus(animate: boolean, deltaMs: number): void {
    const target = view.level === "moon" ? 1 : 0;
    moonFocus = animate
      ? dampValue(moonFocus, target, deltaMs, 260)
      : target;
    if (!system) return;

    const starScale = 1 - moonFocus * 0.985;
    system.starGroup.scale.setScalar(Math.max(0.012, starScale));
    // 点光源常驻场景，强度在 render 里按「系统是否可见 / 地月聚焦」统一写。

    for (const entry of system.orbitFades) {
      entry.material.opacity = entry.base * (1 - moonFocus * 0.97);
    }
    for (const entry of system.satelliteOrbitFades) {
      entry.material.opacity = entry.base * (0.85 + moonFocus * 0.55);
    }
  }

  /** 星系层是否应该出现在画面里：已在该层，或正飞向它。 */
  function systemShouldBeVisible(): boolean {
    if (!system) return false;
    if (view.level === "system" || view.level === "moon") return true;
    return Boolean(
      levelFlight
      && levelFlight.target === "system"
      && levelFlight.nodeIndex === system.nodeIndex,
    );
  }

  /** 与系统恒星同心的那颗河系节点；它留在画面上就会变成恒星中心的白点。 */
  function hiddenNodeIndex(): number | null {
    if (!system) return null;
    if (view.level === "system" || view.level === "moon") return system.nodeIndex;
    if (levelFlight && levelFlight.target === "system") return levelFlight.nodeIndex;
    return null;
  }

  /**
   * 预热目标星系（ADR-129，条目 71）。
   *
   * 建场景、铺行星、编译着色器并上传贴图都放在动画开始前；`renderer.compile`
   * 只遍历可见对象，所以预编译这一下先亮出来，完了马上藏回去。飞行期间
   * 只改相机，不会在终点附近临时建几何体造成掉帧。
   */
  function warmSystem(nodeIndex: number, planetCount: number): void {
    if (!Number.isFinite(nodeIndex) || nodeIndex < 0) return;
    const index = Math.floor(nodeIndex);
    const count = Math.max(1, Math.floor(planetCount));
    if (!system || system.nodeIndex !== index || system.planets.length !== count) {
      buildSystem(index, count);
    }
    if (!system) return;
    scene.updateMatrixWorld(true);
    updatePlanetPositions(orbitPhase(), lastElapsed / 1000);
    if (system.warmed) return;
    system.root.visible = true;
    scene.updateMatrixWorld(true);
    // 必须编译整个场景：恒星的 PointLight 一旦可见，会改变场景灯光数量，
    // 河系节点与行星的 PBR 材质都要换一套 program。只编译 system.root 的话，
    // 系统第一次出现的那一帧仍会重编所有材质（实测 100ms+ 的停顿）。
    renderer.compile(scene, camera);
    for (const texture of ownedTextures) renderer.initTexture(texture);
    system.warmed = true;
    system.root.visible = systemShouldBeVisible();
  }

  function applyHover(animate: boolean, deltaMs: number): void {
    if (!system) return;
    const planetsActive = view.level === "system";
    const satellitesActive = view.level === "moon";
    const halfLife = 120;

    for (let index = 0; index < system.planets.length; index += 1) {
      const planet = system.planets[index];
      const target = planetsActive && hoverIndex === index ? 1 : 0;
      planet.hover = animate
        ? dampValue(planet.hover, target, deltaMs, halfLife)
        : target;
      const selected = view.level === "moon" && view.planetIndex === index;
      const focusScale = selected ? 1.32 : 1;
      const scaleNow = focusScale * (1 + planet.hover * OPERATIONS_SYSTEM.hoverScale);
      planet.mesh.scale.setScalar(scaleNow);
      // 大气壳与行星本体同步放大，否则放大的行星会把边缘光吞掉。
      planet.shell.scale.setScalar(scaleNow);
      // 地月层只留点中的行星，兄弟行星随 moonFocus 收缩成看不见的小点。
      const siblingScale = view.level === "moon" && !selected
        ? Math.max(0.01, 1 - moonFocus * 0.97)
        : 1;
      planet.pivot.scale.setScalar(siblingScale);
      planet.glow.material.opacity = planet.glowBase
        + planet.hover * 0.4
        + (selected ? moonFocus * 0.16 : 0);
      const material = planet.mesh.material as THREE.MeshStandardMaterial;
      material.emissiveIntensity = 0.36 + planet.hover * 0.6;
      const atmosphere = planet.shell.material as THREE.ShaderMaterial;
      atmosphere.uniforms.uStrength.value = 1.1 + (selected ? moonFocus * 0.7 : 0);
    }

    for (let index = 0; index < system.satellites.length; index += 1) {
      const satellite = system.satellites[index];
      const target = satellitesActive && hoverIndex === index ? 1 : 0;
      satellite.hover = animate
        ? dampValue(satellite.hover, target, deltaMs, halfLife)
        : target;
      satellite.mesh.scale.setScalar(1 + satellite.hover * 0.16);
      satellite.glow.material.opacity = satellite.glowBase + satellite.hover * 0.3;
    }
  }

  /**
   * 六颗节点星球的自转、卫星与轻微脉动（ADR-116）。
   *
   * 星体本身缓慢自转；光晕呼吸只改透明度与尺寸，不重新生成贴图。
   * 进入星系 / 地月后整组随 `riverFade` 收缩，避免在深层画面里留下六颗小球。
   */
  function applyNodePlanets(animate: boolean, deltaMs: number, time: number): void {
    const active = view.level === "river";
    const levelScale = Math.max(0.001, riverFade);
    const hiddenIndex = hiddenNodeIndex();

    for (let index = 0; index < nodePlanets.length; index += 1) {
      const node = nodePlanets[index];
      // 与系统恒星同心的那颗节点星球必须完全隐藏：即使缩到 0.03，
      // 它的光晕仍会在恒星正中心叠出一个白点（条目 71 实拍确认）。
      if (index === hiddenIndex) {
        node.root.visible = false;
        continue;
      }
      const target = active && hoverIndex === index ? 1 : 0;
      node.hover = animate
        ? dampValue(node.hover, target, deltaMs, 120)
        : target;

      const pulse = 1 + Math.sin(time * 0.9 + index * 1.7) * 0.035;
      node.root.scale.setScalar(levelScale * (1 + node.hover * 0.1));
      node.root.visible = riverFade > 0.01;

      node.body.rotation.y = time * (0.16 + index * 0.012) + index;
      node.halo.scale.setScalar(nodePlanetRadius * 4.4 * pulse);
      node.corona.scale.setScalar(nodePlanetRadius * 8.6 * (2 - pulse));
      node.halo.material.opacity =
        (node.haloBaseOpacity + node.hover * 0.35) * pulse;
      node.corona.material.opacity =
        (node.coronaBaseOpacity + node.hover * 0.12) * (2 - pulse);
      (node.atmosphere.material as THREE.ShaderMaterial).uniforms.uStrength.value =
        1.25 + node.hover * 0.65;
      (node.body.material as THREE.MeshStandardMaterial).emissiveIntensity =
        1.15 + node.hover * 0.8;

      for (const satellite of node.satellites) {
        const angle = time * satellite.speed + satellite.phase;
        satellite.mesh.position.set(
          Math.cos(angle) * satellite.radius,
          Math.sin(angle) * satellite.radius * Math.cos(NODE_SATELLITE_TILT),
          Math.sin(angle) * satellite.radius * Math.sin(NODE_SATELLITE_TILT),
        );
      }
    }
  }

  function render(elapsedMs: number, deltaMs: number, still = false): void {
    lastElapsed = elapsedMs;
    // `still` 只表示「这一帧不推进动画」：reduced-motion 首帧、切层与
    // 交互后的静止帧都走这里；用户主动打开自转时仍按正常帧推进。
    const animate = !still;
    const seconds = elapsedMs / 1000;
    const time = still ? 0 : seconds;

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
      const parallaxDepth =
        view.level === "river" ? 1 : view.level === "system" ? 0.42 : 0.2;

      pivot.rotation.x =
        (pointer.currentX
          + (breath * (GALAXY_CONFIG.breathing.amplitudeDeg * Math.PI)) / 180)
        * parallaxDepth;
      pivot.rotation.y = pointer.currentY * parallaxDepth;

      // 暂停只冻结银河盘与吸积盘；视差 / 呼吸 / 闪烁仍保留，画面不至于死掉。
      if (!spinPaused) {
        spinAngle +=
          (deltaMs / (GALAXY_CONFIG.rotation.periodSeconds * 1000)) * TAU;
        diskAngle += (deltaMs / (BLACK_HOLE.diskSpinSeconds * 1000)) * TAU;
      }
    }

    applyLevelFades(animate, deltaMs);

    // 静态首帧沿用 ADR-116 的海报角度；之后的自转 / 暂停都基于累加角，
    // 这样 reduced-motion 下用户主动开转、再暂停时不会跳回海报角度。
    if (still && !spinSeeded) {
      spinAngle = GALAXY_CONFIG.rotation.posterAngleRad;
      spinSeeded = true;
    }
    spin.rotation.z = spinAngle * composition.spinSign;
    accretionSpin.rotation.z = diskAngle * composition.spinSign;

    applyNodePlanets(animate, deltaMs, time);

    for (const layer of galaxyLayers) {
      layer.material.uniforms.uTime.value = time;
    }

    if (system) {
      const phase = orbitPhase();
      // 星系层暂停时冻结行星公转与恒星自转；呼吸 / 悬停仍保留，
      // 与河系暂停只冻结盘面自转的策略一致。
      const systemTime = systemMotionPaused ? systemPausedAt / 1000 : time;
      applyMoonFocus(animate, deltaMs);
      updatePlanetPositions(phase, systemTime);
      applyHover(animate, deltaMs);

      const pulse = 1 + Math.sin(time * 1.35) * 0.03;
      const star = system.star;
      star.corona.scale.setScalar(star.coronaScale * pulse);
      star.haloInner.scale.setScalar(star.innerScale * pulse);
      star.haloOuter.scale.setScalar(star.outerScale * (1 + Math.sin(time * 0.9) * 0.02));
      star.core.rotation.y = systemTime * 0.06;

      if (system.ringMaterial) {
        const target = view.level === "moon" ? 0.34 : 0;
        system.ringOpacity = animate
          ? dampValue(system.ringOpacity, target, deltaMs, 220)
          : target;
        system.ringMaterial.uniforms.uOpacity.value = system.ringOpacity;
      }
    }

    // 星系层在转场开始前就已建好：这里只决定它此刻可不可见。
    if (system) system.root.visible = systemShouldBeVisible();
    // 常驻点光跟到恒星世界坐标；星系隐藏时强度归零，河系灯光数量不变。
    if (system && system.root.visible) {
      system.root.getWorldPosition(starWorld);
      starLight.position.copy(starWorld);
      starLight.intensity = 7 * (1 - moonFocus * 0.2);
    } else {
      starLight.intensity = 0;
    }

    // 河系也要每帧跟目标：缩放 / 拖拽只改目标机位，由这里的阻尼平滑过渡。
    updateCameraTarget(false);
    if (levelFlight) {
      // 转场期间按缓动插值相机；终点每帧按场景当前姿态重算，
      // 所以相机落到的那一帧就是目标层无动画进入的机位。
      const progress = Math.min(
        1,
        Math.max(0, (performance.now() - levelFlight.startedAt) / levelFlight.durationMs),
      );
      const eased = easeInOutCubic(progress);
      // 河系上移随转场淡出 / 淡入：进入星系时归零（恒星落点居中），
      // 返回河系时在飞行过程中逐渐抬回 0.42 的构图。
      screenLiftPx = levelFlight.target === "system"
        ? riverLiftPx * (1 - eased)
        : riverLiftPx * eased;
      const pose = resolveLevelPose(levelFlight.target, levelFlight.nodeIndex);
      flightToPosition.set(pose.position.x, pose.position.y, pose.position.z);
      flightToLook.set(pose.look.x, pose.look.y, pose.look.z);
      cameraState.position.lerpVectors(
        levelFlight.fromPosition,
        flightToPosition,
        eased,
      );
      cameraState.look.lerpVectors(levelFlight.fromLook, flightToLook, eased);
      applyCamera();
      if (progress >= 1) {
        if (!levelFlight.done) {
          levelFlight.done = true;
          levelFlight.onComplete?.();
        }
        // 终点保持到 React 真正切层（setView）为止；中间几帧不会先掉回旧目标。
        if (view.level === levelFlight.target) levelFlight = null;
      }
    } else if (animate) {
      // 没有转场时，河系保持上移构图；星系 / 地月归零。
      screenLiftPx = view.level === "river" ? riverLiftPx : 0;
      const halfLife = 240;
      cameraState.position.x = dampValue(
        cameraState.position.x,
        cameraState.targetPosition.x,
        deltaMs,
        halfLife,
      );
      cameraState.position.y = dampValue(
        cameraState.position.y,
        cameraState.targetPosition.y,
        deltaMs,
        halfLife,
      );
      cameraState.position.z = dampValue(
        cameraState.position.z,
        cameraState.targetPosition.z,
        deltaMs,
        halfLife,
      );
      cameraState.look.x = dampValue(cameraState.look.x, cameraState.targetLook.x, deltaMs, halfLife);
      cameraState.look.y = dampValue(cameraState.look.y, cameraState.targetLook.y, deltaMs, halfLife);
      cameraState.look.z = dampValue(cameraState.look.z, cameraState.targetLook.z, deltaMs, halfLife);
      applyCamera();
    } else {
      // 静止帧（reduced-motion 交互 / 切层）直接落到目标：否则点了缩放画面不动。
      screenLiftPx = view.level === "river" ? riverLiftPx : 0;
      cameraState.position.copy(cameraState.targetPosition);
      cameraState.look.copy(cameraState.targetLook);
      applyCamera();
    }

    publishFrame();
    renderer.render(scene, camera);
  }

  function applyComposition(nextWidth: number, nextHeight: number): void {
    const aspect = nextWidth / Math.max(1, nextHeight);
    const next = resolveOperationsComposition({ aspect, mobile: quality.mobile });

    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    compositionScale = next.scale;
    riverLiftPx = (next.offsetY / Math.max(0.0001, next.visibleHeight)) * nextHeight;
    if (view.level !== "river") screenLiftPx = 0;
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
      for (const layer of galaxyLayers) {
        layer.material.uniforms.uPixelRatio.value = nextDpr;
      }
      applyComposition(nextWidth, nextHeight);
      scene.updateMatrixWorld(true);
      updateCameraTarget(true);
      publishFrame();
    },
    setPointer(normalizedX: number, normalizedY: number) {
      if (!GALAXY_CONFIG.parallax.enabled) return;
      pointer.targetX = normalizedX;
      pointer.targetY = normalizedY;
    },
    setWordCount(nextCount: number, nextCoreCount?: number, nextDensity?: OperationsWordDensity) {
      wordCount = Math.max(0, Math.floor(nextCount));
      wordDensity = nextDensity ?? (quality.mobile ? "mobile" : "desktop");
      wordCoreCount = nextCoreCount === undefined
        ? resolveOperationsWordCoreCount(wordCount, wordDensity)
        : Math.max(0, Math.min(wordCount, Math.floor(nextCoreCount)));
      wordPlacements = operationsWordPlacements(wordCount, wordCoreCount, wordDensity);
      publishFrame();
    },
    setView(nextView: OperationsSceneView) {
      view = {
        level: nextView.level,
        nodeIndex: nextView.nodeIndex,
        planetIndex: nextView.planetIndex,
        planetCount: Math.max(0, Math.floor(nextView.planetCount)),
        satelliteCount: Math.max(0, Math.floor(nextView.satelliteCount)),
      };
      // 转场目标层已经真正切过来：松开机位保持，交回常规阻尼。
      if (levelFlight && levelFlight.target === view.level) levelFlight = null;

      if (view.level === "moon" && view.nodeIndex !== null) {
        if (!system || system.nodeIndex !== view.nodeIndex
          || system.planets.length !== view.planetCount) {
          buildSystem(view.nodeIndex, view.planetCount);
        }
        if (system) {
          if (system.frozenPhase === null) {
            // 暂停时停在暂停时刻，避免进入地月时公转跳一帧。
            system.frozenPhase = orbitPhase();
          }
          updatePlanetPositions(system.frozenPhase, lastElapsed / 1000);
          if (view.planetIndex !== null) {
            buildSatellites(view.planetIndex, view.satelliteCount);
          }
        }
      } else {
        // ADR-116 / ADR-129：返回河系不再拆星系层，只隐藏。拆掉的释放
        // 与下次重建都会在落点那一帧卡一下；隐藏同样不会留下叠影，
        // 同一节点再次进入时还能直接复用。
        if (view.level === "system" && view.nodeIndex !== null) {
          if (!system || system.nodeIndex !== view.nodeIndex
            || system.planets.length !== view.planetCount) {
            buildSystem(view.nodeIndex, view.planetCount);
          }
        }
        // 离开地月：从冻结相位接回连续公转，不跳一帧。
        if (system && system.frozenPhase !== null) {
          system.orbitEpochMs = Math.max(0, lastElapsed - system.frozenPhase * 1000);
          system.frozenPhase = null;
          // 暂停状态下冻结时刻随新的轨道起点一起平移。
          if (systemMotionPaused) systemPausedAt = lastElapsed;
        }
      }

      if (system) system.root.visible = systemShouldBeVisible();
      if (system?.satellitesRoot) {
        system.satellitesRoot.visible = view.level === "moon";
      }

      // 暂停状态下重新进入星系：冻结时刻跟到当前帧，恢复公转时不跳帧。
      if (view.level === "system" && systemMotionPaused) systemPausedAt = lastElapsed;

      scene.updateMatrixWorld(true);
      updateCameraTarget(!quality.animate);
      if (!quality.animate) {
        render(lastElapsed, 16, true);
      }
    },
    warmSystem(nodeIndex: number, planetCount: number) {
      warmSystem(nodeIndex, planetCount);
    },
    startFlight(
      target: OperationsCameraLevel,
      nodeIndex: number | null,
      durationMs: number,
      onComplete?: () => void,
    ) {
      startLevelFlight(target, nodeIndex, durationMs, onComplete);
      if (!quality.animate) render(lastElapsed, 16, true);
    },
    setHover(index: number | null) {
      hoverIndex = index === null ? null : Math.max(0, Math.floor(index));
      if (!quality.animate) render(lastElapsed, 16, true);
    },
    setZoom(level: OperationsCameraLevel, nextZoom: number) {
      rigFor(level).zoom = clampOrbitZoom(nextZoom);
      updateCameraTarget(!quality.animate);
      if (!quality.animate) render(lastElapsed, 16, true);
    },
    orbitBy(level: OperationsCameraLevel, deltaYaw: number, deltaPitch: number) {
      const rig = rigFor(level);
      if (Number.isFinite(deltaYaw) && deltaYaw !== 0) {
        // 方位角折到 (-π, π]，长时间拖动不会让数值无限增大。
        rig.yaw = ((rig.yaw + deltaYaw + Math.PI) % TAU + TAU) % TAU - Math.PI;
      }
      if (Number.isFinite(deltaPitch) && deltaPitch !== 0) {
        rig.pitch = clampOrbitPitch(rig.pitch + deltaPitch);
      }
      updateCameraTarget(!quality.animate);
      if (!quality.animate) render(lastElapsed, 16, true);
    },
    resetView(level: OperationsCameraLevel) {
      const rig = rigFor(level);
      rig.zoom = 1;
      rig.yaw = 0;
      rig.pitch = 0;
      updateCameraTarget(!quality.animate);
      if (!quality.animate) render(lastElapsed, 16, true);
    },
    setRotationPaused(paused: boolean, level: OperationsCameraLevel = "river") {
      if (level === "system") {
        const next = Boolean(paused);
        if (next && !systemMotionPaused) systemPausedAt = lastElapsed;
        if (!next && systemMotionPaused && system) {
          // 继续时把暂停时长补回轨道起点，相位不跳帧。
          system.orbitEpochMs += Math.max(0, lastElapsed - systemPausedAt);
        }
        systemMotionPaused = next;
      } else {
        spinPaused = Boolean(paused);
      }
      if (!quality.animate) render(lastElapsed, 16, true);
    },
    dispose() {
      disposeSystem();
      scene.remove(starLight);
      for (const layer of galaxyLayers) {
        layer.points.geometry.dispose();
        layer.material.dispose();
      }
      disposeObject3D(riverOrnaments);
      for (const node of nodePlanets) disposeObject3D(node.root);
      nodeSurfaceTexture.dispose();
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
