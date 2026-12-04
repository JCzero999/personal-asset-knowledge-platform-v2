import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * 阶段 3 的边界：core 与其它模块不依赖某个业务模块的 logic。
 * 跨模块只允许停在 `src/shared/contracts`。旧路径 shim 不算第二个实现。
 */

const SRC = path.resolve(process.cwd(), "src");
type ModuleId = "content" | "asset" | "graph" | "admin";

const KERNEL_SERVICES = new Set([
  "@/server/services/vocabulary-service",
  "@/server/services/audit-service",
  "@/server/services/user-service",
  "@/server/services/llm-settings-service",
  "@/server/services/model-endpoint-probe",
]);

const SHIM_FILES = new Set([
  "src/server/services/content-service.ts",
  "src/server/services/parse-service.ts",
  "src/server/services/sync-service.ts",
  "src/server/services/search-service.ts",
  "src/server/services/lexical-search-service.ts",
  "src/server/services/object-service.ts",
  "src/server/services/asset-service.ts",
  "src/server/services/asset-ai.ts",
  "src/server/services/lifecycle-service.ts",
  "src/server/services/knowledge-pack-service.ts",
  "src/server/services/usage-service.ts",
  "src/server/services/reassess-service.ts",
  "src/lib/lifecycle-score.ts",
  "src/lib/knowledge-pack.ts",
  "src/server/services/graph-service.ts",
  "src/server/services/graph-answer-service.ts",
  "src/server/services/admin-service.ts",
  "src/server/services/value-metrics-service.ts",
]);

const SPECIFIER = /(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g;

interface ImportRef {
  file: string;
  spec: string;
  resolved: string | null;
}

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) files.push(full);
  }
  return files;
}

function rel(file: string): string {
  return path.relative(SRC, file).split(path.sep).join("/");
}

function moduleOf(file: string): ModuleId | null {
  const match = /^modules\/(content|asset|graph|admin)\//.exec(rel(file));
  return match ? (match[1] as ModuleId) : null;
}

function logicOwner(file: string): ModuleId | null {
  const match = /^modules\/(content|asset|graph|admin)\/logic\//.exec(rel(file));
  return match ? (match[1] as ModuleId) : null;
}

function resolveSpecifier(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(fromFile), spec);
  else return null;

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function importsOf(file: string): ImportRef[] {
  const text = fs.readFileSync(file, "utf8");
  const refs: ImportRef[] = [];
  for (const match of text.matchAll(SPECIFIER)) {
    const spec = match[1];
    refs.push({ file, spec, resolved: resolveSpecifier(file, spec) });
  }
  return refs;
}

function isContract(file: string): boolean {
  return rel(file).startsWith("shared/contracts/");
}

describe("模块边界", () => {
  const files = walk(SRC);
  const imports = files.flatMap((file) => importsOf(file));

  it("只有本模块、contracts 和兼容 shim 可以引用 logic", () => {
    const violations: string[] = [];
    for (const item of imports) {
      if (!item.resolved) continue;
      const owner = logicOwner(item.resolved);
      if (!owner) continue;
      const home = moduleOf(item.file);
      const from = `src/${rel(item.file)}`;
      const allowed =
        home === owner ||
        isContract(item.file) ||
        SHIM_FILES.has(from);
      if (!allowed) {
        violations.push(`${from} -> ${item.spec}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("业务模块不引用别的模块，平台服务只限共享内核", () => {
    const violations: string[] = [];
    for (const file of files) {
      const home = moduleOf(file);
      if (!home) continue;
      for (const item of importsOf(file)) {
        if (item.spec.startsWith("@/modules/")) {
          violations.push(`${rel(file)} 引用了 ${item.spec}`);
        }
        if (item.resolved) {
          const other = moduleOf(item.resolved);
          if (other && other !== home) {
            violations.push(`${rel(file)} 解析到模块 ${other}`);
          }
        }
        if (item.spec.startsWith("@/server/services/") && !KERNEL_SERVICES.has(item.spec)) {
          violations.push(`${rel(file)} 引用了 ${item.spec}`);
        }
        if (item.spec === "@/lib/lifecycle-score" || item.spec === "@/lib/knowledge-pack") {
          violations.push(`${rel(file)} 引用了兼容 shim ${item.spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("core 不进入业务 logic、服务实现或组件", () => {
    const violations: string[] = [];
    for (const file of files.filter((item) => rel(item).startsWith("core/"))) {
      for (const item of importsOf(file)) {
        if (item.spec.includes("@/modules/") && !/\/manifest$/.test(item.spec)) {
          violations.push(`${rel(file)} -> ${item.spec}`);
        }
        if (item.spec.includes("@/server/services") || item.spec.includes("@/components/")) {
          violations.push(`${rel(file)} -> ${item.spec}`);
        }
        if (item.resolved && logicOwner(item.resolved)) {
          violations.push(`${rel(file)} 解析到 ${rel(item.resolved)}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("从 core 和其它模块出发，不穿过 contracts 就到不了别的 logic", () => {
    const byFile = new Map<string, ImportRef[]>();
    for (const file of files) byFile.set(file, importsOf(file));

    const violations: string[] = [];
    const starts = files.filter((file) => rel(file).startsWith("core/") || moduleOf(file));

    for (const start of starts) {
      const home = moduleOf(start);
      const seen = new Set<string>([start]);
      const queue = [start];
      while (queue.length > 0) {
        const current = queue.pop() as string;
        for (const item of byFile.get(current) ?? []) {
          if (!item.resolved || seen.has(item.resolved)) continue;
          if (isContract(item.resolved)) continue;
          const owner = logicOwner(item.resolved);
          if (owner && owner !== home) {
            violations.push(`src/${rel(start)} 能到达 ${rel(item.resolved)}`);
            continue;
          }
          seen.add(item.resolved);
          queue.push(item.resolved);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("contracts 只重新导出一个 logic 文件", () => {
    const contractDir = path.join(SRC, "shared/contracts");
    const contractFiles = fs.readdirSync(contractDir).filter((name) => name.endsWith(".ts"));
    expect(contractFiles.length).toBeGreaterThan(0);
    for (const name of contractFiles) {
      const file = path.join(contractDir, name);
      const specs = importsOf(file).map((item) => item.spec);
      expect(specs, name).toHaveLength(1);
      expect(specs[0], name).toMatch(/^@\/modules\/(content|asset|graph|admin)\/logic\//);
    }
  });
});
