/**
 * 作品星系的模型与布局（ADR-031，层级星图由 ADR-033 第 5 条取代）。
 *
 * 与图谱的 `GraphViewModel` / `graph-layout-3d` **互不相干**：那套模型承载的是
 * LightRAG 实体、hop 与力导向松弛，这里承载的是「我的对象」，语义是
 * **星核 → 大类（分类）→ 小类（标签）→ 对象** 的三层球壳（扇区定方位、纬度给纵深）。
 *
 * 纪律：
 * - 纯函数：无 IO、无 `Date`、无 `Math.random`、无 `performance`，不改入参；
 * - 确定性：同一组对象（同 id / 分类 / 标签 / 更新时间）必得逐字节相同的坐标与边；
 *   唯一随机源是 `hash01(key)`，排序按 (updatedAt↓, id↑) 与码点序；
 * - 半径只在这里算，渲染层只读 `radius`；
 * - 标签**唯一归属**：一个标签只挂到「它出现次数最多的那个大类」下，
 *   次数相同按分类 code 码点序，因此小类不会重复长在多棵大类枝上。
 */

import type { BusinessObject, Library, ObjectType, ValueLevel, WorkStatus } from "@/domain/objects";

/** 星系一次最多取多少条。服务端按同一常量裁查询。 */
export const GALAXY_LIMIT = 2000;

/**
 * 对象数超过这个值进入 LOD：只画「星核 → 大类 → 小类」骨架，
 * 对象级叶边只画选中 / 悬停的那一条（ADR-033 第 5 条）。
 */
export const GALAXY_LOD_THRESHOLD = 600;

/** 未分类对象挂的「大类」键。分类 code 至少 2 位，空串不会与真实 code 撞。 */
export const UNCATEGORIZED_KEY = "";

/**
 * 送进浏览器的轻量投影：只有画点、上色、写标签与按分类分组用得到的字段。
 * `description`、正文快照、评估明细一律留在服务端。
 */
export interface GalaxyObject {
  readonly id: string;
  readonly title: string;
  readonly type: ObjectType;
  readonly library: Library;
  readonly status: WorkStatus | null;
  /** 分类 code；null = 未分类。 */
  readonly category: string | null;
  readonly valueLevel: ValueLevel | null;
  readonly tags: readonly string[];
  readonly updatedAt: string;
}

export function toGalaxyObjects(objects: readonly BusinessObject[]): GalaxyObject[] {
  return objects.map((object) => ({
    id: object.id,
    title: object.title,
    type: object.type,
    library: object.library,
    status: object.status,
    category: object.category,
    valueLevel: object.valueLevel,
    tags: object.tags,
    updatedAt: object.updatedAt,
  }));
}

/* ------------------------------------------------------------------ *
 * 布局
 * ------------------------------------------------------------------ */

export type Vec3 = readonly [number, number, number];

/** 星核：一圈暖光的中心，不响应点击。 */
export interface ObjectGalaxyHub {
  readonly position: Vec3;
  /** 视觉半径（世界单位），渲染层照此画发光球。 */
  readonly radius: number;
}

/** 大类节点：分类词表的一级分类；`key === UNCATEGORIZED_KEY` 表示「未分类」。 */
export interface ObjectGalaxyCategoryNode {
  readonly key: string;
  readonly position: Vec3;
  /** 挂在这个大类下的对象数（含全部小类与未打标签的）。 */
  readonly count: number;
  /** 这个大类下的小类数。 */
  readonly tagCount: number;
}

/** 小类节点：标签词表的一项，只挂在一个大类下。 */
export interface ObjectGalaxyTagNode {
  /** 归一化标签键（小写），同键只出现一次。 */
  readonly key: string;
  /** 展示写法：取首次出现的原文。 */
  readonly label: string;
  /** 所属大类：分类 code 或 `UNCATEGORIZED_KEY`。 */
  readonly categoryKey: string;
  readonly position: Vec3;
  /** 挂在这个小类下的对象数。 */
  readonly count: number;
}

