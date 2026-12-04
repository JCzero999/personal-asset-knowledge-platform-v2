import type { ModuleManifest } from "@/core/modules/types";

export interface RouteOwnership {
  moduleId: ModuleManifest["id"];
  route: string;
}

/** 路由归属表。Next.js 仍按 `src/app` 派发，这张表不拦截请求。 */
export function routeCatalog(manifests: readonly ModuleManifest[]): RouteOwnership[] {
  return manifests.flatMap((manifest) =>
    manifest.routes.map((route) => ({ moduleId: manifest.id, route })),
  );
}

export function duplicateRoutes(manifests: readonly ModuleManifest[]): string[] {
  const seen = new Map<string, ModuleManifest["id"]>();
  const duplicates: string[] = [];
  for (const entry of routeCatalog(manifests)) {
    const owner = seen.get(entry.route);
    if (owner && owner !== entry.moduleId) duplicates.push(entry.route);
    else seen.set(entry.route, entry.moduleId);
  }
  return duplicates;
}
