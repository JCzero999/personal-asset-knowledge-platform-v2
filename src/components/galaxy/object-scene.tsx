"use client";

/**
 * 作品星系的 WebGL 运行时（ADR-031；层级星图与连线由 ADR-033 第 5 条取代）。
 *
 * 与 `/graph` 的 `starfield.tsx` 是**两套独立实现**，刻意不互相依赖：
 * 图谱那套围绕 `GraphViewModel`（hop / 三层盘 / 边），这里是
 * 「星核 → 大类 → 小类 → 对象」的三层同心环 + 两类边。
 *
 * 分层（都是单次 draw call）：
 *   1. 星尘 1 + 骨架线 1（星核→大类、大类→小类）+ 叶边线 1（对象→父节点）
 *   2. 节点 1（对象）+ 节点标记 1（大类 / 小类小球）+ 星核
 *   3. 标签（DOM，无 draw call）
 *
 * LOD：对象数 > `GALAXY_LOD_THRESHOLD` 时叶边只保留选中 / 悬停的那一条，
 * 骨架始终完整——2000 个点时不会糊成一团。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Matrix4,
  MOUSE,
  NoToneMapping,
  SRGBColorSpace,
  Vector3,
  type Group,
  type InstancedMesh,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import type { ObjectScenePalette } from "@/lib/graph-render";
import {
  GALAXY_LOD_THRESHOLD,
  UNCATEGORIZED_KEY,
  type GalaxyObject,
  type ObjectGalaxyLayout,
  type Vec3,
} from "@/lib/object-galaxy";
import { isSpacePanHeld, resetOrbitTarget, subscribeSpacePan } from "@/lib/space-pan";

/* ------------------------------------------------------------------ *
 * 对外契约
 * ------------------------------------------------------------------ */

export interface ObjectSceneProps {
  readonly objects: readonly GalaxyObject[];
  readonly layout: ObjectGalaxyLayout;
  /** 已选中的对象：只高亮，不打开详情卡。 */
  readonly selectedId: string | null;
  readonly autoRotate: boolean;
  readonly dpr: number;
  /** 作品 / 资产标签的 id：外层传当前视图的全部对象，一屏放不下由场景去重叠收敛。 */
  readonly labelIds: readonly string[];
  /** 分类 code → 展示名（词表在服务端读，场景只负责画字）。 */
  readonly categoryLabels: ReadonlyMap<string, string>;
  readonly onSelect: (id: string | null) => void;
  /** 双击：打开详情卡（外层写 URL）。 */
  readonly onOpen: (id: string) => void;
  /** 悬停：只用于工具条提示，不改变选中。 */
  readonly onHover: (id: string | null) => void;
  /** 单击大类：按分类筛选（外层拼 URL，再点一次取消）。 */
  readonly onCategory: (key: string) => void;
  /** 单击小类：按标签筛选（外层拼 URL，再点一次取消）。 */
  readonly onTag: (label: string) => void;
  /** 舞台配色：外层按当前主题从 CSS 令牌读好（ADR-035）。 */
  readonly palette: ScenePalette;
}

/* ------------------------------------------------------------------ *
 * 配色
 * ------------------------------------------------------------------ */

/**
 * 舞台配色由外层从 CSS 令牌读好传进来（ADR-035）：主题换了，画布、星核、
 * 对象与层级线一起换色。`ObjectCanvas` 里用 context 分发，场景各层不必逐个穿参。
 */
type ScenePalette = ObjectScenePalette;

const ScenePaletteContext = createContext<ScenePalette | null>(null);

function useScenePalette(): ScenePalette {
  const palette = useContext(ScenePaletteContext);
  if (!palette) throw new Error("ObjectScene 必须包在 ScenePaletteContext.Provider 里");
  return palette;
}

/* ------------------------------------------------------------------ *
 * 相机与尺度
 * ------------------------------------------------------------------ */

const FOV = 55;
/** 视线俯角：比图谱更俯一点，盘面层次更明显。 */
const VIEW_DIRECTION: readonly [number, number, number] = [0.06, 0.3, 1];
/**
 * 自转速度（rad/s）。原值 0.006 约 0.34°/s，低于可感知运动，
 * 看起来像卡顿；3°/s ≈ 0.052 rad/s（ADR-033 第 5 条）。
 */
const AUTO_ROTATE_RADS_PER_SECOND = 0.05;
/** 布局半径只是「成熟度」，观感上再放大一档。 */
const NODE_SIZE_SCALE = 2.2;
const SELECTED_SIZE_SCALE = 1.45;
const DIM_ALPHA = 0.4;

/** 大类 / 小类小球的视觉半径（世界单位），拾取时按同一数值算屏幕半径。 */
const CATEGORY_NODE_RADIUS = 7;
const TAG_NODE_RADIUS = 4.2;
/** 节点命中半径的下限（px）：小球在远处也要点得中。 */
const NODE_HIT_PX = 14;

function fitDistance(radius: number, aspect: number): number {
  const vFov = (FOV * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(aspect, 0.35));
  return Math.max(radius / Math.tan(vFov / 2), radius / Math.tan(hFov / 2)) * 1.02;
}

/* ------------------------------------------------------------------ *
 * 画布
 * ------------------------------------------------------------------ */

