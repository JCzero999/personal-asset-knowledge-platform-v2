import type { AiNewsHttpClient } from "@/modules/ai-news";
import { enqueueUnscoredAssets } from "@/modules/asset";
import type { AppDatabase } from "@/server/db/client";
import type { ActorContext } from "@/server/authz";
import {
  INGEST_DEFAULT_MAX_ASSESS,
  INGEST_DEFAULT_MAX_DRAFTS,
  INGEST_DEFAULT_MIN_SCORE,
  INGEST_DEFAULT_PER_SOURCE,
  INGEST_SOURCE_LABEL,
  type IngestRunReport,
  type IngestRunStatus,
  type IngestSourceRunView,
} from "@/lib/ingest";
import type { AssetAiDeps } from "@/shared/contracts/asset-ai";
import { writeAudit } from "@/server/services/audit-service";

import { assessIngestItem } from "./ai";
import {
  fetchAihotSource,
  fetchBridgeSource,
  type IngestBridgeClient,
} from "./collect";
import { convertIngestItemToDraft } from "./convert";
import {
  applyIngestAssessment,
  insertIngestItems,
  listPassedUndraftedItems,
  listPendingAssessmentItems,
  markIngestAssessmentFailed,
  markIngestItemFailed,
  recordIngestRun,
} from "./store";
import type { IngestItemInput, IngestSourceFetch } from "./types";

/**
 * 跑一轮「抓取 → 去重 → AI 初判 → 转草稿 → 接入评分队列」（ADR-136）。
 *
 * 三个源各自失败互不拖累；AI 初判一次运行有上限，控制费用；转草稿后
 * 只把新草稿放进既有生命周期队列，不代替生命周期打分，也不新增人工步骤。
 * `dryRun` 只抓取与统计，不写库、不调模型。
 */

export interface RunIngestOptions {
  trigger: "schedule" | "manual";
  now?: Date;
  dryRun?: boolean;
  /** 平台范围暂停时按源关闭；AI Hot 跟 `news`，GitHub / HF 跟 `radar`。 */
  allowAihot?: boolean;
  allowBrowser?: boolean;
  aihotClient?: AiNewsHttpClient;
  bridgeClient?: IngestBridgeClient | null;
  deps?: AssetAiDeps;
  perSource?: number;
  maxAssess?: number;
  maxDrafts?: number;
  minScore?: number;
}

function emptySourceView(
  source: keyof typeof INGEST_SOURCE_LABEL,
  status: IngestRunStatus,
  reason: string | null,
): IngestSourceRunView {
  return {
    source,
    status,
    fetched: 0,
    inserted: 0,
    duplicates: 0,
    skipped: status === "skipped" ? 1 : 0,
    failed: status === "failed" ? 1 : 0,
    news: 0,
    reason,
  };
}

function reasonFromFetch(result: IngestSourceFetch): string | null {
  return result.reason ? `${INGEST_SOURCE_LABEL[result.source]}：${result.reason}` : null;
}

function overallStatus(
  sources: readonly IngestSourceRunView[],
  extraFailures: number,
): IngestRunStatus {
  const ran = sources.filter((source) => source.status !== "skipped");
  if (ran.length === 0) return "skipped";

  const failed = sources.filter((source) => source.status === "failed").length;
  const ok = sources.filter((source) => source.status === "ok").length;

  if (failed > 0 && ok === 0 && extraFailures === 0) return "failed";
  if (failed > 0 || extraFailures > 0) return "partial";
  return "ok";
}