export interface ObjectGalaxyLayout {
  /** 长度 = ids.length × 3，xyz 交错。 */
  readonly positions: Float32Array;
  /** 每点世界半径（含成熟度差异），渲染层只乘视觉系数。 */
  readonly radius: Float32Array;
  /**
   * 每点的尺寸系数（1 = 原样）。只对稠密星团小于 1：587 个成员挤在一个锥体里时，
   * 每个点仍按成熟度画成 19px 的光球会糊成一块亮斑；按成员数收缩后，
   * 投影间距与点的直径落在同一量级，肉眼能数清。渲染层乘在 `radius` 之后。
   */
  readonly nodeScale: Float32Array;
  readonly ids: readonly string[];
  readonly indexById: ReadonlyMap<string, number>;
  readonly bounds: {
    readonly center: Vec3;
    readonly radius: number;
  };
  readonly hub: ObjectGalaxyHub;
  readonly categories: readonly ObjectGalaxyCategoryNode[];
  readonly tags: readonly ObjectGalaxyTagNode[];
  /** 骨架边（星核→大类、大类→小类）：每边 6 个 float，两两成段。 */
  readonly skeletonPositions: Float32Array;
  /** 叶边（对象→小类 / 对象→大类）：每边 6 个 float。 */
  readonly leafPositions: Float32Array;
  /** 每条叶边对应对象的布局下标，LOD 时按选中 / 悬停筛出子集。 */
  readonly leafObjectIndex: Int32Array;
  /** 每条叶边的目标类型：0 = 大类，1 = 小类。 */
  readonly leafTargetKind: Uint8Array;
  /** 每条叶边的目标在 `categories` / `tags` 里的下标。 */
  readonly leafTargetIndex: Int32Array;
}

/** 三层球壳的半径（世界单位，与 /graph 的 85–340 同一量级，相机按包围球取景）。 */
const CATEGORY_RING = 118;
const TAG_RING = 206;
/** 未打标签的对象直接挂大类，落在看得到分类、又在标签壳以内的环带。 */
const UNTAGGED_INNER = 152;
const UNTAGGED_OUTER = 192;

/**
 * 有标签的对象：从小类向外张开的**圆锥扇体**，而不是一颗球、也不是一张薄盘。
 * 顶点在星团中心（沿小类方位再外推 `GAP + R`），往「离星核」的方向张开：
 * 局部三轴 `out`（径向外，锥轴）/ `side`（绕 y 的切向，扇体横向）/ `up`（锥体仰角方向）。
 * 半径随成员数亚线性增长（N^0.45，介于 ∛N 与 √N 之间），并封顶：
 * ∛N 时 587 个成员只有 56，点挤成一块亮斑；N^0.45 给出约 104，间距翻了一倍，
 * 又不会胀到相邻扇区（外缘离原点仍 < 450，包围球 < 480）。
 */
const OBJECT_CLUSTER_GAP = 26;
const OBJECT_CLUSTER_BASE = 12;
const OBJECT_CLUSTER_GROWTH = 5.2;
const OBJECT_CLUSTER_EXPONENT = 0.45;
const OBJECT_CLUSTER_MAX = 104;
/**
 * 扇体在 `out`–`side` 平面内的张角：124°。小于 110° 像一条粗弧，大于 140° 会
 * 回头蹭到星核与相邻分支；124° 时外缘横向展开约 1.5R，一眼能认出是「打开的扇子」。
 */
export const OBJECT_CLUSTER_FAN_ANGLE = (124 / 180) * Math.PI;
/**
 * 扇体沿 `up` 的半仰角 Φ = 31°——**体积就是这一条给的**。
 * 外缘半厚 = R·sinΦ ≈ 0.51R，与横向展开同一量级，侧看是实心锥体而不是布片；
 * Φ 小于 28° 又退回扁盘，大于 36° 锥体上下两头会顶到相邻扇区。
 */
export const OBJECT_CLUSTER_FAN_ELEVATION = (31 / 180) * Math.PI;
/**
 * 扇体绕 `out` 轴的倾斜：18°。默认机位是 [0,190,630]（俯角约 17°），
 * 锥轴转开一点后扇骨不正对镜头，明暗两面都能看出层次。
 */
export const OBJECT_CLUSTER_FAN_TILT = (18 / 180) * Math.PI;
/** 顶点空腔：0.16R。不让几百个点全挤在锥尖上。 */
export const OBJECT_CLUSTER_APEX_RADIUS = 0.16;
/**
 * 两条低差异步长：θ 走黄金比例（0.618…），仰角 φ 走 R2 序列（0.7548…）。
 * 半径另走 order 分层，三者互相错开，点才不会排成螺旋线或贴在几层圆环上。
 */
const FAN_ANGLE_STRIDE = (Math.sqrt(5) - 1) / 2;
const FAN_ELEVATION_STRIDE = Math.sqrt(2) - 1;

/**
 * 三轴展开：每一层都在自己的球壳上，纬度（相对赤道面的 sin 值）逐层放开。
 * 方位角负责「扇区不跳位」（筛选到单个大类时它仍在词表给的角度上），
 * 纬度负责纵深：大类最收敛（仍能看出是一个壳层），小类跟着大类再散一点，
 * 对象在小类周围散成一团。数值按「看得见体积、又不让标签压在一起」取。
 */
