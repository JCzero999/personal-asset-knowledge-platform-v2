/**
 * 手工跑一轮内容入库（ADR-136）。
 *
 * 用法：
 *   npm run ingest:run -- --dry-run         只抓取与统计，不写库、不调模型
 *   npm run ingest:run                      真实入库、AI 初判、转草稿、入评分队列
 *   npm run ingest:run -- --limit 5         每个源最多取 5 条
 *   npm run ingest:run -- --min-score 70    初判通过线
 *   npm run ingest:run -- --owner <sub>     指定主人 sub（默认读 OPS_OWNER_SUB）
 *
 * 不新增常驻进程；真实运行需要本机桥接（9400）与已绑定大模型。
 */
import { openDatabase } from "../src/server/db/client";
import { resolveOwnerActor } from "../src/modules/media";
import { runIngest } from "../src/modules/ingest";
import type { ActorContext } from "../src/server/authz";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走。
}

interface CliOptions {
  dryRun: boolean;
  owner: string | null;
  limit: number | null;
  minScore: number | null;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { dryRun: false, owner: null, limit: null, minScore: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--owner") {
      options.owner = argv[index + 1]?.trim() || null;
      index += 1;
      continue;
    }
    if (arg === "--limit") {
      const value = Number(argv[index + 1]);
      options.limit = Number.isInteger(value) && value > 0 ? value : null;
      index += 1;
      continue;
    }
    if (arg === "--min-score") {
      const value = Number(argv[index + 1]);
      options.minScore = Number.isFinite(value) ? value : null;
      index += 1;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "npm run ingest:run -- [--dry-run] [--limit N] [--min-score N] [--owner SUB]",
          "  --dry-run   只抓取与统计，不写库、不调模型",
          "  --limit N   每个源最多取多少条（默认 10）",
          "  --min-score N  初判通过线（默认 60）",
          "  --owner SUB 主人 sub；默认读 OPS_OWNER_SUB",
        ].join("\n"),
      );
      process.exit(0);
    }
    console.log(`忽略不认识的参数：${arg}`);
  }
  return options;
}

function syntheticActor(): ActorContext {
  return { sub: "ingest-cli-dry-run", userId: null, permissions: [] };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const dbFile = process.env.DATABASE_PATH?.trim() || "data/app.db";

  // dry-run 不读写真实库；用内存库满足模块签名，迁移确保代码与表结构一起验。
  const handle = openDatabase({ file: options.dryRun ? ":memory:" : dbFile });
  try {
    let actor: ActorContext;
    if (options.dryRun) {
      actor = syntheticActor();
    } else {
      const owner = options.owner || process.env.OPS_OWNER_SUB?.trim();
      if (!owner) {
        throw new Error("没有指定主人：设置 OPS_OWNER_SUB 或加 --owner <sub>");
      }
      actor = resolveOwnerActor(handle.db, owner);
    }

    const report = await runIngest(handle.db, actor, {
      trigger: "manual",
      dryRun: options.dryRun,
      perSource: options.limit ?? undefined,
      minScore: options.minScore ?? undefined,
    });

    console.log("");
    console.log(`内容入库${report.dryRun ? "（dry-run，未写库）" : ""}：${report.status}`);
    console.log(
      `抓取 ${report.fetched} · 新增 ${report.inserted} · 去重 ${report.duplicates} · 通过 ${report.passed} · 新闻池 ${report.news} · 只存档 ${report.rejected} · 转草稿 ${report.drafted} · 失败 ${report.failed}`,
    );
    for (const source of report.sources) {
      console.log(
        `- ${source.source}: ${source.status} 抓取 ${source.fetched} / 新增 ${source.inserted} / 去重 ${source.duplicates} / 新闻池 ${source.news}${source.reason ? ` · ${source.reason}` : ""}`,
      );
    }
    if (report.reason) console.log(`原因：${report.reason}`);
    process.exitCode = report.status === "failed" ? 1 : 0;
  } finally {
    handle.close();
  }
}

main().catch((error) => {
  console.error("内容入库失败：", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