export function ObjectCanvas({
  objects,
  layout,
  selectedId,
  autoRotate,
  dpr,
  labelIds,
  categoryLabels,
  onSelect,
  onOpen,
  onHover,
  onCategory,
  onTag,
  palette,
}: ObjectSceneProps) {
  const rotorRef = useRef<Group>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  // 控制器实例共享给 Controls（建它）与 SceneCamera（重新取景时把 target 一并归零）。
  const controlsRef = useRef<OrbitControls | null>(null);
  // 悬停只在本层用：LOD 时给悬停对象补一条叶边，不经过外层状态。
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const lod = objects.length > GALAXY_LOD_THRESHOLD;

  const handleHover = useCallback(
    (id: string | null) => {
      setHoveredId(id);
      onHover(id);
    },
    [onHover],
  );

  const labels = useMemo(
    () => buildLabels(objects, layout, labelIds, categoryLabels),
    [objects, layout, labelIds, categoryLabels],
  );

  return (
    <ScenePaletteContext.Provider value={palette}>
      <Canvas
        frameloop="demand"
        dpr={dpr}
        camera={{ fov: FOV, near: 1, far: 6000, position: [0, 190, 630] }}
        gl={{ antialias: true, alpha: false, stencil: false, powerPreference: "high-performance" }}
        onCreated={({ gl }) => {
          gl.setClearColor(
            new Color().setRGB(palette.canvas[0], palette.canvas[1], palette.canvas[2], SRGBColorSpace),
            1,
          );
          gl.outputColorSpace = SRGBColorSpace;
          gl.toneMapping = NoToneMapping;
        }}
        style={{ width: "100%", height: "100%", display: "block" }}
      >
        <Dust />
        <Rotator rotorRef={rotorRef} autoRotate={autoRotate} />
        <group ref={rotorRef}>
          <CoreGlow radius={layout.hub.radius} />
          <SkeletonLines layout={layout} />
          <LeafLines layout={layout} lod={lod} selectedId={selectedId} hoveredId={hoveredId} />
          <NodeMarkers layout={layout} />
          <ObjectField objects={objects} layout={layout} selectedId={selectedId} />
        </group>
        <LabelBridge
          entries={labels}
          selectedId={selectedId}
          rotorRef={rotorRef}
          labelsRef={labelsRef}
        />
        <PointerBridge
          layout={layout}
          selectedId={selectedId}
          rotorRef={rotorRef}
          onSelect={onSelect}
          onOpen={onOpen}
          onHover={handleHover}
          onCategory={onCategory}
          onTag={onTag}
        />
        <Controls controlsRef={controlsRef} />
        <SceneCamera layout={layout} controlsRef={controlsRef} />
      </Canvas>
      <div className="galaxy-labels" ref={labelsRef} aria-hidden="true" />
    </ScenePaletteContext.Provider>
  );
}

/* ------------------------------------------------------------------ *
 * 星尘
 * ------------------------------------------------------------------ */

function Dust() {
  const palette = useScenePalette();
  const positions = useMemo(() => {
    const count = 900;
    const data = new Float32Array(count * 3);
    let seed = 0x9e3779b9;
    const next = (): number => {
      seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) >>> 0) || 1;
      return seed / 4294967296;
    };
    for (let index = 0; index < count; index += 1) {
      const angle = next() * Math.PI * 2;
      const radius = 240 + next() * 900;
      data[index * 3] = Math.cos(angle) * radius;
      data[index * 3 + 1] = (next() - 0.5) * 520;
      data[index * 3 + 2] = Math.sin(angle) * radius;
    }
    return data;
  }, []);
  const color = useMemo(
    () => new Color(palette.core[0] * 0.5, palette.core[1] * 0.5, palette.core[2] * 0.5),
    [palette],
  );

  return (
    <points frustumCulled={false} renderOrder={-1}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial color={color} size={2} sizeAttenuation transparent opacity={0.4} depthWrite={false} />
    </points>
  );
}

/* ------------------------------------------------------------------ *
 * 星核：发光球 + 一团屏幕对齐的辉光
 * ------------------------------------------------------------------ */

const GLOW_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    // 屏幕对齐：转到哪个角度都是一团圆光。
    vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    center.xy += position.xy;
    gl_Position = projectionMatrix * center;
  }
`;

const GLOW_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float alpha = pow(max(0.0, 1.0 - r), 3.0) * 0.42;
    if (alpha <= 0.002) discard;
    gl_FragColor = vec4(uColor, alpha);
    #include <colorspace_fragment>
  }
`;