const CATEGORY_TILT = 0.3;
const TAG_TILT = 0.34;
const TAG_LEAN = 0.75;
const UNTAGGED_TILT = 0.3;
/**
 * 纬度上限（sin）：再大就成了竖着的柱面，标签会挤在上下两头。
 * 取值略高于三层实际能到的最远纬度，因此正常数据不会被夹住、
 * 在南北极堆出一圈点；它只是防极端输入的保险丝。
 */
const MAX_LATITUDE = 0.62;

/** 星核球的视觉半径。 */
const HUB_RADIUS = 9;

/** 每个大类占的扇区利用率；余下角度留作大类之间的空隙。 */
const SECTOR_FILL = 0.8;

const TWO_PI = Math.PI * 2;

/** 成熟度 → 世界半径。作品看阶段，资产看价值等级。 */
const WORK_RADIUS: Readonly<Record<WorkStatus, number>> = {
  draft: 2.4,
  finished: 3.0,
  published: 3.6,
  practiced: 4.3,
};
const ASSET_RADIUS: Readonly<Record<ValueLevel, number>> = { S: 4.3, A: 3.4, B: 2.6, C: 2.1 };
/** 资产还没定级（外库待复核 / 未评分）。 */
const UNSET_ASSET_RADIUS = 1.9;

export function maturityRadius(object: GalaxyObject): number {
  if (object.type === "work") return WORK_RADIUS[object.status ?? "draft"];
  return object.valueLevel ? ASSET_RADIUS[object.valueLevel] : UNSET_ASSET_RADIUS;
}

/** FNV-1a（32 位）→ [0,1)。只作为打散用的确定性随机源。 */
function hash01(id: string, salt = 0): number {
  let hash = 0x811c9dc5 ^ salt;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 4294967296;
}

/** 取小数部分到 [0,1)，负数也能落回正区间。 */
function frac(value: number): number {
  return value - Math.floor(value);
}

function codepointCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareGalaxyObjects(a: GalaxyObject, b: GalaxyObject): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return codepointCompare(a.id, b.id);
}

/** 标签归一化：与词表同一套口径（NFKC、压空白、小写），只用于分组。 */
function normalizeTagKey(label: string): string {
  return label.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

interface TagStat {
  /** 展示写法：首次出现（按排序后的对象顺序）的原文。 */
  label: string;
  /** 分类 code → 出现次数。 */
  byCategory: Map<string, number>;
  total: number;
}

/**
 * 球面定位：方位角 + 纬度（相对赤道面的 sin 值）→ 半径 `radius` 的球面上的点。
 * 纬度直接用 sin 值而不是角度：水平半径 `sqrt(1 - lift²)` 是闭式的，
 * 不用反三角求角度再转回来，同输入得到逐字节相同的坐标。
 */
function spherical(angle: number, latitude: number, radius: number): Vec3 {
  const lift = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude));
  const planar = Math.sqrt(Math.max(0, 1 - lift * lift));
  return [Math.cos(angle) * radius * planar, lift * radius, Math.sin(angle) * radius * planar];
}

function clampLatitude(latitude: number): number {
  return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude));
}
/** 纬度带换算成「|y| 最多是水平半径的几倍」：0.62 / √(1 − 0.62²) = 0.79。 */
const LATITUDE_LIFT = MAX_LATITUDE / Math.sqrt(1 - MAX_LATITUDE * MAX_LATITUDE);

/**
 * 纬度带的保险丝：星团点如果越过 `MAX_LATITUDE`，就沿「顶点 → 点」这条射线
 * 把它往回收，而不是直接把 y 削平——削 y 会在锥体顶面切出一层平盖，
 * 体积立刻退化成被拍扁的布片。往回收只让极端纬度上的星团略短一点，形状还是锥体。
 * 24 步定长二分，同输入逐字节相同；正常数据（小类纬度 ≤ 0.565）根本走不到这里。
 */
function fitToLatitudeBand(center: Vec3, offset: Vec3): Vec3 {
  const inside = (scale: number): boolean => {
    const y = center[1] + offset[1] * scale;
    const planar = Math.hypot(center[0] + offset[0] * scale, center[2] + offset[2] * scale);
    return Math.abs(y) <= LATITUDE_LIFT * planar;
  };
  if (inside(1)) {
    return [center[0] + offset[0], center[1] + offset[1], center[2] + offset[2]];
  }
  let low = 0;
  let high = 1;
  for (let step = 0; step < 24; step += 1) {
    const mid = (low + high) / 2;
    if (inside(mid)) low = mid;
    else high = mid;
  }
  return [center[0] + offset[0] * low, center[1] + offset[1] * low, center[2] + offset[2] * low];
}

