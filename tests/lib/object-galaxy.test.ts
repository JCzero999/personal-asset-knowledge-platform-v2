import { describe, expect, it } from "vitest";

import {
  clusterNodeScale,
  featuredIds,
  GALAXY_LOD_THRESHOLD,
  layoutObjectGalaxy,
  maturityRadius,
  OBJECT_CLUSTER_APEX_RADIUS,
  OBJECT_CLUSTER_FAN_ANGLE,
  OBJECT_CLUSTER_FAN_ELEVATION,
  OBJECT_CLUSTER_NODE_MIN,
  objectClusterFrame,
  toGalaxyObjects,
  UNCATEGORIZED_KEY,
  type GalaxyObject,
} from "@/lib/object-galaxy";
import type { BusinessObject } from "@/domain/objects";

function object(patch: Partial<GalaxyObject> & { id: string }): GalaxyObject {
  return {
    id: patch.id,
    title: patch.title ?? patch.id,
    type: patch.type ?? "asset",
    library: patch.library ?? "external",
    status: patch.status ?? null,
    category: patch.category ?? null,
    valueLevel: patch.valueLevel ?? null,
    tags: patch.tags ?? [],
    updatedAt: patch.updatedAt ?? "2026-11-01T00:00:00.000Z",
  };
}

function radial(layout: ReturnType<typeof layoutObjectGalaxy>, index: number): number {
  return Math.hypot(layout.positions[index * 3], layout.positions[index * 3 + 2]);
}

/** 三维距离：体积化之后半径按三轴算，只看水平投影会把纵深漏掉。 */
function distance3(layout: ReturnType<typeof layoutObjectGalaxy>, index: number): number {
  return Math.hypot(
    layout.positions[index * 3],
    layout.positions[index * 3 + 1],
    layout.positions[index * 3 + 2],
  );
}

function nodeDistance3(node: { position: readonly [number, number, number] }): number {
  return Math.hypot(node.position[0], node.position[1], node.position[2]);
}

function position(layout: ReturnType<typeof layoutObjectGalaxy>, index: number): number[] {
  return [
    layout.positions[index * 3],
    layout.positions[index * 3 + 1],
    layout.positions[index * 3 + 2],
  ];
}

describe("layoutObjectGalaxy 空集合", () => {
  it("得到空布局与可用的包围球、星核仍在原点", () => {
    const layout = layoutObjectGalaxy([]);
    expect(layout.ids).toEqual([]);
    expect(layout.positions).toHaveLength(0);
    expect(layout.bounds.radius).toBe(1);
    expect(layout.categories).toEqual([]);
    expect(layout.tags).toEqual([]);
    expect(layout.skeletonPositions).toHaveLength(0);
    expect(layout.leafPositions).toHaveLength(0);
    expect(layout.hub.position).toEqual([0, 0, 0]);
    expect(layout.hub.radius).toBeGreaterThan(0);
  });
});