/** 星核：一颗实心球，外面一圈暖光。层级星图的唯一「根」。 */
function CoreGlow({ radius }: { radius: number }) {
  const palette = useScenePalette();
  const glowSize = radius * 12;
  const color = useMemo(
    () => [palette.core[0], palette.core[1], palette.core[2]] as [number, number, number],
    [palette],
  );
  const uniforms = useMemo(() => ({ uColor: { value: color } }), [color]);

  return (
    <group>
      <mesh renderOrder={3}>
        <sphereGeometry args={[radius, 24, 18]} />
        <meshBasicMaterial color={new Color().setRGB(...color)} toneMapped={false} />
      </mesh>
      <mesh renderOrder={3} frustumCulled={false}>
        <sphereGeometry args={[radius * 1.9, 20, 14]} />
        <meshBasicMaterial
          color={new Color().setRGB(...color)}
          transparent
          opacity={0.16}
          depthWrite={false}
          blending={AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <mesh frustumCulled={false} renderOrder={1}>
        <planeGeometry args={[glowSize, glowSize]} />
        <shaderMaterial
          vertexShader={GLOW_VERTEX}
          fragmentShader={GLOW_FRAGMENT}
          uniforms={uniforms}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------ *
 * 自转
 * ------------------------------------------------------------------ */

function Rotator({
  rotorRef,
  autoRotate,
}: {
  rotorRef: RefObject<Group | null>;
  autoRotate: boolean;
}) {
  const invalidate = useThree((state) => state.invalidate);

  useFrame((_state, delta) => {
    if (!autoRotate) return;
    const rotor = rotorRef.current;
    if (!rotor) return;
    // 按真实帧间隔累加角度：帧率高低都是同一个角速度，肉眼匀速。
    rotor.rotation.y = (rotor.rotation.y + Math.min(delta, 0.1) * AUTO_ROTATE_RADS_PER_SECOND) % (Math.PI * 2);
    invalidate();
  });

  useEffect(() => {
    invalidate();
  }, [autoRotate, invalidate]);

  return null;
}

/* ------------------------------------------------------------------ *
 * 相机与控制
 * ------------------------------------------------------------------ */

function SceneCamera({
  layout,
  controlsRef,
}: {
  layout: ObjectGalaxyLayout;
  controlsRef: RefObject<OrbitControls | null>;
}) {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const applied = useRef<number | null>(null);

  useEffect(() => {
    const aspect = height > 0 ? width / height : 16 / 9;
    const fit = fitDistance(layout.bounds.radius, aspect);
    const controls = controlsRef.current;
    // 只在布局或窗口尺寸变化时重新取景；保留用户此前的滚轮缩放倍数。
    // 平移过之后 |position| 混进了 target 位移，按「到 target 的距离」量倍数。
    const currentDistance = controls
      ? camera.position.distanceTo(controls.target)
      : camera.position.length();
    const zoom = applied.current ? currentDistance / applied.current : 1;
    const distance = Math.min(fit * 3.2, Math.max(fit * 0.3, fit * zoom));
    const norm = Math.hypot(VIEW_DIRECTION[0], VIEW_DIRECTION[1], VIEW_DIRECTION[2]);
    const position: [number, number, number] = [
      (VIEW_DIRECTION[0] / norm) * distance,
      (VIEW_DIRECTION[1] / norm) * distance,
      (VIEW_DIRECTION[2] / norm) * distance,
    ];
    // 重新取景时平移目标一起归零，否则 controls 下一帧仍按旧 target 摆镜头。
    if (controls) {
      resetOrbitTarget(controls, camera, position);
    } else {
      camera.position.set(position[0], position[1], position[2]);
      camera.lookAt(0, 0, 0);
    }
    camera.updateProjectionMatrix();
    applied.current = fit;
    invalidate(2);
  }, [camera, controlsRef, invalidate, layout, width, height]);

  return null;
}

function Controls({ controlsRef }: { controlsRef: RefObject<OrbitControls | null> }) {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    // 第十一轮：右键拖拽平移（默认右键映射就是 PAN）；
    // 空格 + 左键由 `subscribeSpacePan` 把 LEFT 临时改成 PAN，松开还原旋转。
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    controls.minDistance = 120;
    controls.maxDistance = 2400;
    controls.rotateSpeed = 0.5;
    controls.zoomSpeed = 0.8;
    controls.target.set(0, 0, 0);
    const onChange = (): void => invalidate();
    controls.addEventListener("change", onChange);
    controls.update();
    controlsRef.current = controls;

    const applyPanModifier = (held: boolean): void => {
      controls.mouseButtons.LEFT = held ? MOUSE.PAN : MOUSE.ROTATE;
      invalidate();
    };
    applyPanModifier(isSpacePanHeld());
    const unsubscribeSpace = subscribeSpacePan(applyPanModifier);

    return () => {
      unsubscribeSpace();
      controls.removeEventListener("change", onChange);
      controls.dispose();
      controlsRef.current = null;
    };
  }, [camera, gl, invalidate, controlsRef]);

  useFrame(() => {
    controlsRef.current?.update();
  });

  return null;
}

/* ------------------------------------------------------------------ *
 * 骨架线（星核→大类、大类→小类）
 * ------------------------------------------------------------------ */

function useLineGeometry(positions: Float32Array): BufferGeometry {
  const geometry = useMemo(() => {
    const next = new BufferGeometry();
    next.setAttribute("position", new BufferAttribute(positions, 3));
    return next;
  }, [positions]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return geometry;
}

function SkeletonLines({ layout }: { layout: ObjectGalaxyLayout }) {
  const palette = useScenePalette();
  const geometry = useLineGeometry(layout.skeletonPositions);
  const color = useMemo(() => new Color().setRGB(...palette.skeleton), [palette]);

  return (
    <lineSegments geometry={geometry} frustumCulled={false} renderOrder={0}>
      <lineBasicMaterial color={color} transparent opacity={0.34} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}

/* ------------------------------------------------------------------ *
 * 叶边线（对象→小类 / 大类）
 * ------------------------------------------------------------------ */

function LeafLines({
  layout,
  lod,
  selectedId,
  hoveredId,
}: {
  layout: ObjectGalaxyLayout;
  lod: boolean;
  selectedId: string | null;
  hoveredId: string | null;
}) {
  const palette = useScenePalette();
  const positions = useMemo(() => {
    if (!lod) return layout.leafPositions;
    // LOD：只给选中 / 悬停对象留一条叶边。
    const keep: number[] = [];
    for (const id of [selectedId, hoveredId]) {
      if (!id) continue;
      const index = layout.indexById.get(id);
      if (index !== undefined) keep.push(index);
    }
    const buffer = new Float32Array(keep.length * 6);
    keep.forEach((index, at) => {
      buffer.set(layout.leafPositions.subarray(index * 6, index * 6 + 6), at * 6);
    });
    return buffer;
  }, [layout, lod, selectedId, hoveredId]);

  const geometry = useLineGeometry(positions);
  const color = useMemo(() => new Color().setRGB(...palette.leaf), [palette]);

  return (
    <lineSegments geometry={geometry} frustumCulled={false} renderOrder={0}>
      <lineBasicMaterial color={color} transparent opacity={0.2} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}

/* ------------------------------------------------------------------ *
 * 大类 / 小类节点
 * ------------------------------------------------------------------ */

function NodeMarkers({ layout }: { layout: ObjectGalaxyLayout }) {
  const meshRef = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  const palette = useScenePalette();
  const count = layout.categories.length + layout.tags.length;

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const matrix = new Matrix4();
    const categoryColor = new Color().setRGB(...palette.category);
    const tagColor = new Color().setRGB(...palette.tag);
    let used = 0;

    for (const category of layout.categories) {
      const size = CATEGORY_NODE_RADIUS;
      matrix.makeScale(size, size, size);
      matrix.setPosition(category.position[0], category.position[1], category.position[2]);
      mesh.setMatrixAt(used, matrix);
      mesh.setColorAt(used, categoryColor);
      used += 1;
    }
    for (const tag of layout.tags) {
      const size = TAG_NODE_RADIUS;
      matrix.makeScale(size, size, size);
      matrix.setPosition(tag.position[0], tag.position[1], tag.position[2]);
      mesh.setMatrixAt(used, matrix);
      mesh.setColorAt(used, tagColor);
      used += 1;
    }

    mesh.count = used;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    invalidate();
  }, [layout, invalidate, palette]);

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, Math.max(1, count)]}
      frustumCulled={false}
      renderOrder={2}
    >
      <sphereGeometry args={[1, 14, 10]} />
      <meshBasicMaterial transparent opacity={0.95} toneMapped={false} />
    </instancedMesh>
  );
}

