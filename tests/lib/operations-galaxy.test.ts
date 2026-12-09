import { describe, expect, it } from "vitest";

import {
  DEFAULT_OPERATIONS_VIEW,
  OPERATIONS_FLOW_EDGES,
  OPERATIONS_GALAXY,
  OPERATIONS_LAST_HREF_STORAGE_KEY,
  OPERATIONS_LIST_DEFAULT_HREF,
  OPERATIONS_COMPOSITION,
  OPERATIONS_NODE_COLORS,
  OPERATIONS_NODE_IDS,
  OPERATIONS_ORBIT,
  OPERATIONS_SYSTEM,
  OPERATIONS_VIEW_STORAGE_KEY,
  buildBreadcrumb,
  chordPath,
  cloudWordPoint,
  nodeById,
  nodeOrbitPoint,
  planetById,
  readOperationsLastHref,
  readOperationsViewPreference,
  readStoredOperationsView,
  resolveInitialOperationsView,
  resolveMoonCameraDistance,
  resolveOperationsComposition,
  resolveOperationsLabelAlign,
  resolveSystemCameraDistance,
  ringArcPath,
  ringPoint,
  satelliteById,
  satellitePlacement,
  sanitizeOperationsListHref,
  sceneCameraDistance,
  summaryFor,
  systemOrbitPoint,
  systemPlanetPlacement,
  wordOrbitPoint,
  writeOperationsLastHref,
  writeStoredOperationsView,
  type GalaxyNode,
} from "@/lib/operations-galaxy";
import { MEDIA_GROUPS } from "@/lib/media-groups";
import { isMediaPanelId } from "@/lib/media-panels";
import {
  OPERATION_PANEL_IDS,
  OPERATION_PANEL_META,
  isOperationPanelId,
} from "@/lib/operation-panels";

function node(id: string): GalaxyNode {
  const found = nodeById(id);
  if (!found) throw new Error(`missing node ${id}`);
  return found;
}