describe("layoutObjectGalaxy 确定性", () => {
  const objects = Array.from({ length: 40 }, (_, index) =>
    object({
      id: `obj-${index}`,
      category: index % 3 === 0 ? "writing" : index % 3 === 1 ? "tools" : null,
      tags: index % 2 === 0 ? ["长期"] : ["临时", index % 3 === 0 ? "长期" : "随手"],
      updatedAt: `2026-10-${String((index % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
    }),
  );

  it("同一组对象（换一个输入顺序）逐字节一致", () => {
    const first = layoutObjectGalaxy(objects);
    const second = layoutObjectGalaxy([...objects].reverse());

    expect(Array.from(second.positions)).toEqual(Array.from(first.positions));
    expect(second.ids).toEqual(first.ids);
    expect(Array.from(second.skeletonPositions)).toEqual(Array.from(first.skeletonPositions));
    expect(Array.from(second.leafPositions)).toEqual(Array.from(first.leafPositions));
    expect(second.categories.map((item) => item.key)).toEqual(
      first.categories.map((item) => item.key),
    );
    expect(second.tags.map((item) => [item.key, item.categoryKey])).toEqual(
      first.tags.map((item) => [item.key, item.categoryKey]),
    );
  });

  it("重复布局不改入参、坐标全是有限数", () => {
    const copy = objects.map((item) => ({ ...item }));
    const layout = layoutObjectGalaxy(copy);
    expect(copy).toEqual(objects);
    for (const value of layout.positions) expect(Number.isFinite(value)).toBe(true);
    expect(layout.ids).toHaveLength(objects.length);
  });
});

describe("layoutObjectGalaxy 层级结构", () => {
  it("星核 → 大类 → 小类 → 对象 三段半径逐级变大", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "a", category: "writing", tags: ["长期"] }),
      object({ id: "b", category: "writing", tags: ["长期"] }),
      object({ id: "c", category: "writing", tags: ["临时"] }),
    ]);

    const category = layout.categories.find((item) => item.key === "writing");
    const tag = layout.tags.find((item) => item.key === "长期");
    expect(category).toBeDefined();
    expect(tag).toBeDefined();

    // 体积化之后每个节点都在自己的球壳上：半径按三维距离比，不再看水平投影。
    const categoryRadius = nodeDistance3(category!);
    const tagRadius = nodeDistance3(tag!);
    const objectRadius = distance3(layout, layout.indexById.get("a")!);

    expect(categoryRadius).toBeGreaterThan(layout.hub.radius);
    expect(tagRadius).toBeGreaterThan(categoryRadius);
    expect(objectRadius).toBeGreaterThan(tagRadius);
  });

  it("每个大类都有一条星核出发的骨架边，每个小类都连到自己的大类", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "a", category: "writing", tags: ["长期"] }),
      object({ id: "b", category: "tools", tags: ["工具"] }),
      object({ id: "c", category: null, tags: ["零散"] }),
    ]);

    expect(layout.categories).toHaveLength(3);
    expect(layout.tags).toHaveLength(3);
    // 骨架边数 = 大类数 + 小类数，每条 6 个 float。
    expect(layout.skeletonPositions).toHaveLength((3 + 3) * 6);

    // 前 N 条是星核 → 大类：起点都在原点。
    for (let edge = 0; edge < layout.categories.length; edge += 1) {
      expect(layout.skeletonPositions[edge * 6]).toBe(0);
      expect(layout.skeletonPositions[edge * 6 + 2]).toBe(0);
    }

    // 大类 → 小类：终段必须落在对应大类的位置上。
    for (let index = 0; index < layout.tags.length; index += 1) {
      const tag = layout.tags[index];
      const edge = layout.categories.length + index;
      const category = layout.categories.find((item) => item.key === tag.categoryKey)!;
      // 线缓冲是 Float32、节点坐标是 double，允许末位差。
      expect(layout.skeletonPositions[edge * 6]).toBeCloseTo(category.position[0], 3);
      expect(layout.skeletonPositions[edge * 6 + 2]).toBeCloseTo(category.position[2], 3);
      expect(layout.skeletonPositions[edge * 6 + 3]).toBeCloseTo(tag.position[0], 3);
      expect(layout.skeletonPositions[edge * 6 + 5]).toBeCloseTo(tag.position[2], 3);
    }
  });

  it("未分类对象挂到空 key 的大类", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "loose", category: null, tags: [] }),
      object({ id: "kept", category: "writing", tags: [] }),
    ]);

    const uncategorized = layout.categories.find((item) => item.key === UNCATEGORIZED_KEY);
    expect(uncategorized).toBeDefined();
    expect(uncategorized!.count).toBe(1);
    expect(layout.indexById.has("loose")).toBe(true);
  });
});

describe("layoutObjectGalaxy 标签唯一归属", () => {
  it("标签挂到出现次数最多的大类下", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "w1", category: "writing", tags: ["研究"] }),
      object({ id: "w2", category: "writing", tags: ["研究"] }),
      object({ id: "t1", category: "tools", tags: ["研究"] }),
    ]);

    const tag = layout.tags.find((item) => item.key === "研究");
    expect(tag).toBeDefined();
    expect(tag!.categoryKey).toBe("writing");
    expect(tag!.count).toBe(2);
    // 只挂一棵枝上：小类列表里只有一个「研究」。
    expect(layout.tags.filter((item) => item.key === "研究")).toHaveLength(1);
  });

  it("次数并列时按分类 code 码点序取小者", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "b1", category: "beta", tags: ["共用"] }),
      object({ id: "a1", category: "alpha", tags: ["共用"] }),
    ]);

    const tag = layout.tags.find((item) => item.key === "共用");
    expect(tag!.categoryKey).toBe("alpha");
  });

  it("标签按归一化键去重，展示写法取首次出现的原文", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "a", category: "writing", tags: [" Tool ", "tool", "ＴＯＯＬ"] }),
    ]);

    expect(layout.tags).toHaveLength(1);
    expect(layout.tags[0].key).toBe("tool");
    expect(layout.tags[0].label).toBe("Tool");
    expect(layout.tags[0].count).toBe(1);
  });

  it("另一个大类里的同名标签不会重复长出小类，对象改为直连大类", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "w1", category: "writing", tags: ["研究"] }),
      object({ id: "w2", category: "writing", tags: ["研究"] }),
      object({ id: "t1", category: "tools", tags: ["研究"] }),
    ]);

    const toolsIndex = layout.indexById.get("t1")!;
    expect(layout.leafTargetKind[toolsIndex]).toBe(0);
    const toolsCategory = layout.categories.find((item) => item.key === "tools")!;
    const toolsCategoryIndex = layout.categories.indexOf(toolsCategory);
    expect(layout.leafTargetIndex[toolsIndex]).toBe(toolsCategoryIndex);
  });
});

describe("layoutObjectGalaxy 叶边", () => {
  it("每个对象一条叶边，有标签连小类、无标签直连大类", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "tagged", category: "writing", tags: ["长期"] }),
      object({ id: "bare", category: "writing", tags: [] }),
      object({ id: "loose", category: null, tags: [] }),
    ]);

    expect(layout.leafPositions).toHaveLength(3 * 6);
    expect(Array.from(layout.leafObjectIndex)).toEqual([0, 1, 2]);

    const tagged = layout.indexById.get("tagged")!;
    expect(layout.leafTargetKind[tagged]).toBe(1);
    const tagNode = layout.tags[layout.leafTargetIndex[tagged]];
    expect(tagNode.key).toBe("长期");

    const bare = layout.indexById.get("bare")!;
    expect(layout.leafTargetKind[bare]).toBe(0);
    expect(layout.categories[layout.leafTargetIndex[bare]].key).toBe("writing");

    const loose = layout.indexById.get("loose")!;
    expect(layout.leafTargetKind[loose]).toBe(0);
    expect(layout.categories[layout.leafTargetIndex[loose]].key).toBe(UNCATEGORIZED_KEY);
  });

  it("叶边起点就是对象自己的坐标", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "one", category: "writing", tags: ["长期"] }),
    ]);
    expect(layout.leafPositions[0]).toBeCloseTo(layout.positions[0], 6);
    expect(layout.leafPositions[1]).toBeCloseTo(layout.positions[1], 6);
    expect(layout.leafPositions[2]).toBeCloseTo(layout.positions[2], 6);
  });
});

describe("layoutObjectGalaxy 边界与规模", () => {
  it("包围球把全部点与小类节点包进去", () => {
    const objects = Array.from({ length: 25 }, (_, index) =>
      object({
        id: `obj-${index}`,
        category: index % 2 === 0 ? "a" : "b",
        tags: index % 3 === 0 ? ["共享"] : [],
        updatedAt: `2026-09-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
      }),
    );

    const layout = layoutObjectGalaxy(objects);
    let maxExtent = 0;
    for (let index = 0; index < layout.ids.length; index += 1) {
      maxExtent = Math.max(maxExtent, distance3(layout, index));
      expect(Number.isFinite(layout.positions[index * 3 + 1])).toBe(true);
    }
    for (const node of [...layout.categories, ...layout.tags]) {
      maxExtent = Math.max(maxExtent, nodeDistance3(node));
    }
    // 包围球按三维距离取：高纬度的点也在球内，不会被取景裁掉。
    expect(layout.bounds.radius).toBeGreaterThan(maxExtent);
    expect(layout.bounds.center).toEqual([0, 0, 0]);
  });

  it("LOD 阈值是 600", () => {
    expect(GALAXY_LOD_THRESHOLD).toBe(600);
  });

  it("2000 个对象也能一次铺完，全部 id 都有坐标", () => {
    const objects = Array.from({ length: 2000 }, (_, index) =>
      object({
        id: `obj-${index}`,
        category: ["writing", "tools", "reading", null][index % 4],
        tags: index % 5 === 0 ? [] : [`标签${index % 40}`],
      }),
    );

    const layout = layoutObjectGalaxy(objects);
    expect(layout.ids).toHaveLength(2000);
    expect(layout.leafPositions).toHaveLength(2000 * 6);
    expect(layout.categories.length).toBeLessThanOrEqual(30);
    expect(layout.tags.length).toBeLessThanOrEqual(40);
    for (let index = 0; index < 2000; index += 3) {
      expect(Number.isFinite(layout.positions[index * 3])).toBe(true);
      expect(Number.isFinite(layout.positions[index * 3 + 2])).toBe(true);
    }
  });

  it("只有未分类、且没有标签的对象也不会塌成零点", () => {
    const layout = layoutObjectGalaxy([
      object({ id: "x", category: null, tags: [] }),
      object({ id: "y", category: null, tags: [] }),
    ]);
    expect(layout.categories).toHaveLength(1);
    expect(layout.categories[0].key).toBe(UNCATEGORIZED_KEY);
    expect(radial(layout, layout.indexById.get("x")!)).toBeGreaterThan(0);
    expect(position(layout, layout.indexById.get("y")!)).not.toEqual(
      position(layout, layout.indexById.get("x")!),
    );
  });
});