/* ------------------------------------------------------------------ *
 * 对象节点层
 * ------------------------------------------------------------------ */

interface Instances {
  readonly count: number;
  readonly positions: Float32Array;
  readonly scales: Float32Array;
  readonly colors: Float32Array;
  readonly shapes: Float32Array;
  readonly alphas: Float32Array;
}

function buildInstances(
  objects: readonly GalaxyObject[],
  layout: ObjectGalaxyLayout,
  selectedId: string | null,
  palette: ScenePalette,
): Instances {
  const byId = new Map(objects.map((object) => [object.id, object] as const));
  const count = layout.ids.length;
  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const shapes = new Float32Array(count);
  const alphas = new Float32Array(count);
  let used = 0;

  for (let index = 0; index < count; index += 1) {
    const object = byId.get(layout.ids[index]);
    if (!object) continue;
    const isSelected = object.id === selectedId;
    const color = isSelected ? palette.core : object.type === "work" ? palette.work : palette.asset;
    // 稠密星团的成员按布局给的系数缩小（587 个成员时约 0.2），否则一团亮斑。
    const scale =
      layout.radius[index] *
      layout.nodeScale[index] *
      NODE_SIZE_SCALE *
      (isSelected ? SELECTED_SIZE_SCALE : 1);

    positions[used * 3] = layout.positions[index * 3];
    positions[used * 3 + 1] = layout.positions[index * 3 + 1];
    positions[used * 3 + 2] = layout.positions[index * 3 + 2];
    scales[used] = scale;
    colors[used * 3] = color[0];
    colors[used * 3 + 1] = color[1];
    colors[used * 3 + 2] = color[2];
    // 0 = 圆（资产），1 = 菱形（作品）。
    shapes[used] = object.type === "work" ? 1 : 0;
    alphas[used] = selectedId && !isSelected ? DIM_ALPHA : 1;
    used += 1;
  }

  return {
    count: used,
    positions: positions.subarray(0, used * 3),
    scales: scales.subarray(0, used),
    colors: colors.subarray(0, used * 3),
    shapes: shapes.subarray(0, used),
    alphas: alphas.subarray(0, used),
  };
}

const NODE_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  attribute float aShape;
  attribute float aAlpha;

  varying vec3 vColor;
  varying float vShape;
  varying float vAlpha;
  varying float vFade;
  varying vec2 vUv;

  void main() {
    vColor = aColor;
    vShape = aShape;
    vAlpha = aAlpha;
    vUv = uv;

    float scale = length(instanceMatrix[0].xyz);
    vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float dist = -center.z;
    // 越远越暗，下限 0.6，外圈不消失。
    vFade = clamp(1.0 - (dist - 320.0) / 1600.0, 0.6, 1.0);

    // 屏幕对齐 billboard：偏移在视空间做，随相机转动但不受星系组倾斜影响。
    center.xy += position.xy * scale;
    gl_Position = projectionMatrix * center;
  }
`;

const NODE_FRAGMENT = /* glsl */ `
  uniform vec3 uDisk;
  uniform vec3 uCore;

  varying vec3 vColor;
  varying float vShape;
  varying float vAlpha;
  varying float vFade;
  varying vec2 vUv;

  float sdCircle(vec2 p) { return length(p) - 0.86; }
  float sdDiamond(vec2 p) { return (abs(p.x) + abs(p.y) - 0.95) * 0.70710678; }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float d = vShape < 0.5 ? sdCircle(p) : sdDiamond(p);
    float aa = max(fwidth(d), 0.002) * 0.85;
    float body = 1.0 - smoothstep(-aa, aa, d);
    // 柔光把「一颗点」撑成「一颗星」：外圈渐隐，远看仍有存在感。
    float halo = 1.0 - smoothstep(-0.30, 0.66, d);
    float alpha = max(body, halo * 0.34);
    if (alpha <= 0.004) discard;

    // 深色盘 + 类型色描边 + 稍亮的内核，远看是一颗有厚度的星。
    float stroke = 1.0 - smoothstep(0.0, aa * 2.4, abs(d));
    float core = 1.0 - smoothstep(0.30 - aa, 0.30 + aa, length(p));

    vec3 color = mix(vColor, uDisk, 0.55);
    color = mix(color, vColor, stroke * 0.95);
    color = mix(color, mix(vColor, uCore, 0.55), core);

    gl_FragColor = vec4(color, alpha * vAlpha * vFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function ObjectField({
  objects,
  layout,
  selectedId,
}: {
  objects: readonly GalaxyObject[];
  layout: ObjectGalaxyLayout;
  selectedId: string | null;
}) {
  const palette = useScenePalette();
  const meshRef = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);

  const instances = useMemo(
    () => buildInstances(objects, layout, selectedId, palette),
    [objects, layout, selectedId, palette],
  );

  const uniforms = useMemo(
    () => ({
      uDisk: {
        value: [palette.canvas[0], palette.canvas[1], palette.canvas[2]] as [number, number, number],
      },
      uCore: { value: [palette.core[0], palette.core[1], palette.core[2]] as [number, number, number] },
    }),
    [palette],
  );

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const matrix = new Matrix4();
    for (let index = 0; index < instances.count; index += 1) {
      const scale = instances.scales[index];
      matrix.makeScale(scale, scale, 1);
      matrix.setPosition(
        instances.positions[index * 3],
        instances.positions[index * 3 + 1],
        instances.positions[index * 3 + 2],
      );
      mesh.setMatrixAt(index, matrix);
    }
    mesh.count = instances.count;
    mesh.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [instances, invalidate]);

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, Math.max(1, layout.ids.length)]}
      frustumCulled={false}
      renderOrder={2}
    >
      <planeGeometry args={[2, 2]}>
        <instancedBufferAttribute attach="attributes-aColor" args={[instances.colors, 3]} />
        <instancedBufferAttribute attach="attributes-aShape" args={[instances.shapes, 1]} />
        <instancedBufferAttribute attach="attributes-aAlpha" args={[instances.alphas, 1]} />
      </planeGeometry>
      <shaderMaterial
        vertexShader={NODE_VERTEX}
        fragmentShader={NODE_FRAGMENT}
        uniforms={uniforms}
        transparent
        depthWrite={false}
      />
    </instancedMesh>
  );
}

