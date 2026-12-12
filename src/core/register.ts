import { platformBus } from "@/core/events/bus";
import { clearModulesForTests, registerModule } from "@/core/modules/registry";
import { adminManifest } from "@/modules/admin/manifest";
import { aiNewsManifest } from "@/modules/ai-news/manifest";
import { assetManifest } from "@/modules/asset/manifest";
import { captureManifest } from "@/modules/capture/manifest";
import { contentManifest } from "@/modules/content/manifest";
import { deliveryManifest } from "@/modules/delivery/manifest";
import { demandManifest } from "@/modules/demand/manifest";
import { graphManifest } from "@/modules/graph/manifest";
import { ingestManifest } from "@/modules/ingest/manifest";
import { mediaManifest } from "@/modules/media/manifest";
import { modelCostManifest } from "@/modules/model-cost/manifest";
import { radarManifest } from "@/modules/radar/manifest";
import { studioManifest } from "@/modules/studio/manifest";
import { structureManifest } from "@/modules/structure/manifest";
import { videoManifest } from "@/modules/video/manifest";

/** 阶段 3 的四个模块，加上阶段 5 之后的需求、生成、交付、自媒体运营、选题雷达、结构模板、AI 热点、内容抓取与内容入库。顺序不是运行时依赖。 */
export const PLATFORM_MODULES = [
  contentManifest,
  assetManifest,
  graphManifest,
  adminManifest,
  demandManifest,
  studioManifest,
  deliveryManifest,
  mediaManifest,
  radarManifest,
  structureManifest,
  videoManifest,
  modelCostManifest,
  aiNewsManifest,
  captureManifest,
  ingestManifest,
] as const;

let registered = false;

/** 把清单放进注册表。重复调用不做第二次登记，也不发第二次事件。 */
export function registerPlatform(): void {
  if (registered) return;
  registered = true;
  for (const manifest of PLATFORM_MODULES) {
    registerModule(manifest);
  }
}

/** 测试复位。业务启动路径不调用。 */
export function resetPlatformForTests(): void {
  registered = false;
  clearModulesForTests();
  platformBus.clear();
}