function satellite(nodeId: string, planetId: string, satelliteId: string) {
  const found = satelliteById(planetById(node(nodeId), planetId), satelliteId);
  if (!found) throw new Error(`missing satellite ${satelliteId}`);
  return found;
}

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("运营河系配置", () => {
  it("六个节点齐全，顺序与闭环方向一致", () => {
    expect(OPERATIONS_GALAXY.map((item) => item.id)).toEqual([...OPERATIONS_NODE_IDS]);
    expect(OPERATIONS_GALAXY).toHaveLength(6);
    for (const item of OPERATIONS_GALAXY) {
      expect(item.href.startsWith("/")).toBe(true);
      expect(item.planets.length).toBeGreaterThan(0);
    }
  });

  it("流向边只引用存在的节点", () => {
    const ids = new Set(OPERATIONS_GALAXY.map((item) => item.id));
    for (const [from, to] of OPERATIONS_FLOW_EDGES) {
      expect(ids.has(from)).toBe(true);
      expect(ids.has(to)).toBe(true);
    }
  });

  it("行星与卫星 id 不重复，卫星都跳到现有页面", () => {
    const planetIds = new Set<string>();
    const satelliteIds = new Set<string>();
    for (const item of OPERATIONS_GALAXY) {
      for (const planet of item.planets) {
        expect(planetIds.has(planet.id)).toBe(false);
        planetIds.add(planet.id);
        expect(planet.satellites.length).toBeGreaterThan(0);
        for (const sat of planet.satellites) {
          expect(satelliteIds.has(sat.id)).toBe(false);
          satelliteIds.add(sat.id);
          expect(sat.href.startsWith("/")).toBe(true);
          expect(sat.description.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("自媒体运营的行星来自 media-groups，旧锚点全部覆盖", () => {
    const media = node("media");
    expect(media.planets.map((planet) => planet.id)).toEqual(
      MEDIA_GROUPS.map((group) => group.id),
    );

    const anchors = new Set(
      media.planets.flatMap((planet) => planet.satellites.map((sat) => sat.id)),
    );
    for (const group of MEDIA_GROUPS) {
      for (const anchor of group.anchors) {
        expect(anchors.has(anchor)).toBe(true);
        expect(
          satellite("media", group.id, anchor).href,
        ).toBe(`/admin/media#${anchor}`);
      }
    }
  });

  it("每颗卫星都挂真实功能面板，不再留只读空壳", () => {
    for (const item of OPERATIONS_GALAXY) {
      for (const planet of item.planets) {
        for (const sat of planet.satellites) {
          expect(sat.panel, `${item.id}/${planet.id}/${sat.id} 没有面板`).toBeTruthy();
          expect(
            isMediaPanelId(sat.panel) || isOperationPanelId(sat.panel),
            `${sat.id} 的面板 ${sat.panel} 没有注册`,
          ).toBe(true);
        }
      }
    }
  });

  it("面板注册表覆盖五个非自媒体节点，且都指向自己的节点", () => {
    const nodes = new Set(OPERATION_PANEL_IDS.map((id) => OPERATION_PANEL_META[id].node));
    expect([...nodes].sort()).toEqual(
      ["ai-news", "capture", "delivery", "demand", "packs"],
    );
    for (const id of OPERATION_PANEL_IDS) {
      const meta = OPERATION_PANEL_META[id];
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.href.startsWith("/")).toBe(true);
    }
  });
});

describe("视图偏好", () => {
  it("存储缺省 / 非法时按桌面默认河系，显式选择优先", () => {
    expect(DEFAULT_OPERATIONS_VIEW).toBe("galaxy");
    expect(readStoredOperationsView(fakeStorage())).toBe("galaxy");
    expect(readOperationsViewPreference(fakeStorage())).toBeNull();
    expect(
      readStoredOperationsView(fakeStorage({ [OPERATIONS_VIEW_STORAGE_KEY]: "nope" })),
    ).toBe("galaxy");
    expect(
      readOperationsViewPreference(fakeStorage({ [OPERATIONS_VIEW_STORAGE_KEY]: "nope" })),
    ).toBeNull();
    expect(
      readStoredOperationsView(fakeStorage({ [OPERATIONS_VIEW_STORAGE_KEY]: "list" })),
    ).toBe("list");
    expect(
      readOperationsViewPreference(fakeStorage({ [OPERATIONS_VIEW_STORAGE_KEY]: "galaxy" })),
    ).toBe("galaxy");
    expect(readStoredOperationsView(null)).toBe("galaxy");
  });

  it("写入失败不抛错", () => {
    const broken = {
      setItem() {
        throw new Error("quota");
      },
    };
    expect(() => writeStoredOperationsView(broken, "galaxy")).not.toThrow();
    const storage = fakeStorage();
    writeStoredOperationsView(storage, "galaxy");
    expect(storage.getItem(OPERATIONS_VIEW_STORAGE_KEY)).toBe("galaxy");
  });

  it("首屏：桌面默认河系、移动端默认列表、显式选择与锚点优先", () => {
    expect(
      resolveInitialOperationsView({ stored: null, isMobile: false, hash: "" }),
    ).toBe("galaxy");
    expect(
      resolveInitialOperationsView({ stored: null, isMobile: true, hash: "" }),
    ).toBe("list");
    expect(
      resolveInitialOperationsView({ stored: "galaxy", isMobile: true, hash: "" }),
    ).toBe("galaxy");
    expect(
      resolveInitialOperationsView({ stored: "galaxy", isMobile: false, hash: "#media-data" }),
    ).toBe("list");
    expect(
      resolveInitialOperationsView({ stored: "list", isMobile: false, hash: "" }),
    ).toBe("list");
  });

  it("最近访问的列表页只接受六个运营页，详情页归到所属列表页", () => {
    expect(readOperationsLastHref(fakeStorage())).toBe(OPERATIONS_LIST_DEFAULT_HREF);
    expect(sanitizeOperationsListHref("https://evil.example/x")).toBe(
      OPERATIONS_LIST_DEFAULT_HREF,
    );
    expect(sanitizeOperationsListHref("/admin/media#media-data")).toBe(
      "/admin/media#media-data",
    );
    expect(sanitizeOperationsListHref("/admin/generated-packs/p1")).toBe(
      "/admin/generated-packs",
    );

    const storage = fakeStorage();
    writeOperationsLastHref(storage, "/admin/delivery#delivery-costs");
    expect(storage.getItem(OPERATIONS_LAST_HREF_STORAGE_KEY)).toBe(
      "/admin/delivery#delivery-costs",
    );
    expect(readOperationsLastHref(storage)).toBe("/admin/delivery#delivery-costs");
  });
});

describe("布局与摘要纯函数", () => {
  it("环形坐标从正上方开始，数量与半径稳定", () => {
    const top = ringPoint(0, 6, 37);
    expect(top.x).toBeCloseTo(50, 5);
    expect(top.y).toBeCloseTo(13, 5);

    const third = ringPoint(2, 6, 37);
    expect(third.x).toBeCloseTo(50 + Math.cos(Math.PI / 6) * 37, 5);
    expect(third.y).toBeCloseTo(50 + Math.sin(Math.PI / 6) * 37, 5);

    expect(ringArcPath(0, 1, 6, 37)).toContain("A 37 37");
    expect(chordPath(ringPoint(0, 6, 37), ringPoint(3, 6, 37))).toContain("L");
  });

  it("3D 河系：节点均匀落在轨道上，词云在黑洞外圈且确定性", () => {
    const composition = resolveOperationsComposition({ aspect: 1.5, mobile: false });
    expect(composition.scale).toBeGreaterThan(0);
    expect(composition.tiltRad).toBeCloseTo((64 * Math.PI) / 180, 5);

    const nodes = OPERATIONS_NODE_IDS.map((_, index) =>
      nodeOrbitPoint(index, OPERATIONS_NODE_IDS.length),
    );
    for (const node of nodes) {
      expect(Math.hypot(node.x, node.y)).toBeCloseTo(OPERATIONS_ORBIT.nodeRadius, 5);
    }
    expect(nodes[0].x).toBeCloseTo(0, 5);
    expect(nodes[0].y).toBeCloseTo(-OPERATIONS_ORBIT.nodeRadius, 5);

    const words = Array.from({ length: 80 }, (_, index) => wordOrbitPoint(index, 80));
    for (const word of words) {
      const radius = Math.hypot(word.x, word.y);
      expect(radius).toBeGreaterThanOrEqual(
        OPERATIONS_ORBIT.wordMinRadius * OPERATIONS_ORBIT.wordFlatten - 0.001,
      );
      expect(radius).toBeLessThanOrEqual(OPERATIONS_ORBIT.wordMaxRadius + 0.001);
    }
    expect(wordOrbitPoint(7, 80)).toEqual(wordOrbitPoint(7, 80));
  });

  it("词云落点确定且在圆内", () => {
    const first = cloudWordPoint(0, 12);
    expect(first.x).toBeCloseTo(50, 5);
    expect(first.y).toBeCloseTo(50, 5);
    for (let index = 0; index < 12; index += 1) {
      const point = cloudWordPoint(index, 12);
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(100);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(100);
    }
    expect(cloudWordPoint(4, 12)).toEqual(cloudWordPoint(4, 12));
  });

  it("面包屑按层级给出可点目标", () => {
    const demand = node("demand");
    const planet = planetById(demand, "queue");
    expect(buildBreadcrumb({ level: "river", node: null, planet: null })).toEqual([
      { label: "河系", target: "river" },
    ]);
    expect(buildBreadcrumb({ level: "system", node: demand, planet: null })).toEqual([
      { label: "河系", target: "river" },
      { label: "需求主题", target: null },
    ]);
    expect(buildBreadcrumb({ level: "moon", node: demand, planet })).toEqual([
      { label: "河系", target: "river" },
      { label: "需求主题", target: "system" },
      { label: "需求队列", target: null },
    ]);
  });

  it("摘要优先级：卫星 > 行星 > 节点", () => {
    const demand = node("demand");
    const radar = planetById(demand, "radar");
    const candidates = satelliteById(radar, "radar-candidates");
    const keywords = satelliteById(radar, "radar-keywords");
    expect(radar && candidates && keywords).toBeTruthy();
    if (!radar || !candidates || !keywords) return;

    expect(summaryFor(demand, radar, candidates)?.path).toBe("/api/admin/radar");
    expect(summaryFor(demand, radar, keywords)?.path).toBe("/api/admin/radar");
  });

  it("快捷审核的请求路径与请求体", () => {
    const radar = satellite("demand", "radar", "radar-candidates").quickAction;
    const queue = satellite("demand", "queue", "demand-pending").quickAction;
    expect(radar?.actionPath("c1")).toBe("/api/admin/radar/candidates/c1");
    expect(radar?.body("approve")).toEqual({ action: "approve" });
    expect(radar?.body("dismiss")).toEqual({ action: "dismiss" });
    expect(queue?.actionPath("d1")).toBe("/api/admin/demand-topics/d1");
    expect(queue?.body("approve")).toEqual({ status: "approved" });
    expect(queue?.body("dismiss")).toEqual({ status: "rejected" });
  });
});

describe("现有接口摘要提取", () => {
  it("需求与雷达", () => {
    const demand = node("demand");
    expect(
      demand.summary.describe({ items: [], counts: { pending: 3, approved: 5, rejected: 1 } }),
    ).toBe("待审核 3 · 已通过 5 · 已拒绝 1");
    expect(demand.summary.describe({})).toBeNull();

    const radar = node("demand").planets[0].summarySource;
    expect(radar?.describe({ counts: { pending: 2, promoted: 4 } })).toBe(
      "待审候选 2 · 已转需求 4",
    );
  });

  it("词云", () => {
    const summary = node("demand").planets[2].satellites[0].summary;
    expect(
      summary?.describe({
        snapshot: { date: "2026-12-09", stale: false, words: [{}, {}] },
      }),
    ).toBe("2 个词 · 快照 2026-12-09");
    expect(summary?.describe({ snapshot: null })).toBeNull();
  });

  it("AI 热点、抓取、生成包", () => {
    expect(
      node("ai-news").summary.describe({
        items: [{}, {}],
        summary: { todayCount: 7 },
      }),
    ).toBe("今日抓取 7 条 · 列表 2 条");

    expect(
      node("capture").summary.describe({
        summary: { total: 12, todayFetched: 3 },
      }),
    ).toBe("素材 12 条 · 今日新增 3 条");

    expect(node("packs").summary.describe({ items: [{}, {}, {}] })).toBe(
      "已生成 3 份知识包",
    );
  });

  it("交付与花费", () => {
    expect(
      node("delivery").summary.describe({
        analysis: { revenueFen: 12000, costFen: 3000, netFen: 9000 },
      }),
    ).toBe("本月收入 ¥120.00 · 开支 ¥30.00 · 净额 ¥90.00");

    const costs = node("delivery").planets.find((planet) => planet.id === "model-cost")?.satellites[0].summary;
    expect(
      costs?.describe({
        channels: [{
          name: "DeepSeek",
          balanceFen: 1863,
          todayConsumptionFen: 0,
          sevenDayConsumptionFen: 250,
        }],
      }),
    ).toBe("DeepSeek 余额 ¥18.63 · 今日 ¥0.00 · 近 7 天 ¥2.50");
    expect(costs?.describe({ channels: [] })).toBeNull();
  });

  it("自媒体概览", () => {
    expect(
      node("media").summary.describe({
        today: { views: 120, likes: 4, comments: 2, collects: 1, shares: 3 },
        leadCounts: { pending: 2 },
      }),
    ).toBe("今日阅读 120 · 互动 10 · 待处理线索 2");
  });
});

describe("河系 2.3：词云随盘转 + 六颗发光星球（ADR-116）", () => {
  it("黑洞在桌面与移动端都回到视口上下居中", () => {
    expect(OPERATIONS_COMPOSITION.desktop.centerY).toBe(0.5);
    expect(OPERATIONS_COMPOSITION.mobile.centerY).toBe(0.5);
    for (const mobile of [false, true]) {
      const composition = resolveOperationsComposition({ aspect: 1.5, mobile });
      // 构图偏移为 0，黑洞中心与画布中心重合；六个节点对称分布在轨道上。
      expect(composition.offsetY).toBeCloseTo(0, 6);
      expect(composition.offsetX).toBeCloseTo(0, 6);
    }
  });

  it("超宽屏按高度约束缩小盘面，六颗节点不被画布底边裁掉", () => {
    const wide = resolveOperationsComposition({ aspect: 16 / 9, mobile: false });
    // 16:9 的宽度构图会放大到超出画布高度，必须被高度约束接住。
    expect(wide.scale).toBeLessThan(OPERATIONS_COMPOSITION.desktop.fill * wide.visibleWidth);
    const extent = OPERATIONS_ORBIT.nodeRadius * Math.abs(Math.sin(wide.tiltRad))
      + OPERATIONS_ORBIT.nodePlanetRadius;
    expect(extent * wide.scale).toBeLessThan(wide.visibleHeight / 2);
  });

  it("六个节点各有一份固定身份色，互不重复", () => {
    const ids = [...OPERATIONS_NODE_IDS];
    const cores = ids.map((id) => OPERATIONS_NODE_COLORS[id].core);
    expect(new Set(cores).size).toBe(ids.length);
    for (const id of ids) {
      const color = OPERATIONS_NODE_COLORS[id];
      expect(color.core).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(color.accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(color.deep).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it("词云落在三圈离散半径上，仍在黑洞之外、节点之内", () => {
    const words = Array.from({ length: 64 }, (_, index) => wordOrbitPoint(index, 64));
    const radii = new Set<string>();
    for (const word of words) {
      const radius = Math.hypot(word.x, word.y);
      expect(radius).toBeGreaterThanOrEqual(
        OPERATIONS_ORBIT.wordMinRadius * OPERATIONS_ORBIT.wordFlatten - 0.001,
      );
      expect(radius).toBeLessThanOrEqual(OPERATIONS_ORBIT.wordMaxRadius + 0.001);
      expect(radius).toBeLessThan(
        OPERATIONS_ORBIT.nodeRadius - OPERATIONS_ORBIT.nodePlanetRadius,
      );
      radii.add(Math.hypot(word.x, word.y / OPERATIONS_ORBIT.wordFlatten).toFixed(4));
    }
    expect(radii.size).toBe(OPERATIONS_ORBIT.wordRings);
  });

  it("节点标签接近画布边缘时贴边对齐", () => {
    expect(resolveOperationsLabelAlign(50, 1200)).toBe("start");
    expect(resolveOperationsLabelAlign(600, 1200)).toBe("center");
    expect(resolveOperationsLabelAlign(1170, 1200)).toBe("end");
    expect(resolveOperationsLabelAlign(Number.NaN, 1200)).toBe("center");
  });
});

describe("星系 / 地月 3D 层（ADR-112）", () => {
  it("行星轨道参数确定、铺开在有厚度的范围内", () => {
    const placements = Array.from({ length: 7 }, (_, index) =>
      systemPlanetPlacement(index, 7),
    );

    for (const placement of placements) {
      expect(placement.orbitRadius).toBeGreaterThanOrEqual(
        OPERATIONS_SYSTEM.planetOrbitMin - 1e-9,
      );
      expect(placement.orbitRadius).toBeLessThanOrEqual(
        OPERATIONS_SYSTEM.planetOrbitMax + 1e-9,
      );
      expect(placement.radius).toBeGreaterThanOrEqual(
        OPERATIONS_SYSTEM.planetRadiusMin - 1e-9,
      );
      expect(placement.radius).toBeLessThanOrEqual(
        OPERATIONS_SYSTEM.planetRadiusMax + 1e-9,
      );
      // 轨道不是同一平面：每颗都有自己的小倾角。
      expect(placement.inclination).toBeGreaterThan(0);
    }

    // 轨道半径随 index 单调铺开，首尾用满 min–max。
    for (let index = 1; index < placements.length; index += 1) {
      expect(placements[index].orbitRadius).toBeGreaterThan(
        placements[index - 1].orbitRadius,
      );
    }

    expect(systemPlanetPlacement(3, 7)).toEqual(systemPlanetPlacement(3, 7));
    expect(systemPlanetPlacement(0, 1).orbitRadius).toBeGreaterThan(
      OPERATIONS_SYSTEM.planetOrbitMin,
    );
  });

  it("公转位置是 3D 的：有纵深、周期性、相邻时刻不同", () => {
    const placement = systemPlanetPlacement(2, 5);
    const start = systemOrbitPoint(placement, 0);
    const quarter = systemOrbitPoint(placement, placement.periodSeconds / 4);
    const wrapped = systemOrbitPoint(placement, placement.periodSeconds);

    expect(start).not.toEqual(quarter);
    expect(start.x).toBeCloseTo(wrapped.x, 6);
    expect(start.y).toBeCloseTo(wrapped.y, 6);
    expect(start.z).toBeCloseTo(wrapped.z, 6);

    // 倾角把部分半径分到 Z 上，所以不是平面圆。
    expect(Math.abs(quarter.z)).toBeGreaterThan(0.01);
    const horizontal = Math.hypot(start.x, start.y, start.z);
    expect(horizontal).toBeCloseTo(placement.orbitRadius, 6);
  });

  it("卫星等角铺开，轨道半径有错落", () => {
    const satellites = Array.from({ length: 5 }, (_, index) =>
      satellitePlacement(index, 5),
    );
    const phases = satellites.map((item) => item.phase);
    for (let index = 1; index < phases.length; index += 1) {
      expect(phases[index] - phases[index - 1]).toBeCloseTo(
        (Math.PI * 2) / 5,
        6,
      );
    }
    expect(new Set(satellites.map((item) => item.orbitRadius.toFixed(4))).size)
      .toBeGreaterThan(1);
  });

  it("相机距离随宽高比与轨道尺寸变化，并且真的把轨道装进画面", () => {
    const desktop = resolveSystemCameraDistance(1.6, 5);
    const portrait = resolveSystemCameraDistance(0.55, 5);
    expect(portrait).toBeGreaterThan(desktop);
    expect(resolveMoonCameraDistance(1.6, 5)).toBeGreaterThan(
      OPERATIONS_SYSTEM.cameraMinDistance,
    );

    const fovTan = Math.tan((34 * Math.PI) / 180 / 2);
    const scale = 5;
    const horizontal =
      (OPERATIONS_SYSTEM.planetOrbitMax
        + OPERATIONS_SYSTEM.planetRadiusMax * 1.3) * scale;
    const halfWidth = desktop * fovTan * 1.6;
    expect(horizontal).toBeLessThanOrEqual(halfWidth);

    expect(
      sceneCameraDistance({
        aspect: 1.6,
        scale: 0.0001,
        orbitRadius: 0.4,
        bodyRadius: 0.03,
      }),
    ).toBe(OPERATIONS_SYSTEM.cameraMinDistance);
  });
});
