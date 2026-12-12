import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { agentToolNames } from "@/server/agent-tools/contract";
import { createEventBus, platformBus } from "@/core/events/bus";
import { listModules } from "@/core/modules/registry";
import { PLATFORM_MODULES, registerPlatform, resetPlatformForTests } from "@/core/register";
import { duplicateRoutes, routeCatalog } from "@/core/routing/catalog";
import { listSkills, philosophySkill } from "@/core/skills/entry";
import { collectModuleTools } from "@/core/tools/collector";
import { getObject as getObjectFromModule } from "@/modules/asset/logic/object-service";
import { searchContent as searchFromModule } from "@/modules/content/logic/search-service";
import { getGraphNeighborhood as neighborhoodFromModule } from "@/modules/graph/logic/graph-service";
import { loadAdminOverview as overviewFromModule } from "@/modules/admin/logic/admin-service";
import { getObject } from "@/server/services/object-service";
import { searchContent } from "@/server/services/search-service";
import { getGraphNeighborhood } from "@/server/services/graph-service";
import { loadAdminOverview } from "@/server/services/admin-service";

const appDir = path.resolve(process.cwd(), "src/app");

describe("平台壳", () => {
  it("事件总线按类型投递，退订后不再收到", () => {
    const bus = createEventBus<{ ping: { n: number } }>();
    const seen: number[] = [];
    const off = bus.on("ping", (payload) => {
      seen.push(payload.n);
    });
    bus.emit("ping", { n: 1 });
    off();
    bus.emit("ping", { n: 2 });
    expect(seen).toEqual([1]);
  });

  it("登记十四个模块，重复登记不追加", () => {
    resetPlatformForTests();
    const seen: string[] = [];
    const off = platformBus.on("module.registered", (payload) => {
      seen.push(payload.id);
    });
    registerPlatform();
    registerPlatform();
    off();
    expect(listModules().map((item) => item.id)).toEqual([
      "content",
      "asset",
      "graph",
      "admin",
      "demand",
      "studio",
      "delivery",
      "media",
      "radar",
      "structure",
      "video",
      "model-cost",
      "ai-news",
      "capture",
      "ingest",
    ]);
    expect(seen).toEqual([
      "content",
      "asset",
      "graph",
      "admin",
      "demand",
      "studio",
      "delivery",
      "media",
      "radar",
      "structure",
      "video",
      "model-cost",
      "ai-news",
      "capture",
      "ingest",
    ]);
  });

  it("导航、路由文件、技能与只读工具名和现有契约对齐", () => {
    resetPlatformForTests();
    registerPlatform();

    const routes = routeCatalog(PLATFORM_MODULES);
    expect(duplicateRoutes(PLATFORM_MODULES)).toEqual([]);
    for (const entry of routes) {
      expect(fs.existsSync(path.join(appDir, entry.route)), entry.route).toBe(true);
    }

    const skills = listSkills(listModules());
    expect(skills[0]).toBe(philosophySkill);
    expect(skills.map((item) => item.id)).toEqual([
      "ai-native-philosophy",
      "content.search",
      "asset.read",
      "graph.query",
      "admin.inspect",
      "demand.record",
      "studio.generate",
      "studio.list",
      "studio.revenue",
      "studio.sales-feedback",
      "delivery.channels",
      "delivery.analysis",
      "delivery.listing_assets",
      "media.plan",
      "media.publish",
      "media.leads",
      "media.comments",
      "radar.scan",
      "radar.keyword-cloud",
      "structure.templates",
      "video.storyboard",
      "model-cost.summary",
      "ai-news.latest",
      "capture.fetch",
      "capture.convert",
      "ingest.daily",
      "ingest.run",
    ]);

    const tools = collectModuleTools(listModules());
    expect(tools.map((item) => item.name).sort()).toEqual([...agentToolNames].sort());
    expect(new Set(tools.map((item) => item.name)).size).toBe(tools.length);
  });

  it("旧路径导出的函数就是模块里的同一函数", () => {
    expect(getObject).toBe(getObjectFromModule);
    expect(searchContent).toBe(searchFromModule);
    expect(getGraphNeighborhood).toBe(neighborhoodFromModule);
    expect(loadAdminOverview).toBe(overviewFromModule);
  });
});