/**
 * 星团半径：N^0.45 的亚线性增长 + 上限。
 * 1–3 个成员时 17–20，200 个约 68，587 个约 104（到顶是 1000 个的 104）。
 */
function objectClusterRadius(memberCount: number): number {
  return Math.min(
    OBJECT_CLUSTER_MAX,
    OBJECT_CLUSTER_BASE +
      OBJECT_CLUSTER_GROWTH * Math.pow(memberCount, OBJECT_CLUSTER_EXPONENT),
  );
}

/**
 * 稠密星团的成员点尺寸系数：成员数超过 24 之后按 N^-0.45 收缩，最低 0.7。
 *
 * 为什么不是只放大星团：整个星系在 1440 宽的画布上只占几百像素，点的世界半径
 * 却由成熟度固定。587 个光球挤在一个锥体里，投影间距中位只有 2px，整团糊成亮斑。
 * 星团半径按 N^0.45 放大后间距拉开，再按下式收缩成员点。下限取 0.7 是量出来的：
 * 渲染层的点直径就是 `radius × nodeScale × NODE_SIZE_SCALE` 个世界单位，
 * 1440 默认视图里 0.2 只剩约 1px、0.4 约 2px（截图连通域实测 1.95px），
 * 都是看不清也点不中的灰雾；0.7 约 3.5 CSS px，滚轮推到 2.9 倍时约 10px。
 */
export const OBJECT_CLUSTER_DENSE_REFERENCE = 24;
export const OBJECT_CLUSTER_NODE_MIN = 0.7;
const DENSE_CLUSTER_EXPONENT = 0.45;

export function clusterNodeScale(memberCount: number): number {
  if (memberCount <= OBJECT_CLUSTER_DENSE_REFERENCE) return 1;
  return Math.max(
    OBJECT_CLUSTER_NODE_MIN,
    Math.pow(OBJECT_CLUSTER_DENSE_REFERENCE / memberCount, DENSE_CLUSTER_EXPONENT),
  );
}

/**
 * 星团的局部坐标系（供布局与测试共用；纯函数，同入参同输出）。
 *
 * - `out`：星核 → 小类节点的单位方向（即径向，也是锥轴）。扇体**只往这一侧张开**，
 *   顶点在小类外侧 `GAP + R` 处，因此扇体永远不会回头朝星核或相邻分支展开；
 * - `side`：`out` 的水平切向（`up × out`，绕 y 轴），扇体的横向展开方向；
 * - `up`：锥体的仰角方向 = 倾斜后的 `side × out`，成员沿它上下张开 ±Φ。
 *   绕 `out` 倾斜 `OBJECT_CLUSTER_FAN_TILT` 后，`side` 带上竖直分量，扇骨不叠成一条。
 */
export interface ObjectClusterFrame {
  /** 扇面顶点（星团中心）的世界坐标。 */
  readonly center: Vec3;
  readonly out: Vec3;
  readonly side: Vec3;
  readonly up: Vec3;
  /** 扇体外缘半径 R（世界单位）。 */
  readonly radius: number;
  /** 平面内的张角 A（弧度）。 */
  readonly angle: number;
}

export function objectClusterFrame(tagPosition: Vec3, memberCount: number): ObjectClusterFrame {
  const radius = objectClusterRadius(memberCount);
  const [px, py, pz] = tagPosition;
  const tagDistance = Math.hypot(px, py, pz);
  // 理论上传进来的一定是小类节点（离原点几十个世界单位），兜底只为不产生 NaN。
  const out: Vec3 =
    tagDistance > 1e-6 ? [px / tagDistance, py / tagDistance, pz / tagDistance] : [0, 0, 1];
  const center: Vec3 = [
    out[0] * (tagDistance + OBJECT_CLUSTER_GAP + radius),
    out[1] * (tagDistance + OBJECT_CLUSTER_GAP + radius),
    out[2] * (tagDistance + OBJECT_CLUSTER_GAP + radius),
  ];

  // 水平切向：`up(0,1,0) × out` 再归一化；out 竖直时（病态输入）退回 +x。
  const sideLength = Math.hypot(out[2], out[0]);
  const sideFlat: Vec3 =
    sideLength > 1e-6 ? [-out[2] / sideLength, 0, out[0] / sideLength] : [1, 0, 0];
  // 锥体仰角方向（未倾斜）= side × out：与 out 垂直、大致朝上。
  const up0: Vec3 = [
    sideFlat[1] * out[2] - sideFlat[2] * out[1],
    sideFlat[2] * out[0] - sideFlat[0] * out[2],
    sideFlat[0] * out[1] - sideFlat[1] * out[0],
  ];

  const cosTilt = Math.cos(OBJECT_CLUSTER_FAN_TILT);
  const sinTilt = Math.sin(OBJECT_CLUSTER_FAN_TILT);
  // 绕 out 轴转 tilt：(side, up) 平面内旋转，out 不变。
  const side: Vec3 = [
    sideFlat[0] * cosTilt + up0[0] * sinTilt,
    sideFlat[1] * cosTilt + up0[1] * sinTilt,
    sideFlat[2] * cosTilt + up0[2] * sinTilt,
  ];
  const up: Vec3 = [
    up0[0] * cosTilt - sideFlat[0] * sinTilt,
    up0[1] * cosTilt - sideFlat[1] * sinTilt,
    up0[2] * cosTilt - sideFlat[2] * sinTilt,
  ];

  return { center, out, side, up, radius, angle: OBJECT_CLUSTER_FAN_ANGLE };
}