describe("layoutObjectGalaxy 三维体积", () => {
  const objects = Array.from({ length: 240 }, (_, index) =>
    object({
      id: `vol-${index}`,
      category: ["writing", "tools", "reading", "design", null][index % 5],
      tags: index % 7 === 0 ? [] : [`标签${index % 12}`],
      updatedAt: `2026-10-${String((index % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
    }),
  );
  const layout = layoutObjectGalaxy(objects);
  const span = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);

  it("对象层是一个有厚度的壳：y 跨度与水平展开同一量级", () => {
    const ys: number[] = [];
    let maxHorizontal = 0;
    for (let index = 0; index < layout.ids.length; index += 1) {
      ys.push(layout.positions[index * 3 + 1]);
      maxHorizontal = Math.max(maxHorizontal, radial(layout, index));
    }
    const ySpan = span(ys);
    // 薄盘时代 y 只在 ±20 里抖；体积化之后上下都要拉开几百个世界单位。
    expect(ySpan).toBeGreaterThan(160);
    expect(ySpan).toBeGreaterThan(maxHorizontal * 0.5);
  });

  it("大类与小类也在各自的球壳上分层，不是一条水平线", () => {
    expect(span(layout.categories.map((node) => node.position[1]))).toBeGreaterThan(20);
    expect(span(layout.tags.map((node) => node.position[1]))).toBeGreaterThan(40);
  });

  it("同一层的高度不随输入顺序变化（体积化后仍逐字节确定）", () => {
    const reversed = layoutObjectGalaxy([...objects].reverse());
    expect(Array.from(reversed.positions)).toEqual(Array.from(layout.positions));
    expect(Array.from(reversed.skeletonPositions)).toEqual(Array.from(layout.skeletonPositions));
    expect(reversed.categories.map((node) => node.position)).toEqual(
      layout.categories.map((node) => node.position),
    );
  });
});

describe("layoutObjectGalaxy 单标签星团（立体扇面）", () => {
  const span = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);

  function batch(count: number): GalaxyObject[] {
    return Array.from({ length: count }, (_, index) =>
      object({
        id: `batch-${String(index).padStart(4, "0")}`,
        category: "library",
        tags: ["批量导入"],
        updatedAt: `2026-10-${String((index % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
      }),
    );
  }

  function pointsOf(
    layout: ReturnType<typeof layoutObjectGalaxy>,
    objects: readonly GalaxyObject[],
  ): number[][] {
    return objects.map((item) => position(layout, layout.indexById.get(item.id)!));
  }

  /**
   * 把成员换算到扇体局部坐标系：`along` 沿 out（锥轴）、`across` 沿 side（横向）、
   * `lift` 沿 up（仰角方向，体积所在的那一维）。`radius` 是球坐标 r，
   * `theta` 是平面方位角、`phi` 是仰角。
   */
  function fanOf(
    layout: ReturnType<typeof layoutObjectGalaxy>,
    objects: readonly GalaxyObject[],
  ) {
    const tag = layout.tags[0];
    const frame = objectClusterFrame(tag.position, objects.length);
    const points = pointsOf(layout, objects);
    const rows = points.map((point) => {
      const offset = [
        point[0] - frame.center[0],
        point[1] - frame.center[1],
        point[2] - frame.center[2],
      ];
      const along = offset[0] * frame.out[0] + offset[1] * frame.out[1] + offset[2] * frame.out[2];
      const across =
        offset[0] * frame.side[0] + offset[1] * frame.side[1] + offset[2] * frame.side[2];
      const lift = offset[0] * frame.up[0] + offset[1] * frame.up[1] + offset[2] * frame.up[2];
      const planar = Math.hypot(along, across);
      return {
        along,
        across,
        lift,
        radius: Math.hypot(along, across, lift),
        theta: Math.atan2(across, along),
        phi: Math.atan2(lift, planar),
      };
    });
    return { tag, frame, points, rows };
  }

  function std(values: readonly number[]): number {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return Math.sqrt(
      values.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) / values.length,
    );
  }

  it("局部坐标系正交归一并绕 out 倾斜：up = side × out，out 与星核方向一致", () => {
    const layout = layoutObjectGalaxy(batch(40));
    const frame = objectClusterFrame(layout.tags[0].position, 40);
    const dot = (a: readonly number[], b: readonly number[]): number =>
      a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const axis of [frame.out, frame.side, frame.up]) {
      expect(Math.hypot(axis[0], axis[1], axis[2])).toBeCloseTo(1, 12);
    }
    expect(dot(frame.out, frame.side)).toBeCloseTo(0, 12);
    expect(dot(frame.out, frame.up)).toBeCloseTo(0, 12);
    expect(dot(frame.side, frame.up)).toBeCloseTo(0, 12);
    // up 是 side × out：倾斜只是绕 out 的一次旋转，没有把坐标系拧歪。
    const cross = [
      frame.side[1] * frame.out[2] - frame.side[2] * frame.out[1],
      frame.side[2] * frame.out[0] - frame.side[0] * frame.out[2],
      frame.side[0] * frame.out[1] - frame.side[1] * frame.out[0],
    ];
    expect(cross[0]).toBeCloseTo(frame.up[0], 12);
    expect(cross[1]).toBeCloseTo(frame.up[1], 12);
    expect(cross[2]).toBeCloseTo(frame.up[2], 12);
    // 顶点在小类外侧：|center| 比小类更远，并且 center 与 out 同向。
    const tag = layout.tags[0];
    const tagDistance = nodeDistance3(tag);
    expect(Math.hypot(frame.center[0], frame.center[1], frame.center[2])).toBeGreaterThan(
      tagDistance,
    );
    expect(dot(frame.center, frame.out)).toBeCloseTo(
      Math.hypot(frame.center[0], frame.center[1], frame.center[2]),
      6,
    );
    // 倾斜 18° 后 side 带竖直分量：扇骨不从默认机位叠成一条线。
    expect(Math.abs(frame.side[1])).toBeGreaterThan(0.2);
    // 倾斜只是绕 out 的一次旋转，锥体仰角方向也跟着离开正上方一点点。
    expect(frame.up[1]).toBeLessThan(0.99);
  });

  it("200 个成员张开成扇面：铺满 ±A/2、中位数在 0 上，半径从顶点空腔铺到 R", () => {
    const objects = batch(200);
    const layout = layoutObjectGalaxy(objects);
    expect(layout.tags[0].key).toBe("批量导入");
    expect(layout.tags[0].count).toBe(200);

    const { frame, rows } = fanOf(layout, objects);
    const R = frame.radius;
    const half = OBJECT_CLUSTER_FAN_ANGLE / 2;
    expect(frame.angle).toBeCloseTo(OBJECT_CLUSTER_FAN_ANGLE, 12);

    // 方位角：两端都铺到接近 ±A/2，中位数落在 0 上，没有点越过 ±A/2。
    const thetas = rows.map((row) => row.theta).sort((a, b) => a - b);
    expect(thetas[0]).toBeLessThanOrEqual(-half * 0.85);
    expect(thetas[thetas.length - 1]).toBeGreaterThanOrEqual(half * 0.85);
    expect(Math.max(...thetas.map((value) => Math.abs(value)))).toBeLessThanOrEqual(half + 1e-9);
    // 对称：中位数落在 0 附近（球/椭圆没有这个性质，扇面才有）。
    const median = thetas[Math.floor(thetas.length / 2)];
    expect(Math.abs(median)).toBeLessThan(half * 0.1);

    // 半径：r = R·√u，从 0.16R 的顶点空腔铺到 R，五段环带每段都有点。
    const apex = R * OBJECT_CLUSTER_APEX_RADIUS;
    const radii = rows.map((row) => row.radius);
    expect(Math.min(...radii)).toBeGreaterThanOrEqual(apex * 0.98);
    expect(Math.min(...radii)).toBeLessThan(apex * 1.15);
    expect(Math.max(...radii)).toBeGreaterThan(R * 0.95);
    const bandWidth = (R - apex) / 5;
    for (let bin = 0; bin < 5; bin += 1) {
      const low = apex + bin * bandWidth;
      const high = bin === 4 ? R + 1e-6 : apex + (bin + 1) * bandWidth;
      const hits = radii.filter((value) => value >= low && value < high).length;
      expect(hits).toBeGreaterThan(2);
    }
    // 全部成员都在顶点前方，没有谁回头朝星核张开。
    expect(Math.min(...rows.map((row) => row.along))).toBeGreaterThan(0);
  });

  it("是实心锥体不是薄盘：厚宽比 0.45–0.7，外缘法向展开，顶点收窄", () => {
    const objects = batch(587);
    const layout = layoutObjectGalaxy(objects);
    const { frame, points, rows } = fanOf(layout, objects);
    const R = frame.radius;

    const outExtent = Math.max(...rows.map((row) => row.along));
    const widthSpan = span(rows.map((row) => row.across));
    const outer = rows.filter((row) => row.radius >= R * 0.8);
    const inner = rows.filter((row) => row.radius <= R * 0.25);
    const outerHalfThickness = Math.max(...outer.map((row) => Math.abs(row.lift)));

    // 径向伸到 ~R、横向张开 1.2R 以上：外轮廓是打开的扇子。
    expect(outExtent).toBeGreaterThan(R * 0.9);
    expect(widthSpan).toBeGreaterThan(R * 1.2);
    // 外缘半厚 ≈ R·sinΦ；厚宽比 0.45–0.7 说明厚度与宽度同一量级，侧面不是一层平盖。
    const thicknessWidth = (2 * outerHalfThickness) / widthSpan;
    expect(outerHalfThickness).toBeGreaterThan(R * Math.sin(OBJECT_CLUSTER_FAN_ELEVATION) * 0.8);
    expect(thicknessWidth).toBeGreaterThan(0.45);
    expect(thicknessWidth).toBeLessThan(0.7);
    // 顶点收窄：锥尖不是半块砖。
    expect(inner.length).toBeGreaterThan(5);
    expect(Math.max(...inner.map((row) => Math.abs(row.lift)))).toBeLessThan(R * 0.2);

    // 体积是真的：外圈（r > 0.6R）法向展开的标准差 ≥ 0.18R，
    // 且 ±0.5R 范围内至少落在 10 个不同的 0.1R 高度层上（不是两层平面夹一层）。
    const outerRows = rows.filter((row) => row.radius > R * 0.6);
    expect(std(outerRows.map((row) => row.lift))).toBeGreaterThan(R * 0.18);
    const layers = new Set(
      outerRows
        .map((row) => Math.round(row.lift / (R * 0.1)))
        .filter((bin) => Math.abs(bin) <= 5),
    );
    expect(layers.size).toBeGreaterThanOrEqual(10);

    // 点是散在体积里的，不是一层壳：位置绝大多数互不相同。
    const unique = new Set(points.map((point) => point.map((v) => v.toFixed(3)).join(",")));
    expect(unique.size).toBeGreaterThan(Math.ceil(587 * 0.95));

    // 整个扇体落在小类球壳以外：最近的成员也比小类节点更远。
    const tagDistance = nodeDistance3(layout.tags[0]);
    const minDistance = Math.min(...points.map((point) => Math.hypot(point[0], point[1], point[2])));
    expect(minDistance).toBeGreaterThan(tagDistance);
    // 纬度保险丝没被触发：没有一个点贴在 |y| = 0.79·planar 的带边上（触发就会被压平）。
    const bandLift = 0.62 / Math.sqrt(1 - 0.62 * 0.62);
    const onBand = points.filter(
      (point) => Math.abs(Math.abs(point[1]) - bandLift * Math.hypot(point[0], point[2])) < 1e-6,
    ).length;
    expect(onBand).toBe(0);
    // 包围球不膨胀（相机按包围球取景）。
    expect(layout.bounds.radius).toBeLessThan(480);
  });

  it("587 个成员时直径有界（150–200），且同输入两次、换输入顺序都逐字节一致", () => {
    const objects = batch(587);
    const layout = layoutObjectGalaxy(objects);
    const again = layoutObjectGalaxy(objects);
    const reversed = layoutObjectGalaxy([...objects].reverse());
    expect(Array.from(again.positions)).toEqual(Array.from(layout.positions));
    expect(Array.from(again.nodeScale)).toEqual(Array.from(layout.nodeScale));
    expect(Array.from(reversed.positions)).toEqual(Array.from(layout.positions));
    expect(Array.from(reversed.leafPositions)).toEqual(Array.from(layout.leafPositions));

    const { points, frame } = fanOf(layout, objects);
    const diameter = Math.max(...[0, 1, 2].map((axis) => span(points.map((point) => point[axis]))));
    // 半径从 ∛N（≈56）提到 N^0.45（≈104），世界轴跨度跟着翻到 ~174：
    // 间距翻倍才不会糊成一块亮斑，但包围球仍要压在原量级里。
    expect(frame.radius).toBeGreaterThan(90);
    expect(frame.radius).toBeLessThan(120);
    expect(diameter).toBeGreaterThan(150);
    expect(diameter).toBeLessThan(200);
    expect(layout.bounds.radius).toBeLessThan(480);
  });

  it("稀疏星团不缩点，稠密星团按成员数缩小成员点（只改显示系数，不改成熟度）", () => {
    const small = layoutObjectGalaxy(batch(12));
    const big = layoutObjectGalaxy(batch(587));

    expect(clusterNodeScale(12)).toBe(1);
    expect(Math.min(...Array.from(small.nodeScale))).toBe(1);
    expect(Math.max(...Array.from(small.nodeScale))).toBe(1);

    const dense = clusterNodeScale(587);
    expect(dense).toBeGreaterThanOrEqual(OBJECT_CLUSTER_NODE_MIN);
    // 1440 默认视图里作品点直径约 3.5 CSS px（2× 截图约 7px）；再小就成灰雾、点不中。
    expect(dense).toBeGreaterThanOrEqual(0.7);
    expect(dense).toBeLessThan(0.8);
    // 同一星团共用一个系数；587 个成员都按它缩，而不是逐个乱缩。
    expect(new Set(Array.from(big.nodeScale)).size).toBe(1);
    expect(big.nodeScale[0]).toBeCloseTo(dense, 6);

    // 成员越多，点越小；系数只落在 [MIN, 1]。
    expect(clusterNodeScale(600)).toBeLessThanOrEqual(clusterNodeScale(154));
    expect(clusterNodeScale(154)).toBeLessThanOrEqual(clusterNodeScale(40));
    expect(clusterNodeScale(40)).toBeLessThanOrEqual(1);
    expect(clusterNodeScale(1)).toBe(1);

    // radius 仍是成熟度（用例里是未定级资产 1.9 世界单位），密度不写进这一列。
    expect(Math.max(...Array.from(big.radius))).toBeCloseTo(1.9, 5);
    expect(Math.min(...Array.from(big.radius))).toBeCloseTo(1.9, 5);
  });
});

