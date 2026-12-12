/**
 * 手工跑一轮内容入库（ADR-136）。
 *
 * 用法：
 *   npm run ingest:run -- --dry-run         只抓取与统计，不写库、不调模型
 *   npm run ingest:run                      真实入库、AI 初判、转草稿、入评分队列
 *   npm run ingest:run -- --limit 5         每个源最多取 5 条
 *   npm run ingest:run -- --min-score 70    初判通过线
 *   npm run ingest:run -- --owner <sub>     指定主人 sub（默认读 OPS_OWNER_SUB）
 *   npm run ingest:run -- --repair-drafts --owner <sub>
 *                                            只修复历史 status=draft 草稿
 *
 * 不新增常驻进程；真实运行需要本机桥接（9400）与已绑定大模型。
 */
import { openDatabase } from "../src/server/db/client";
import { resolveOwnerActor } from "../src/modules/media";
import { repairIngestDrafts, runIngest } from "../src/modules/ingest";
import type { ActorContext } from "../src/server/authz";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走。
}

interface CliOptions {
  dryRun: boolean;
  repairDrafts: boolean;
  owner: string | null;
  limit: number | null;
  minScore: number | null;
  repoOverrides: string[];
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    dryRun: false,
    repairDrafts: false,
    owner: null,
    limit: null,
    minScore: null,
    repoOverrides: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--repair-drafts") {
      options.repairDrafts = true;
      continue;
    }
    if (arg === "--repo") {
      const value = argv[index + 1]?.trim();
      if (value) options.repoOverrides.push(value);
      index += 1;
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
          "npm run ingest:run -- --repair-drafts --owner SUB [--repo owner/repo]",
          "  --dry-run   只抓取与统计，不写库、不调模型",
          "  --repair-drafts  修复历史 status=draft 草稿（写 ingest.repair 审计与 ingest_runs）",
          "  --repo owner/repo  赞助位解析失败时的显式仓库兜底",
          "  --limit N   每个源最多取多少条（默认 10）；修复时最多处理 N 条草稿",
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

    if (options.repairDrafts) {
      if (options.dryRun) {
        throw new Error("--repair-drafts 不支持 --dry-run；它本来就会写审计与修复记录");
      }
      const report = await repairIngestDrafts(handle.db, actor, {
        limit: options.limit ?? undefined,
        repoOverrides: options.repoOverrides,
      });
      console.log("");
      console.log(
        `历史草稿修复：${report.status} · 检查 ${report.checked} · 修复 ${report.repaired} · 未变 ${report.unchanged} · 失败 ${report.failed}`,
      );
      for (const item of report.items) {
        if (item.status === "repaired" && item.after) {
          console.log(
            `- 修复 ${item.itemId} → ${item.objectId}：标题「${item.before.title}」→「${item.after.title}」，分类 ${item.before.categoryCode ?? "null"} → ${item.after.categoryCode}，标签 [${item.before.tags.join("、")}] → [${item.after.tags.join("、")}]`,
          );
        } else if (item.status === "failed") {
          console.log(`- 失败 ${item.itemId}：${item.reason ?? "未知原因"}`);
        } else {
          console.log(`- 未变 ${item.itemId}：${item.objectId}`);
        }
      }
      console.log(`运行记录：${report.runId}`);
      process.exitCode = report.failed > 0 ? 1 : 0;
      return;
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