/* ------------------------------------------------------------------ *
 * 标签（DOM 层，无 draw call）
 * ------------------------------------------------------------------ */

type LabelKind = "hub" | "category" | "tag" | "object";

/** 一帧里足以判断「投影结果会不会变」的标量。 */
interface FrameStamp {
  readonly spin: number;
  readonly px: number;
  readonly py: number;
  readonly pz: number;
  readonly qx: number;
  readonly qy: number;
  readonly qz: number;
  readonly qw: number;
  readonly width: number;
  readonly height: number;
}

interface LabelEntry {
  /** DOM 上的稳定键：对象 id / `cat:<code>` / `tag:<key>` / `hub`。 */
  readonly id: string;
  readonly text: string;
  readonly kind: LabelKind;
  readonly position: Vec3;
}

function categoryText(categoryLabels: ReadonlyMap<string, string>, key: string): string {
  if (key === UNCATEGORIZED_KEY) return "未分类";
  return categoryLabels.get(key) ?? key;
}

/**
 * 标签集合：星核 + 全部大类 + 全部小类 + 当前视图要求标注的全部对象。
 *
 * 这里不设数量上限（原来只标 16 件作品、24 个小类、每个大类 6 条，于是
 * 「部分有名字、部分没名字」）。一屏能放下几个交给 LabelBridge 的屏幕空间
 * 去重叠决定：挤不下的先藏，转过角度 / 放大后自然露出来。
 * 次序即优先级——选中 → 星核 → 大类 → 小类 → 作品。
 */
function buildLabels(
  objects: readonly GalaxyObject[],
  layout: ObjectGalaxyLayout,
  labelIds: readonly string[],
  categoryLabels: ReadonlyMap<string, string>,
): LabelEntry[] {
  const entries: LabelEntry[] = [
    { id: "hub", text: "星核", kind: "hub", position: layout.hub.position },
  ];

  for (const category of layout.categories) {
    entries.push({
      id: `cat:${category.key}`,
      text: categoryText(categoryLabels, category.key),
      kind: "category",
      position: category.position,
    });
  }

  // 小类按「所属大类 → 挂了多少对象」排：同屏挤不下时，先给更重的让位。
  const orderedTags = [...layout.tags].sort(
    (a, b) =>
      (a.categoryKey < b.categoryKey ? -1 : a.categoryKey > b.categoryKey ? 1 : 0) ||
      b.count - a.count ||
      (a.label < b.label ? -1 : a.label > b.label ? 1 : 0),
  );
  for (const tag of orderedTags) {
    entries.push({
      id: `tag:${tag.key}`,
      text: tag.label,
      kind: "tag",
      position: tag.position,
    });
  }

  // 作品 / 资产：外层点名的那批（当前视图的全部对象），大的先排——
  // 一屏挤不下时，成熟度高的星星先保住名字。
  const byId = new Map(objects.map((object) => [object.id, object] as const));
  const wanted: Array<{ id: string; title: string; index: number; radius: number }> = [];
  const seen = new Set<string>();
  for (const id of labelIds) {
    if (seen.has(id)) continue;
    const object = byId.get(id);
    const index = layout.indexById.get(id);
    if (!object || index === undefined) continue;
    seen.add(id);
    wanted.push({ id, title: object.title, index, radius: layout.radius[index] });
  }
  wanted.sort(
    (a, b) => b.radius - a.radius || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0),
  );
  for (const entry of wanted) {
    entries.push({
      id: entry.id,
      text: entry.title,
      kind: "object",
      position: [
        layout.positions[entry.index * 3],
        layout.positions[entry.index * 3 + 1],
        layout.positions[entry.index * 3 + 2],
      ],
    });
  }

  return entries;
}

/** 去重叠网格的格子边长（px）：比最宽的标签窄一点，一个标签通常只落 1–3 格。 */
const LABEL_GRID_CELL = 128;

/**
 * 屏幕空间网格：判断「这个标签会不会压住已经占位的标签」时，只比同一格和
 * 邻格里的那几个，而不是和全部已占位标签两两比一遍。
 *
 * 原来每帧对 n 个标签做 O(n²) 的包围盒比较，700 个标签就是一帧几十万次；
 * 分桶之后每格只有个位数，旋转时的开销基本和可见标签数线性。
 * 盒子按覆盖到的每一格登记，所以「有重叠」必然会落在同一格里，不会漏判。
 * 数组跨帧复用，正常旋转时不产生垃圾。
 */
class LabelGrid {
  private heads: Int32Array = new Int32Array(0);
  /** 每个节点的下一个节点（同一格内用链表串起来）。 */
  private nodes: Int32Array = new Int32Array(0);
  /** 节点 → 盒子序号。 */
  private nodeBox: Int32Array = new Int32Array(0);
  /** 盒子包围盒：x1 y1 x2 y2。 */
  private boxes: Float32Array = new Float32Array(0);
  private cols = 0;
  private rows = 0;
  private boxesUsed = 0;
  private nodesUsed = 0;