describe("maturityRadius", () => {
  it("作品按阶段递增，资产按价值等级递减", () => {
    const draft = maturityRadius(object({ id: "w1", type: "work", status: "draft" }));
    const practiced = maturityRadius(
      object({ id: "w2", type: "work", status: "practiced" }),
    );
    expect(practiced).toBeGreaterThan(draft);

    const s = maturityRadius(object({ id: "a1", valueLevel: "S" }));
    const c = maturityRadius(object({ id: "a2", valueLevel: "C" }));
    expect(s).toBeGreaterThan(c);

    const unrated = maturityRadius(object({ id: "a3", valueLevel: null }));
    expect(unrated).toBeLessThan(c);
  });
});

describe("featuredIds", () => {
  it("先挑成熟度高的，再按新旧，且不超过上限", () => {
    const objects = [
      object({ id: "draft", type: "work", status: "draft", updatedAt: "2026-11-10T00:00:00.000Z" }),
      object({ id: "practiced", type: "work", status: "practiced", updatedAt: "2026-10-01T00:00:00.000Z" }),
      object({ id: "star", valueLevel: "S", updatedAt: "2026-09-01T00:00:00.000Z" }),
      object({ id: "b", valueLevel: "B", updatedAt: "2026-11-12T00:00:00.000Z" }),
    ];

    expect(featuredIds(objects, 2)).toEqual(["practiced", "star"]);
    expect(featuredIds(objects, 10)).toHaveLength(4);
    expect(featuredIds([], 5)).toEqual([]);
  });
});