function emptyLayout(): ObjectGalaxyLayout {
  return {
    positions: new Float32Array(0),
    radius: new Float32Array(0),
    nodeScale: new Float32Array(0),
    ids: [],
    indexById: new Map(),
    bounds: { center: [0, 0, 0], radius: 1 },
    hub: { position: [0, 0, 0], radius: HUB_RADIUS },
    categories: [],
    tags: [],
    skeletonPositions: new Float32Array(0),
    leafPositions: new Float32Array(0),
    leafObjectIndex: new Int32Array(0),
    leafTargetKind: new Uint8Array(0),
    leafTargetIndex: new Int32Array(0),
  };
}

export interface ObjectGalaxyLayoutOptions {
  /**
   * 全部启用的大类 code（词表顺序）。用来固定每个大类占的扇区角度，
   * 这样筛选到单个大类时它仍留在原位，不会整盘重排。
   */
  readonly categoryOrder?: readonly string[];
}

/**
 * 确定性层级星图。
 *
 * - 星核在原点；大类按 code 码点序分扇区，落在第一层球壳；
 * - 小类只归一个类：先统计「标签 × 分类」的出现次数，取次数最多者为归属
 *   （并列时分类 code 码点序在前者胜出）；
 * - 对象：有标签的围绕所属小类张开成一个**圆锥扇体**（顶点在小类外侧、沿径向外推，
 *   平面张角 124°、仰角 ±31°，外缘半厚 ≈ 0.51R），小类是它的父节点；
 *   成员多的星团半径按 N^0.45 放大、点尺寸按 N^-0.55 收缩（`nodeScale`），
 *   几百个成员挤在一起时仍能数清一颗颗；
 *   无标签的直连所属大类，落在标签壳以内的独立子扇区；
 * - 纵深化：每层在「扇区方位角」之外再取一个纬度，大类以赤道面为中心小幅起伏，
 *   小类绕着所属大类的纬度再散，对象扇体再跟着小类的方位向外铺开——三层叠成一个
 *   有体积的球壳星系，而不是一张薄盘。纬度只由 `hash01` 决定，确定性不变。
 */
