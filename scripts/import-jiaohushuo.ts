/**
 * 把「姜胡说的知识库」导出的一批 Markdown 导入本项目（ADR-032 / ADR-036）。
 *
 * 用法（在项目根目录）：
 *   node scripts/import-jiaohushuo.ts seed <目录> [起始] [数量] [并发]
 *   node scripts/import-jiaohushuo.ts drive [秒数] [并发]
 *   node scripts/import-jiaohushuo.ts status
 *
 * seed 建作业并逐份上传；drive 并行推进（每个推进者一个认领号）。
 * 指定大类固定为「姜胡说知识库」，小类（标签）由 AI 判断；不自动提炼。
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { getDb } from "@/server/db/client";
import {
  actorForOwner,
  advanceImportOnce,
  createImportJob,
  getImportJob,
  uploadImportItem,
} from "@/server/services/import-service";
import { importItems, importJobs } from "@/server/db/schema";

const OWNER_SUB = process.env.IMPORT_OWNER_SUB ?? "gdv8t04dw4ca";
const CATEGORY = process.env.IMPORT_CATEGORY ?? "姜胡说知识库";

function loadEnv(): void {
  for (const file of [".env.local", ".env"]) {
    let raw = "";
    try {
      raw = readFileSync(path.resolve(process.cwd(), file), "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (process.env[key] !== undefined) continue;
      process.env[key] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
}

loadEnv();

const db = getDb();
const actor = actorForOwner(db, OWNER_SUB);

function files(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith(".md"))
    .sort()
    .map((name) => path.join(dir, name));
}

async function seed(dir: string, start: number, count: number, concurrency: number) {
  const all = files(dir);
  const slice = all.slice(start, start + count);
  if (slice.length === 0) throw new Error("没有可导入的文件");

  const job = createImportJob(db, actor, {
    name: `姜胡说知识库 · ${path.basename(dir)} ${start + 1}-${start + slice.length}`,
    autoExtract: false,
    category: CATEGORY,
  });
  console.log(`job ${job.id} category=${job.categoryCode} files=${slice.length}`);

  let index = 0;
  let ok = 0;
  let dup = 0;

  async function worker(label: number) {
    for (;;) {
      const at = index++;
      if (at >= slice.length) return;
      const file = slice[at];
      const bytes = readFileSync(file);
      const form = new FormData();
      form.append("file", new Blob([bytes], { type: "text/markdown" }), path.basename(file));
      try {
        const result = await uploadImportItem(db, actor, job.id, form);
        if (result.duplicate) dup++;
        else ok++;
        if ((ok + dup) % 20 === 0) console.log(`  uploaded ${ok + dup}/${slice.length} (dup ${dup})`);
      } catch (error) {
        console.error(`  [w${label}] ${path.basename(file)}: ${(error as Error).message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, (_, i) => worker(i + 1)));
  const view = getImportJob(db, actor, job.id);
  console.log(`done job=${job.id} ok=${ok} dup=${dup} total=${view.job.total}`);
}

async function drive(seconds: number, concurrency: number) {
  const deadline = Date.now() + seconds * 1_000;
  const done: Record<string, number> = {};

  async function runner(label: number) {
    for (;;) {
      if (Date.now() > deadline) return;
      const result = await advanceImportOnce(db, {}, { workerId: `driver-${process.pid}-${label}` });
      if (result.advanced) {
        const key = result.stage ?? "?";
        done[key] = (done[key] ?? 0) + 1;
        // 「等待主内容解析」也算推进过一次，但实际没做事：慢一点轮询，别把 CPU 打满。
        if (result.stage === "parsing") {
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      if (Date.now() > deadline) return;
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, (_, i) => runner(i + 1)));
  console.log("stages", JSON.stringify(done));
}

function status() {
  const jobs = db.select().from(importJobs).all();
  for (const job of jobs) {
    const items = db.select().from(importItems).all().filter((item) => item.jobId === job.id);
    const stages: Record<string, number> = {};
    for (const item of items) stages[item.stage] = (stages[item.stage] ?? 0) + 1;
    console.log(
      `${job.id} ${job.name} status=${job.status} total=${items.length} ${JSON.stringify(stages)}`,
    );
  }
}

async function main() {
  const [mode, a1, a2, a3, a4] = process.argv.slice(2);

  if (mode === "seed") {
    await seed(a1, Number(a2 ?? 0), Number(a3 ?? 100), Number(a4 ?? 3));
  } else if (mode === "drive") {
    await drive(Number(a1 ?? 300), Number(a2 ?? 6));
  } else if (mode === "status") {
    status();
  } else {
    console.log("usage: seed <dir> [start] [count] [concurrency] | drive [seconds] [concurrency] | status");
  }
}

void main();