  begin(width: number, height: number, capacity: number): void {
    const cols = Math.ceil(width / LABEL_GRID_CELL) + 2;
    const rows = Math.ceil(height / LABEL_GRID_CELL) + 2;
    if (cols !== this.cols || rows !== this.rows) {
      this.cols = cols;
      this.rows = rows;
      this.heads = new Int32Array(cols * rows);
    }
    this.heads.fill(-1);
    // 一个盒子最宽 3 格、高 1 格；按 4 个节点留量，够用且不浪费。
    const nodeCapacity = Math.max(4, capacity * 4);
    if (this.nodes.length < nodeCapacity) {
      this.nodes = new Int32Array(nodeCapacity);
      this.nodeBox = new Int32Array(nodeCapacity);
    }
    if (this.boxes.length < capacity * 4) this.boxes = new Float32Array(capacity * 4);
    this.boxesUsed = 0;
    this.nodesUsed = 0;
  }

  private cell(value: number, limit: number): number {
    const index = Math.floor(value / LABEL_GRID_CELL) + 1;
    return index < 0 ? 0 : index >= limit ? limit - 1 : index;
  }

  /** 和已占位的盒子有没有交叠。 */
  collides(x1: number, y1: number, x2: number, y2: number): boolean {
    const cx0 = this.cell(x1, this.cols);
    const cx1 = this.cell(x2, this.cols);
    const cy0 = this.cell(y1, this.rows);
    const cy1 = this.cell(y2, this.rows);
    for (let cy = cy0; cy <= cy1; cy += 1) {
      for (let cx = cx0; cx <= cx1; cx += 1) {
        for (let node = this.heads[cy * this.cols + cx]; node !== -1; node = this.nodes[node]) {
          const at = this.nodeBox[node] * 4;
          if (
            x1 < this.boxes[at + 2] &&
            this.boxes[at] < x2 &&
            y1 < this.boxes[at + 3] &&
            this.boxes[at + 1] < y2
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }

  add(x1: number, y1: number, x2: number, y2: number): void {
    const box = this.boxesUsed;
    if ((box + 1) * 4 > this.boxes.length) return;
    this.boxes[box * 4] = x1;
    this.boxes[box * 4 + 1] = y1;
    this.boxes[box * 4 + 2] = x2;
    this.boxes[box * 4 + 3] = y2;
    this.boxesUsed = box + 1;

    const cx0 = this.cell(x1, this.cols);
    const cx1 = this.cell(x2, this.cols);
    const cy0 = this.cell(y1, this.rows);
    const cy1 = this.cell(y2, this.rows);
    for (let cy = cy0; cy <= cy1; cy += 1) {
      for (let cx = cx0; cx <= cx1; cx += 1) {
        if (this.nodesUsed >= this.nodes.length) return;
        const cell = cy * this.cols + cx;
        this.nodeBox[this.nodesUsed] = box;
        this.nodes[this.nodesUsed] = this.heads[cell];
        this.heads[cell] = this.nodesUsed;
        this.nodesUsed += 1;
      }
    }
  }
}

function LabelBridge({
  entries,
  selectedId,
  rotorRef,
  labelsRef,
}: {
  entries: readonly LabelEntry[];
  selectedId: string | null;
  rotorRef: RefObject<Group | null>;
  labelsRef: RefObject<HTMLDivElement | null>;
}) {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);

  const entriesRef = useRef<readonly LabelEntry[]>(entries);
  // 上一帧的相机 / 自转 / 画布尺寸签名：全没变就整帧跳过投影与写入。
  const stampRef = useRef<FrameStamp | null>(null);

  // 每个标签的 [宽, 高]：只在重建标签时量一次，去重叠按缓存算，不在每帧读布局。
  const sizesRef = useRef<Float32Array>(new Float32Array(0));
  // 上一次写进 style 的 [x, y] 和显示状态：没变就不碰 DOM，省掉无谓的样式写入。
  const placedRef = useRef<Int32Array>(new Int32Array(0));
  const shownRef = useRef<Uint8Array>(new Uint8Array(0));
  // 占位次序：选中 → 星核 → 大类 → 小类 → 作品（entries 天然就是这个顺序）。
  const orderRef = useRef<number[]>([]);
  // 网格跨帧复用（内部数组按需长到最多标签数），每帧只清引用、不重新分配。
  const grid = useMemo(() => new LabelGrid(), []);

  // DOM 只在标签集合变化时重建；位置每帧直接写 style，不经过 React。
  useEffect(() => {
    entriesRef.current = entries;
    const host = labelsRef.current;
    if (!host) return;
    host.textContent = "";
    const made: HTMLElement[] = [];
    for (const entry of entries) {
      const span = document.createElement("span");
      span.className = `galaxy-label galaxy-label--${entry.kind}`;
      span.dataset.id = entry.id;
      span.textContent = entry.text;
      host.append(span);
      made.push(span);
    }
    // 先挂满再统一量：读集中在一起只触发一次布局。量完立刻藏起来，
    // 等下一帧投影算完再逐个放出来——700 个标签同时出现在原点会闪一下。
    const sizes = new Float32Array(entries.length * 2);
    made.forEach((span, index) => {
      sizes[index * 2] = span.offsetWidth || 72;
      sizes[index * 2 + 1] = span.offsetHeight || 14;
      span.style.display = "none";
    });
    sizesRef.current = sizes;
    placedRef.current = new Int32Array(entries.length * 2).fill(-9999);
    shownRef.current = new Uint8Array(entries.length);
    stampRef.current = null;
    invalidate(2);
  }, [entries, labelsRef, invalidate]);

  // 选中只换一个 class 和占位次序，不重建 DOM：点一颗星不该重排几百个标签。
  useEffect(() => {
    const host = labelsRef.current;
    if (host) {
      for (const node of Array.from(host.children)) {
        const span = node as HTMLElement;
        span.classList.toggle("is-selected", Boolean(selectedId) && span.dataset.id === selectedId);
      }
    }
    const list = entriesRef.current;
    let selectedAt = -1;
    if (selectedId) {
      for (let index = 0; index < list.length; index += 1) {
        if (list[index].id === selectedId) {
          selectedAt = index;
          break;
        }
      }
    }
    const order: number[] = [];
    if (selectedAt >= 0) order.push(selectedAt);
    for (let index = 0; index < list.length; index += 1) {
      if (index !== selectedAt) order.push(index);
    }
    orderRef.current = order;
    stampRef.current = null;
    invalidate(2);
  }, [entries, selectedId, labelsRef, invalidate]);

  const world = useMemo(() => new Vector3(), []);
  const projected = useMemo(() => new Vector3(), []);

  useFrame(() => {
    const host = labelsRef.current;
    const rotor = rotorRef.current;
    if (!host || !rotor) return;
    const rect = gl.domElement.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;

    rotor.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();

    // 只比必要的标量：自转角、相机位置与朝向、画布尺寸。
    // 都没变说明投影结果不变，标签不用重写 transform（相机动了才写）。
    const next: FrameStamp = {
      spin: rotor.rotation.y,
      px: camera.position.x,
      py: camera.position.y,
      pz: camera.position.z,
      qx: camera.quaternion.x,
      qy: camera.quaternion.y,
      qz: camera.quaternion.z,
      qw: camera.quaternion.w,
      width: rect.width,
      height: rect.height,
    };
    const previous = stampRef.current;
    if (
      previous &&
      previous.spin === next.spin &&
      previous.px === next.px &&
      previous.py === next.py &&
      previous.pz === next.pz &&
      previous.qx === next.qx &&
      previous.qy === next.qy &&
      previous.qz === next.qz &&
      previous.qw === next.qw &&
      previous.width === next.width &&
      previous.height === next.height
    ) {
      return;
    }
    stampRef.current = next;

    const list = entriesRef.current;
    const spans = host.children;
    const count = Math.min(spans.length, list.length);
    if (count === 0) return;
    const sizes = sizesRef.current;
    const placed = placedRef.current;
    const shown = shownRef.current;
    const order = orderRef.current;
    grid.begin(rect.width, rect.height, count);

    // 屏幕空间去重叠：按「选中 → 星核 / 大类 / 小类 / 对象」的次序占位，
    // 先到先得，后面撞上的标签先藏起来，转过角度分开后再自动出现。
    for (let at = 0; at < order.length; at += 1) {
      const index = order[at];
      if (index >= count) continue;
      const position = list[index].position;
      world.set(position[0], position[1], position[2]);
      world.applyMatrix4(rotor.matrixWorld);
      projected.copy(world).project(camera);

      let visible = projected.z >= -1 && projected.z <= 1;
      let x = 0;
      let y = 0;
      if (visible) {
        x = (projected.x * 0.5 + 0.5) * rect.width;
        y = (-projected.y * 0.5 + 0.5) * rect.height;
        // 屏幕外（留一点边）直接跳过，也不参与占位。
        visible = x >= -120 && x <= rect.width + 120 && y >= -24 && y <= rect.height + 24;
      }
      if (visible) {
        const halfWidth = (sizes[index * 2] || 72) / 2;
        const height = sizes[index * 2 + 1] || 14;
        const x1 = x - halfWidth - 2;
        const y1 = y - height * 1.5 - 2;
        const x2 = x + halfWidth + 2;
        const y2 = y - height * 0.5 + 2;
        visible = !grid.collides(x1, y1, x2, y2);
        if (visible) grid.add(x1, y1, x2, y2);
      }

      const span = spans[index] as HTMLElement;
      if (!visible) {
        if (shown[index] === 1) {
          span.style.display = "none";
          shown[index] = 0;
          placed[index * 2] = -9999;
        }
        continue;
      }
      if (shown[index] !== 1) {
        span.style.display = "block";
        shown[index] = 1;
      }
      const rx = Math.round(x);
      const ry = Math.round(y);
      if (placed[index * 2] !== rx || placed[index * 2 + 1] !== ry) {
        placed[index * 2] = rx;
        placed[index * 2 + 1] = ry;
        span.style.transform = `translate(${rx}px, ${ry}px) translate(-50%, -150%)`;
      }
    }
  });

  return null;
}

/* ------------------------------------------------------------------ *
 * 指针拾取（节点优先；单击选中 / 双击打开）
 * ------------------------------------------------------------------ */

type PickResult =
  | { readonly kind: "category" | "tag"; readonly key: string; readonly label: string }
  | { readonly kind: "object"; readonly id: string };

function setCursor(target: EventTarget | null, cursor: string): void {
  if (target instanceof HTMLElement) target.style.cursor = cursor;
}

function PointerBridge({
  layout,
  selectedId,
  rotorRef,
  onSelect,
  onOpen,
  onHover,
  onCategory,
  onTag,
}: {
  layout: ObjectGalaxyLayout;
  selectedId: string | null;
  rotorRef: RefObject<Group | null>;
  onSelect: (id: string | null) => void;
  onOpen: (id: string) => void;
  onHover: (id: string | null) => void;
  onCategory: (key: string) => void;
  onTag: (label: string) => void;
}) {
  const camera = useThree((state) => state.camera);
  const gl = useThree((state) => state.gl);
  const hoveredRef = useRef<string | null>(null);
  const downAtRef = useRef<{ x: number; y: number } | null>(null);
  const lastHoverAtRef = useRef(0);

  /** 节点拾取：世界坐标 → 屏幕，命中半径按小球屏幕半径放大，并给一个 px 下限。 */
  const pick = useCallback(
    (clientX: number, clientY: number): PickResult | null => {
      const rotor = rotorRef.current;
      if (!rotor) return null;
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return null;
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const tanHalfFov = Math.tan((FOV * Math.PI) / 360);
      const world = new Vector3();
      const projected = new Vector3();

      rotor.updateWorldMatrix(true, false);
      camera.updateMatrixWorld();

      const screen = (position: Vec3): { x: number; y: number; distance: number } | null => {
        world.set(position[0], position[1], position[2]);
        world.applyMatrix4(rotor.matrixWorld);
        projected.copy(world).project(camera);
        if (projected.z < -1 || projected.z > 1) return null;
        return {
          x: (projected.x * 0.5 + 0.5) * rect.width,
          y: (-projected.y * 0.5 + 0.5) * rect.height,
          distance: camera.position.distanceTo(world),
        };
      };

      const hitRadius = (worldRadius: number, distance: number): number => {
        const radiusPx = (worldRadius / Math.max(1, distance * tanHalfFov)) * (rect.height / 2);
        return Math.max(radiusPx * 1.6, NODE_HIT_PX);
      };

      // 先测大类 / 小类：节点比对象「胖」，命中时不再穿透到背后对象。
      // 用一个可变盒子承接闭包里的命中，避免 TS 对闭包赋值的窄化误判。
      const nodeHit: { result: PickResult | null; offset: number } = {
        result: null,
        offset: Number.POSITIVE_INFINITY,
      };

      const testNode = (position: Vec3, worldRadius: number, make: () => PickResult): void => {
        const point = screen(position);
        if (!point) return;
        const offset = Math.hypot(point.x - px, point.y - py);
        const radius = hitRadius(worldRadius, point.distance);
        if (offset <= radius && offset < nodeHit.offset) {
          nodeHit.offset = offset;
          nodeHit.result = make();
        }
      };

      for (const category of layout.categories) {
        // 未分类节点没有可用的筛选参数，点了只会落回同一个列表，干脆不参与拾取。
        if (category.key === UNCATEGORIZED_KEY) continue;
        testNode(category.position, CATEGORY_NODE_RADIUS, () => ({
          kind: "category",
          key: category.key,
          label: category.key,
        }));
      }
      for (const tag of layout.tags) {
        if (tag.categoryKey === UNCATEGORIZED_KEY) continue;
        testNode(tag.position, TAG_NODE_RADIUS, () => ({
          kind: "tag",
          key: tag.key,
          label: tag.label,
        }));
      }
      if (nodeHit.result) return nodeHit.result;

      let bestId: string | null = null;
      let bestOffset = Number.POSITIVE_INFINITY;

      for (let index = 0; index < layout.ids.length; index += 1) {
        const point = screen([
          layout.positions[index * 3],
          layout.positions[index * 3 + 1],
          layout.positions[index * 3 + 2],
        ]);
        if (!point) continue;
        // 先按屏幕距离粗筛，只有 28px 内的点才算投影半径；比全量算快一个量级。
        const coarse = Math.hypot(point.x - px, point.y - py);
        if (coarse > 28 || coarse >= bestOffset) continue;

        const radius =
          layout.radius[index] *
          layout.nodeScale[index] *
          NODE_SIZE_SCALE *
          (layout.ids[index] === selectedId ? SELECTED_SIZE_SCALE : 1);
        const radiusPx = (radius / Math.max(1, point.distance * tanHalfFov)) * (rect.height / 2);
        const objectHitRadius = Math.max(radiusPx * 1.9, 9);
        if (coarse <= objectHitRadius) {
          bestOffset = coarse;
          bestId = layout.ids[index];
        }
      }

      return bestId ? { kind: "object", id: bestId } : null;
    },
    [camera, gl, layout, selectedId, rotorRef],
  );

  useEffect(() => {
    const element = gl.domElement;

    const onPointerMove = (event: PointerEvent): void => {
      if (event.buttons !== 0) return;
      // 空格按住是平移模式：不做悬停拾取，光标停在「可拖走」的手形。
      if (isSpacePanHeld()) {
        setCursor(event.currentTarget, "grab");
        return;
      }
      const now = performance.now();
      if (now - lastHoverAtRef.current < 70) return;
      lastHoverAtRef.current = now;
      const hit = pick(event.clientX, event.clientY);
      const id = hit?.kind === "object" ? hit.id : null;
      setCursor(event.currentTarget, hit ? "pointer" : "grab");
      if (id === hoveredRef.current) return;
      hoveredRef.current = id;
      onHover(id);
    };
    const onPointerDown = (event: PointerEvent): void => {
      // 只有左键参与选中；右键是平移，中键是缩放。
      if (event.button !== 0) {
        downAtRef.current = null;
        return;
      }
      downAtRef.current = { x: event.clientX, y: event.clientY };
      setCursor(event.currentTarget, "grabbing");
    };
    const onClick = (event: MouseEvent): void => {
      setCursor(event.currentTarget, "grab");
      const downAt = downAtRef.current;
      if (!downAt) return;
      const moved = Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y);
      downAtRef.current = null;
      // 空格 + 左键是平移手势：松手时浏览器照样补一个 click，不能当成选中。
      if (isSpacePanHeld() || moved > 6) return;

      const hit = pick(event.clientX, event.clientY);
      if (hit?.kind === "category") {
        // 星核不响应点击；大类 / 小类只切筛选，不改对象选中。
        if (hit.key !== UNCATEGORIZED_KEY) onCategory(hit.key);
        return;
      }
      if (hit?.kind === "tag") {
        onTag(hit.label);
        return;
      }
      onSelect(hit?.kind === "object" ? hit.id : null);
    };
    const onDoubleClick = (event: MouseEvent): void => {
      if (isSpacePanHeld()) return;
      const hit = pick(event.clientX, event.clientY);
      if (hit?.kind === "object") onOpen(hit.id);
    };
    const onLeave = (event: PointerEvent): void => {
      hoveredRef.current = null;
      setCursor(event.currentTarget, "grab");
      onHover(null);
    };

    element.addEventListener("pointermove", onPointerMove);
    element.addEventListener("pointerdown", onPointerDown);
    element.addEventListener("pointerleave", onLeave);
    element.addEventListener("click", onClick);
    element.addEventListener("dblclick", onDoubleClick);
    return () => {
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointerleave", onLeave);
      element.removeEventListener("click", onClick);
      element.removeEventListener("dblclick", onDoubleClick);
    };
  }, [gl, pick, onSelect, onOpen, onHover, onCategory, onTag]);

  return null;
}

export default ObjectCanvas;