export function layoutObjectGalaxy(
  objects: readonly GalaxyObject[],
  options: ObjectGalaxyLayoutOptions = {},
): ObjectGalaxyLayout {
  const ordered = [...objects].sort(compareGalaxyObjects);
  const count = ordered.length;
  if (count === 0) return emptyLayout();

  const ids: string[] = new Array(count);
  const positions = new Float32Array(count * 3);
  const radius = new Float32Array(count);
  // 默认 1（不缩）；只有挂在小类下的稠密星团会按成员数改成更小的系数。
  const nodeScale = new Float32Array(count).fill(1);
  const indexById = new Map<string, number>();

  /* 1) 分类分组：组内保持「新→旧」，组间按 code 码点序。 */
  const membersByCategory = new Map<string, number[]>();
  ordered.forEach((object, index) => {
    ids[index] = object.id;
    indexById.set(object.id, index);
    radius[index] = maturityRadius(object);
    const key = object.category ?? UNCATEGORIZED_KEY;
    const bucket = membersByCategory.get(key);
    if (bucket) bucket.push(index);
    else membersByCategory.set(key, [index]);
  });
  const categoryKeys = [...membersByCategory.keys()].sort(codepointCompare);
  // 扇区按「全部启用的大类」排，不按当前筛选结果：否则点开一个大类后，
  // 剩余唯一的大类会跑到 0°，整盘重排，看起来像节点跳了位置。
  const sectorKeys: string[] = [];
  for (const key of options.categoryOrder ?? []) {
    if (!sectorKeys.includes(key)) sectorKeys.push(key);
  }
  for (const key of categoryKeys) {
    if (!sectorKeys.includes(key)) sectorKeys.push(key);
  }

  /* 2) 标签统计：标签 × 分类的出现次数。 */
  const tagStats = new Map<string, TagStat>();
  for (const object of ordered) {
    const categoryKey = object.category ?? UNCATEGORIZED_KEY;
    const seen = new Set<string>();
    for (const raw of object.tags) {
      const key = normalizeTagKey(raw);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let stat = tagStats.get(key);
      if (!stat) {
        stat = { label: raw.trim(), byCategory: new Map(), total: 0 };
        tagStats.set(key, stat);
      }
      stat.byCategory.set(categoryKey, (stat.byCategory.get(categoryKey) ?? 0) + 1);
      stat.total += 1;
    }
  }

  /* 3) 唯一归属：次数最多者；并列按分类 code 码点序。 */
  const ownerByTag = new Map<string, string>();
  const tagsByCategory = new Map<string, string[]>();
  for (const key of [...tagStats.keys()].sort(codepointCompare)) {
    const stat = tagStats.get(key);
    if (!stat) continue;
    let owner = UNCATEGORIZED_KEY;
    let best = -1;
    for (const [categoryKey, hits] of stat.byCategory) {
      if (hits > best || (hits === best && codepointCompare(categoryKey, owner) < 0)) {
        best = hits;
        owner = categoryKey;
      }
    }
    ownerByTag.set(key, owner);
    const bucket = tagsByCategory.get(owner);
    if (bucket) bucket.push(key);
    else tagsByCategory.set(owner, [key]);
  }

  /* 4) 对象的父节点：只在「自己大类下」的小类里挑，取全局出现最多者，
        并列按标签键码点序；一个都没有就直连大类。 */
  const parentKey = new Array<string | null>(count);
  ordered.forEach((object, index) => {
    const categoryKey = object.category ?? UNCATEGORIZED_KEY;
    let chosen: string | null = null;
    let chosenTotal = -1;
    for (const raw of object.tags) {
      const key = normalizeTagKey(raw);
      if (!key || ownerByTag.get(key) !== categoryKey) continue;
      const total = tagStats.get(key)?.total ?? 0;
      if (
        total > chosenTotal ||
        (total === chosenTotal && chosen !== null && codepointCompare(key, chosen) < 0)
      ) {
        chosen = key;
        chosenTotal = total;
      }
    }
    parentKey[index] = chosen;
  });

  /* 5) 几何：大类 → 子扇区（未打标签的对象占一格，其余给小类）。 */
  const categories: ObjectGalaxyCategoryNode[] = [];
  const tags: ObjectGalaxyTagNode[] = [];
  const tagIndexByKey = new Map<string, number>();
  const categoryIndexByKey = new Map<string, number>();
  const sectorCount = sectorKeys.length;
  const sectorWidth = (TWO_PI / sectorCount) * SECTOR_FILL;
  const sectorStep = TWO_PI / sectorCount;

  let maxExtent = 0;
  // 包围球按三维距离记：体积化之后 y 也是实打实的一维，只看水平半径会把上下裁掉。
  const trackExtent = (x: number, y: number, z: number): void => {
    const extent = Math.hypot(x, y, z);
    if (extent > maxExtent) maxExtent = extent;
  };

  sectorKeys.forEach((categoryKey, sectorIndex) => {
    const members = membersByCategory.get(categoryKey);
    // 词表里有、当前筛选结果里没有的大类：只占角度，不画节点。
    if (!members) return;
    const tagKeys = [...(tagsByCategory.get(categoryKey) ?? [])].sort(codepointCompare);
    const untagged = members.filter((index) => parentKey[index] === null);

    const start = sectorIndex * sectorStep + (sectorStep - sectorWidth) / 2;
    const categoryAngle = start + sectorWidth / 2;
    const categoryLatitude =
      (hash01(categoryKey || "\u0000uncategorized", 41) - 0.5) * 2 * CATEGORY_TILT;
    const categoryPosition = spherical(categoryAngle, categoryLatitude, CATEGORY_RING);
    trackExtent(categoryPosition[0], categoryPosition[1], categoryPosition[2]);

    categoryIndexByKey.set(categoryKey, categories.length);
    categories.push({
      key: categoryKey,
      position: categoryPosition,
      count: members.length,
      tagCount: tagKeys.length,
    });

    const slots = tagKeys.length + (untagged.length > 0 ? 1 : 0);
    const slotWidth = slots > 0 ? sectorWidth / slots : sectorWidth;

    // 未打标签的对象：独占第一格，落在标签壳以内的环带，纬度跟着大类再散一点。
    if (untagged.length > 0) {
      const slotStart = start;
      untagged.forEach((objectIndex, order) => {
        const object = ordered[objectIndex];
        const share = (order + 0.5) / untagged.length;
        const angle =
          slotStart + slotWidth * (0.12 + 0.76 * share) + (hash01(object.id, 7) - 0.5) * 0.05;
        const radial =
          UNTAGGED_INNER + (UNTAGGED_OUTER - UNTAGGED_INNER) * Math.sqrt((order + 0.5) / untagged.length);
        const latitude =
          categoryLatitude * 0.8 + (hash01(object.id, 29) - 0.5) * 2 * UNTAGGED_TILT;
        const [x, y, z] = spherical(angle, latitude, radial);
        positions[objectIndex * 3] = x;
        positions[objectIndex * 3 + 1] = y;
        positions[objectIndex * 3 + 2] = z;
        trackExtent(x, y, z);
      });
    }

    const tagOffset = untagged.length > 0 ? 1 : 0;
    tagKeys.forEach((tagKey, tagOrder) => {
      const stat = tagStats.get(tagKey);
      if (!stat) return;
      const slotCenter = start + slotWidth * (tagOffset + tagOrder + 0.5);
      // 小类绕着所属大类的纬度散：离大类不远，但整圈有厚度。
      const latitude = clampLatitude(
        categoryLatitude * TAG_LEAN + (hash01(tagKey, 43) - 0.5) * 2 * TAG_TILT,
      );
      const tagRadius = TAG_RING + (hash01(tagKey, 47) - 0.5) * 12;
      const tagPosition = spherical(slotCenter, latitude, tagRadius);
      trackExtent(tagPosition[0], tagPosition[1], tagPosition[2]);

      tagIndexByKey.set(tagKey, tags.length);
      tags.push({
        key: tagKey,
        label: stat.label,
        categoryKey,
        position: tagPosition,
        // 计数在下一遍统一写回，这里先占位。
        count: 0,
      });
    });
  });

  // 小类计数在第二遍写回（避免上面闭包里改 readonly 结构时手滑）。
  const tagCounts = new Map<string, number>();
  for (let index = 0; index < count; index += 1) {
    const parent = parentKey[index];
    if (parent) tagCounts.set(parent, (tagCounts.get(parent) ?? 0) + 1);
  }
  const resolvedTags: ObjectGalaxyTagNode[] = tags.map((tag) => ({
    ...tag,
    count: tagCounts.get(tag.key) ?? 0,
  }));

  // 第二遍：给有标签的对象定位（它们围绕所属小类散开）。
  const byTag = new Map<string, number[]>();
  for (let index = 0; index < count; index += 1) {
    const parent = parentKey[index];
    if (!parent) continue;
    const bucket = byTag.get(parent);
    if (bucket) bucket.push(index);
    else byTag.set(parent, [index]);
  }

  for (const tag of resolvedTags) {
    const members = byTag.get(tag.key) ?? [];
    if (members.length === 0) continue;
    // 扇面顶点在小类外侧 GAP + R 处、out 指向远离星核的一侧：
    // 「星核 < 大类 < 小类 < 对象」的读数不倒挂，扇面也不会回头蹭到相邻分支。
    const frame = objectClusterFrame(tag.position, members.length);
    // 同一个星团共用一个尺寸系数：成员数越多，点越小，免得糊成亮斑。
    const memberScale = clusterNodeScale(members.length);
    members.forEach((objectIndex, order) => {
      const object = ordered[objectIndex];
      // 圆锥扇体（球坐标，顶点在 frame.center）：
      // - 半径 r = R·√u，u 在 (0,1) 上**分层**铺满（order 分层 + hash 抖动 ±0.42/n），
      //   再抬到 0.16R 的顶点空腔之外 ⇒ 按体积均匀，锥尖不挤成一点、外缘铺开。
      //   不能只拿 hash01(id) 当 u：FNV-1a 对 `batch-0000` 这类只差末尾的 id
      //   取值偏斜（实测中位数 0.68），扇体只剩半边。
      // - 方位 θ 走黄金比例低差异序列，铺满 [-A/2, +A/2] 且关于 out 对称。
      // - 仰角 φ 走 R2 序列，铺满 [-Φ, +Φ]：这一维才是体积，φ 与 r 一起
      //   给出「外缘半厚 ≈ R·sinΦ」的实心锥体，侧看不是布片。
      const u = Math.min(
        0.999,
        Math.max(
          0.001,
          (order + 0.5 + (hash01(object.id, 71) - 0.5) * 0.85) / members.length,
        ),
      );
      const apex = OBJECT_CLUSTER_APEX_RADIUS;
      const radius = frame.radius * Math.sqrt(apex * apex + (1 - apex * apex) * u);
      const thetaFraction = frac(order * FAN_ANGLE_STRIDE + hash01(object.id, 61) * 0.37);
      const theta = (thetaFraction - 0.5) * frame.angle;
      const elevationFraction = frac(
        order * FAN_ELEVATION_STRIDE + hash01(object.id, 67) * 0.41,
      );
      const elevation = (elevationFraction * 2 - 1) * OBJECT_CLUSTER_FAN_ELEVATION;
      const ring = Math.cos(elevation) * radius;
      const along = Math.cos(theta) * ring;
      const across = Math.sin(theta) * ring;
      const lift = Math.sin(elevation) * radius;
      const [x, y, z] = fitToLatitudeBand(frame.center, [
        frame.out[0] * along + frame.side[0] * across + frame.up[0] * lift,
        frame.out[1] * along + frame.side[1] * across + frame.up[1] * lift,
        frame.out[2] * along + frame.side[2] * across + frame.up[2] * lift,
      ]);
      positions[objectIndex * 3] = x;
      positions[objectIndex * 3 + 1] = y;
      positions[objectIndex * 3 + 2] = z;
      nodeScale[objectIndex] = memberScale;
      trackExtent(x, y, z);
    });
  }

  /* 6) 边：骨架（星核→大类、大类→小类）+ 叶边（对象→父节点）。 */
  const skeleton = new Float32Array((categories.length + resolvedTags.length) * 6);
  let cursor = 0;
  const hubPosition = (): Vec3 => [0, 0, 0];
  const writeSegment = (target: Float32Array, at: number, from: Vec3, to: Vec3): number => {
    target[at] = from[0];
    target[at + 1] = from[1];
    target[at + 2] = from[2];
    target[at + 3] = to[0];
    target[at + 4] = to[1];
    target[at + 5] = to[2];
    return at + 6;
  };

  for (const category of categories) {
    cursor = writeSegment(skeleton, cursor, hubPosition(), category.position);
  }
  for (const tag of resolvedTags) {
    const parent = categories[categoryIndexByKey.get(tag.categoryKey) ?? 0];
    cursor = writeSegment(skeleton, cursor, parent?.position ?? hubPosition(), tag.position);
  }

  const leafPositions = new Float32Array(count * 6);
  const leafObjectIndex = new Int32Array(count);
  const leafTargetKind = new Uint8Array(count);
  const leafTargetIndex = new Int32Array(count);

  for (let index = 0; index < count; index += 1) {
    const from: Vec3 = [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]];
    const parent = parentKey[index];
    const tagIndex = parent ? tagIndexByKey.get(parent) : undefined;
    const categoryKey = ordered[index].category ?? UNCATEGORIZED_KEY;
    const categoryIndex = categoryIndexByKey.get(categoryKey) ?? 0;
    const target: Vec3 =
      tagIndex === undefined
        ? categories[categoryIndex]?.position ?? [0, 0, 0]
        : resolvedTags[tagIndex].position;

    writeSegment(leafPositions, index * 6, from, target);
    leafObjectIndex[index] = index;
    leafTargetKind[index] = tagIndex === undefined ? 0 : 1;
    leafTargetIndex[index] = tagIndex ?? categoryIndex;
  }

  return {
    positions,
    radius,
    nodeScale,
    ids,
    indexById,
    bounds: { center: [0, 0, 0], radius: maxExtent + 28 },
    hub: { position: [0, 0, 0], radius: HUB_RADIUS },
    categories,
    tags: resolvedTags,
    skeletonPositions: skeleton,
    leafPositions,
    leafObjectIndex,
    leafTargetKind,
    leafTargetIndex,
  };
}

/* ------------------------------------------------------------------ *
 * 交互辅助
 * ------------------------------------------------------------------ */

/**
 * 常驻标签的候选：先按成熟度，再按新旧，最多 `limit` 个。
 * 星系里有几百个点时，只有少数标签能读；其余的靠悬停与选中。
 */
export function featuredIds(objects: readonly GalaxyObject[], limit: number): string[] {
  return [...objects]
    .sort((a, b) => maturityRadius(b) - maturityRadius(a) || compareGalaxyObjects(a, b))
    .slice(0, limit)
    .map((object) => object.id);
}