describe("toGalaxyObjects", () => {
  it("只保留画点需要的字段，正文与描述不外泄", () => {
    const business = {
      id: "x",
      ownerSub: "u",
      title: "标题",
      description: "很长的描述",
      type: "work",
      library: "internal",
      status: "draft",
      category: "writing",
      tags: ["a"],
      valueLevel: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-02T00:00:00.000Z",
      archivedAt: null,
      deletedAt: null,
      metadata: { big: "payload" },
    } as unknown as BusinessObject;

    const [projected] = toGalaxyObjects([business]);
    expect(projected).toEqual({
      id: "x",
      title: "标题",
      type: "work",
      library: "internal",
      status: "draft",
      category: "writing",
      valueLevel: null,
      tags: ["a"],
      updatedAt: "2026-11-02T00:00:00.000Z",
    });
  });
});

describe("layoutObjectGalaxy 扇区稳定", () => {
  it("筛选到单个大类时，它仍留在词表给的扇区角度上", () => {
    const all = [
      object({ id: "a1", category: "writing" }),
      object({ id: "b1", category: "tools" }),
      object({ id: "c1", category: "design" }),
    ];
    const categoryOrder = ["writing", "tools", "design"];
    const full = layoutObjectGalaxy(all, { categoryOrder });
    const filtered = layoutObjectGalaxy([all[2]], { categoryOrder });

    const fullDesign = full.categories.find((node) => node.key === "design");
    const filteredDesign = filtered.categories.find((node) => node.key === "design");
    expect(fullDesign && filteredDesign).toBeTruthy();
    expect(filteredDesign?.position).toEqual(fullDesign?.position);
    expect(filtered.categories).toHaveLength(1);
  });

  it("词表里有但结果里没有的大类只占角度，不生成节点", () => {
    const layout = layoutObjectGalaxy(
      [object({ id: "a1", category: "writing" })],
      { categoryOrder: ["writing", "tools", "design"] },
    );
    expect(layout.categories.map((node) => node.key)).toEqual(["writing"]);
  });
});
