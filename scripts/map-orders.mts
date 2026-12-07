/**
 * 一次性回填历史订单的 listing 归因（自闭环第 5a 项）。
 *
 * 默认 dry-run，只读库并打印汇总；确认无误后加 `--apply` 才写库。
 * 只处理本机工具同步进来的订单，手工记账的记录不猜。
 *
 * 跑法：
 *   npm run delivery:map-orders
 *   npm run delivery:map-orders -- --apply
 */
import { formatFen } from "../src/lib/commerce";
import { backfillOrderAttribution, type OrderAttributionItem } from "../src/modules/delivery";
import { resolveOwnerActor } from "../src/modules/media";
import { openDatabase } from "../src/server/db/client";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走；OPS_OWNER_SUB 有默认值。
}

const args = new Set(process.argv.slice(2));
const dryRun = !args.has("--apply");
const ownerSub = process.env.OPS_OWNER_SUB || "gdv8t04dw4ca";
const dbFile = process.env.APP_DB_FILE || "data/app.db";

function describe(item: OrderAttributionItem): string {
  const by = item.externalOrderId ? `订单 ${item.externalOrderId}` : "无订单号";
  const title = item.title ? `「${item.title}」` : "（无商品标题）";
  if (item.reason === "multiple_candidates") {
    return `${by} ${title}：命中多条，${item.candidates.map((candidate) => candidate.title).join(" / ")}`;
  }
  if (item.reason === "low_confidence") {
    return `${by} ${title}：低置信候选，${item.candidates.map((candidate) => candidate.title).join(" / ")}`;
  }
  if (item.reason === "no_title") return `${by}：订单没有商品标题`;
  return `${by} ${title}：没有匹配的 listing`;
}

const handle = openDatabase({ file: dbFile, migrate: false });
try {
  const actor = resolveOwnerActor(handle.db, ownerSub);
  const run = backfillOrderAttribution(handle.db, actor, { dryRun });

  console.log(
    `订单归因回填 · ${dryRun ? "dry-run（不写库）" : "已写库"} · 主人 ${ownerSub} · 库 ${dbFile}`,
  );
  console.log(`查看同步订单：${run.scanned}`);
  console.log(`命中（唯一高置信）：${run.matched}`);
  console.log(`实际写入：${run.newlyAttributed}`);
  console.log(`已归因跳过：${run.alreadyAttributed}`);
  console.log(`待人工确认：${run.pending}`);
  console.log(`未匹配：${run.unmatched}`);
  console.log(`手工记账跳过：${run.manualSkipped}`);

  if (run.matchedItems.length > 0) {
    console.log("\n命中明细：");
    for (const item of run.matchedItems) {
      const by = item.externalOrderId ? `订单 ${item.externalOrderId}` : "无订单号";
      console.log(
        `  ${by} ${item.title ? `「${item.title}」` : "（无标题）"} → ${item.matchedListingTitle}（${formatFen(item.amountFen)}）`,
      );
    }
  }
  if (run.pendingItems.length > 0) {
    console.log("\n待人工确认：");
    for (const item of run.pendingItems) console.log(`  ${describe(item)}`);
  }
  if (run.unmatchedItems.length > 0) {
    console.log("\n未匹配：");
    for (const item of run.unmatchedItems) console.log(`  ${describe(item)}`);
  }

  if (dryRun && run.matched > 0) {
    console.log("\n确认无误后运行：npm run delivery:map-orders -- --apply");
  }
} finally {
  handle.close();
}
