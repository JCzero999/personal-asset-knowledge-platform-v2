import type { ModuleManifest } from "@/core/modules/types";

export interface CollectedTool {
  moduleId: ModuleManifest["id"];
  name: string;
}

/**
 * 工具收集器：把各模块清单里的只读工具名收成一份目录。
 * 真正的 HTTP 调度仍在 `src/server/agent-tools`，这里不调用任何工具。
 */
export function collectModuleTools(manifests: readonly ModuleManifest[]): CollectedTool[] {
  return manifests.flatMap((manifest) =>
    manifest.tools.map((name) => ({ moduleId: manifest.id, name })),
  );
}