export async function runIngest(
  db: AppDatabase,
  actor: ActorContext,
  options: RunIngestOptions,
): Promise<IngestRunReport> {
  const now = options.now ?? new Date();
  const startedAt = now.toISOString();
  const perSource = Math.max(1, options.perSource ?? INGEST_DEFAULT_PER_SOURCE);
  const maxAssess = Math.max(0, options.maxAssess ?? INGEST_DEFAULT_MAX_ASSESS);
  const maxDrafts = Math.max(0, options.maxDrafts ?? INGEST_DEFAULT_MAX_DRAFTS);
  const minScore = Math.min(100, Math.max(0, options.minScore ?? INGEST_DEFAULT_MIN_SCORE));
  const dryRun = options.dryRun === true;

  const sourceViews: IngestSourceRunView[] = [];
  const fetchedItems: Array<{ source: IngestSourceFetch["source"]; items: IngestItemInput[] }> = [];

  if (options.allowAihot === false) {
    sourceViews.push(emptySourceView("aihot", "skipped", "AI 热点范围已暂停"));
  } else {
    const result = await fetchAihotSource({
      now,
      client: options.aihotClient,
      limit: perSource,
    });
    fetchedItems.push({ source: result.source, items: result.items });
    sourceViews.push({
      source: result.source,
      status: result.status,
      fetched: result.items.length,
      inserted: 0,
      duplicates: 0,
      skipped: result.status === "skipped" ? 1 : 0,
      failed: result.status === "failed" ? 1 : 0,
      news: 0,
      reason: reasonFromFetch(result),
    });
  }

  const browserSources = ["github_trending", "hf_papers"] as const;
  for (const source of browserSources) {
    if (options.allowBrowser === false) {
      sourceViews.push(emptySourceView(source, "skipped", "内容采集范围已暂停"));
      continue;
    }
    const result = await fetchBridgeSource(source, {
      now,
      client: options.bridgeClient,
      limit: perSource,
    });
    fetchedItems.push({ source: result.source, items: result.items });
    sourceViews.push({
      source: result.source,
      status: result.status,
      fetched: result.items.length,
      inserted: 0,
      duplicates: 0,
      skipped: result.status === "skipped" ? 1 : 0,
      failed: result.status === "failed" ? 1 : 0,
      news: 0,
      reason: reasonFromFetch(result),
    });
  }

  const fetchedTotal = sourceViews.reduce((sum, source) => sum + source.fetched, 0);

  if (dryRun) {
    const finishedAt = new Date(now.getTime()).toISOString();
    return {
      at: finishedAt,
      trigger: options.trigger,
      status: overallStatus(sourceViews, 0),
      fetched: fetchedTotal,
      inserted: 0,
      duplicates: 0,
      passed: 0,
      rejected: 0,
      news: 0,
      drafted: 0,
      failed: 0,
      reason: sourceViews
        .map((source) => source.reason)
        .filter((reason): reason is string => Boolean(reason))
        .join("；")
        .slice(0, 300) || null,
      durationMs: 0,
      sources: sourceViews,
      dryRun: true,
    };
  }

  // 1) 入库与三层去重。
  for (const entry of fetchedItems) {
    if (entry.items.length === 0) continue;
    const view = sourceViews.find((source) => source.source === entry.source);
    if (!view) continue;
    const result = insertIngestItems(db, actor.sub, entry.items, now);
    view.inserted = result.inserted;
    view.duplicates = result.duplicates;
  }

  let passed = 0;
  let rejected = 0;
  let news = 0;
  let drafted = 0;
  let extraFailures = 0;
  const extraReasons: string[] = [];

  // 2) AI 初判：每次最多一批，失败记原因，下一天还能再试。
  const pending = listPendingAssessmentItems(db, actor.sub, maxAssess);
  for (const item of pending) {
    const input: IngestItemInput = {
      source: item.source,
      url: item.url,
      urlKey: item.url,
      title: item.title,
      titleHash: "",
      summary: item.summary,
      bodyText: item.bodyText,
      author: null,
      publishedAt: null,
      signals: {},
      raw: {},
      fetchedAt: startedAt,
    };

    try {
      const assessment = await assessIngestItem(db, input, options.deps, now.toISOString());
      const outcome = applyIngestAssessment(db, item.id, assessment, minScore, now.toISOString());
      if (outcome === "passed") {
        passed += 1;
      } else if (outcome === "news") {
        news += 1;
        const view = sourceViews.find((source) => source.source === item.source);
        if (view) view.news += 1;
      } else {
        rejected += 1;
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      markIngestAssessmentFailed(db, item.id, reason, now.toISOString());
      extraFailures += 1;
      extraReasons.push(`初判失败：${reason}`);
    }
  }

  // 3) 通过阈值的 evergreen 条目转成外库资产草稿；词表预算按整轮累计。
  const passedItems = listPassedUndraftedItems(db, actor.sub, maxDrafts);
  let usedNewTags = 0;
  let usedNewCategories = 0;
  for (const item of passedItems) {
    try {
      const converted = await convertIngestItemToDraft(
        db,
        actor,
        item,
        options.deps,
        now,
        { usedNewTags, usedNewCategories },
      );
      usedNewTags += converted.createdTags.length;
      usedNewCategories += converted.createdCategories.length;
      drafted += 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      markIngestItemFailed(db, item.id, reason, now.toISOString());
      extraFailures += 1;
      extraReasons.push(`转草稿失败：${reason}`);
    }
  }

  // 4) 交给既有生命周期：只入队未打分外库资产，不改评分规则。
  if (drafted > 0) {
    enqueueUnscoredAssets(db, { ownerSub: actor.sub, now: now.toISOString(), limit: drafted });
  }

  const finishedAt = new Date().toISOString();
  const status = overallStatus(sourceViews, extraFailures);
  const reasons = [
    ...sourceViews.map((source) => source.reason).filter((reason): reason is string => Boolean(reason)),
    ...extraReasons,
  ];
  const reason = reasons.length > 0 ? reasons.join("；").slice(0, 300) : null;

  const inserted = sourceViews.reduce((sum, source) => sum + source.inserted, 0);
  const duplicates = sourceViews.reduce((sum, source) => sum + source.duplicates, 0);
  const failed = sourceViews.reduce((sum, source) => sum + source.failed, 0) + extraFailures;

  const report = recordIngestRun(db, {
    ownerSub: actor.sub,
    trigger: options.trigger,
    status,
    sources: sourceViews,
    fetched: fetchedTotal,
    inserted,
    duplicates,
    passed,
    rejected,
    news,
    drafted,
    failed,
    reason,
    startedAt,
    finishedAt,
    durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)),
  });

  writeAudit(db, {
    actor,
    action: "ingest.run",
    targetType: "ingest_run",
    targetId: report.id,
    detail: {
      trigger: options.trigger,
      status,
      fetched: fetchedTotal,
      inserted,
      duplicates,
      passed,
      rejected,
      news,
      drafted,
      failed,
    },
    createdAt: finishedAt,
  });

  return {
    at: finishedAt,
    trigger: options.trigger,
    status,
    fetched: fetchedTotal,
    inserted,
    duplicates,
    passed,
    rejected,
    news,
    drafted,
    failed,
    reason,
    durationMs: report.durationMs,
    sources: sourceViews,
    dryRun: false,
  };
}
