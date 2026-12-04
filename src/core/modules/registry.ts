import { platformBus } from "@/core/events/bus";
import type { ModuleManifest } from "@/core/modules/types";

const modules = new Map<ModuleManifest["id"], ModuleManifest>();

/** 同一份清单重复注册视为成功，换一份同 id 的清单则失败。 */
export function registerModule(manifest: ModuleManifest): void {
  const existing = modules.get(manifest.id);
  if (existing) {
    if (existing === manifest) return;
    throw new Error(`模块 ${manifest.id} 已注册`);
  }
  modules.set(manifest.id, manifest);
  platformBus.emit("module.registered", { id: manifest.id });
}

export function listModules(): readonly ModuleManifest[] {
  return [...modules.values()];
}

export function getModule(id: ModuleManifest["id"]): ModuleManifest | undefined {
  return modules.get(id);
}

/** 测试复位。业务启动路径不调用。 */
export function clearModulesForTests(): void {
  modules.clear();
}
