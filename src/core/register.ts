import { platformBus } from "@/core/events/bus";
import { clearModulesForTests, registerModule } from "@/core/modules/registry";
import { adminManifest } from "@/modules/admin/manifest";
import { assetManifest } from "@/modules/asset/manifest";
import { contentManifest } from "@/modules/content/manifest";
import { graphManifest } from "@/modules/graph/manifest";

/** 阶段 3 的四个模块。顺序按计划书写，不是运行时依赖拓扑。 */
export const PLATFORM_MODULES = [
  contentManifest,
  assetManifest,
  graphManifest,
  adminManifest,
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
