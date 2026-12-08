import { and, asc, desc, eq } from "drizzle-orm";

import { localDateKey } from "@/lib/commerce";
import {
  KEYWORD_CLOUD_MAX_WORDS,
  KEYWORD_CLOUD_REFRESH_COOLDOWN_MS,
  KEYWORD_CLOUD_WINDOW_MS,
  keywordCloudCategoryLabel,
  type KeywordCloudCategory,
  type KeywordCloudSnapshotView,
  type KeywordCloudSourceDoc,
  type KeywordCloudSourceKey,
  type KeywordCloudView,
  type KeywordCloudWordView,
} from "@/lib/keyword-cloud";
import { listAiNewsCloudSource } from "@/modules/ai-news";
import { listDemandCloudSource } from "@/modules/demand";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { keywordCloudSnapshots, settings } from "@/server/db/schema";

import { listRadarCloudSource } from "./candidates";
import {
  aiClassifyKeywords,
  classifyKeywordByRules,
  readCachedKeywordCategories,
  writeCachedKeywordCategories,
  type KeywordClassifyInput,
} from "./keyword-cloud-classify";
import { canonicalizeKeyword, isUsefulKeyword, tokenizeKeywordText } from "./keyword-cloud-tokenize";
import { readRadarSettings } from "./settings";

/**
 * 领域关键词词云（ADR-106，条目 47）。
 *
 * 数据只来自已有链路：AIHOT 精选 / 热榜、选题雷达候选、需求主题与手动
 * 关键词。不新增外部采集；不抓私域；不编词。
 *
 * 权重 = 频次 × 新鲜度（24h 内 1，7 天线性降到 0.4）× 来源权重
 * （精选 1.0 > 热榜 0.85 > 雷达 0.6 > 需求 0.5 > 手动 0.45），
 * 归一化到 0–1。每天生成一份快照；同日重算只覆盖当天的行。
 */

export const KEYWORD_CLOUD_LAST_RUN_KEY = "keyword-cloud:last_run";
export const KEYWORD_CLOUD_LAST_ATTEMPT_KEY = "keyword-cloud:last_attempt";
export const KEYWORD_CLOUD_LAST_GENERATED_KEY = "keyword-cloud:last_generated";

const SOURCE_WEIGHT: Record<KeywordCloudSourceKey, number> = {
  selected: 1,
  hot: 0.85,
  radar: 0.6,
  demand: 0.5,
  manual: 0.45,
};

const DAY_MS = 24 * 60 * 60 * 1000;

function readSetting(db: AppDatabase, key: string): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, key))
    .get();
  return row?.value ?? null;
}

function writeSetting(db: AppDatabase, key: string, value: string, actorSub: string, nowIso: string): void {
  db.insert(settings)
    .values({
      key,
      valueEncrypted: value,
      updatedAt: nowIso,
      updatedBy: actorSub,
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: { valueEncrypted: value, updatedAt: nowIso, updatedBy: actorSub },
    })
    .run();
}

function freshness(effectiveAt: string, now: Date): number {
  const time = Date.parse(effectiveAt);
  if (!Number.isFinite(time)) return 0.5;
  const age = now.getTime() - time;
  if (age <= DAY_MS) return 1;
  if (age >= KEYWORD_CLOUD_WINDOW_MS) return 0;
  return 1 - 0.6 * ((age - DAY_MS) / (KEYWORD_CLOUD_WINDOW_MS - DAY_MS));
}

interface Accumulator {
  word: string;
  key: string;
  score: number;
  docCount: number;
  sourceCounts: Record<KeywordCloudSourceKey, number>;
  lastSeenAt: string | null;
  contexts: string[];
  sourceCategories: string[];
}

function createAccumulator(word: string, key: string): Accumulator {
  return {
    word,
    key,
    score: 0,
    docCount: 0,
    sourceCounts: { selected: 0, hot: 0, radar: 0, demand: 0, manual: 0 },
    lastSeenAt: null,
    contexts: [],
    sourceCategories: [],
  };
}

function accumulateDoc(
  accumulators: Map<string, Accumulator>,
  doc: KeywordCloudSourceDoc,
  now: Date,
): void {
  if (!doc.title && !doc.summary) return;
  const factor = freshness(doc.effectiveAt, now);
  if (factor <= 0) return;
  // 标题重复一次：标题里的词比摘要更能代表今天在聊什么。
  const tokens = [
    ...tokenizeKeywordText(doc.title),
    ...tokenizeKeywordText(doc.title),
    ...tokenizeKeywordText(doc.summary),
  ];
  const weight = SOURCE_WEIGHT[doc.source] * factor;
  const seenInDoc = new Set<string>();

  for (const token of tokens) {
    if (!isUsefulKeyword(token)) continue;
    const canonical = canonicalizeKeyword(token);
    if (!canonical) continue;
    let acc = accumulators.get(canonical.key);
    if (!acc) {
      acc = createAccumulator(canonical.word, canonical.key);
      accumulators.set(canonical.key, acc);
    }
    acc.score += weight;
    if (!seenInDoc.has(canonical.key)) {
      seenInDoc.add(canonical.key);
      acc.docCount += 1;
      acc.sourceCounts[doc.source] += 1;
      if (acc.contexts.length < 3 && doc.title) acc.contexts.push(doc.title);
      if (acc.sourceCategories.length < 6 && doc.sourceCategory) {
        acc.sourceCategories.push(doc.sourceCategory);
      }
    }
    if (!acc.lastSeenAt || doc.effectiveAt > acc.lastSeenAt) {
      acc.lastSeenAt = doc.effectiveAt;
    }
  }
}

function accumulateManual(
  accumulators: Map<string, Accumulator>,
  keywords: readonly string[],
  nowIso: string,
): void {
  for (const keyword of keywords) {
    // 手动关键词也走抽词：「AI热点」拆成 AI / 热点，避免混合词整个丢失。
    const tokens = [...new Set(tokenizeKeywordText(keyword))];
    const candidates = tokens.length > 0 ? tokens : [keyword];
    for (const candidate of candidates) {
      if (!isUsefulKeyword(candidate)) continue;
      const canonical = canonicalizeKeyword(candidate);
      if (!canonical) continue;
      let acc = accumulators.get(canonical.key);
      if (!acc) {
        acc = createAccumulator(canonical.word, canonical.key);
        accumulators.set(canonical.key, acc);
      }
      acc.score += SOURCE_WEIGHT.manual;
      acc.docCount += 1;
      acc.sourceCounts.manual += 1;
      if (!acc.lastSeenAt) acc.lastSeenAt = nowIso;
    }
  }
}

export interface KeywordCloudClassifyResult {
  categories: Map<string, KeywordCloudCategory>;
  reason: string | null;
}

export type KeywordCloudClassifier = (
  items: KeywordClassifyInput[],
) => Promise<KeywordCloudClassifyResult>;

export interface GenerateKeywordCloudDeps {
  now?: Date;
  trigger?: "schedule" | "manual";
  /** 测试注入；默认走一次批量模型归类。 */
  classify?: KeywordCloudClassifier;
  fetchImpl?: typeof fetch;
}

export type KeywordCloudGenerateStatus = "ok" | "skipped" | "stale" | "failed";

export interface KeywordCloudGenerateResult {
  status: KeywordCloudGenerateStatus;
  reason: string | null;
  generatedAt: string | null;
  wordCount: number;
  snapshot: KeywordCloudSnapshotView | null;
}

function parseSourceStats(raw: string): Partial<Record<KeywordCloudSourceKey, number>> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Partial<Record<KeywordCloudSourceKey, number>> = {};
    for (const key of ["selected", "hot", "radar", "demand", "manual"] as const) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        out[key] = Math.round(value);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function readSnapshotForDate(
  db: AppDatabase,
  ownerSub: string,
  date: string,
  now: Date,
): KeywordCloudSnapshotView | null {
  const rows = db
    .select()
    .from(keywordCloudSnapshots)
    .where(
      and(
        eq(keywordCloudSnapshots.ownerSub, ownerSub),
        eq(keywordCloudSnapshots.localDate, date),
      ),
    )
    .orderBy(asc(keywordCloudSnapshots.rank), asc(keywordCloudSnapshots.word))
    .all();
  if (rows.length === 0) return null;
  const first = rows[0]!;
  const words: KeywordCloudWordView[] = rows.map((row) => ({
    word: row.word,
    normalized: row.normalized,
    category: row.category as KeywordCloudCategory,
    categoryLabel: keywordCloudCategoryLabel(row.category),
    weight: row.weight,
    rank: row.rank,
    sourceCount: row.sourceCount,
    sourceStats: parseSourceStats(row.sourceStats),
    lastSeenAt: row.lastSeenAt,
  }));
  return {
    date,
    generatedAt: first.generatedAt,
    trigger: first.trigger as "schedule" | "manual",
    stale: date !== localDateKey(now),
    words,
  };
}

/** 最新一份快照；没有时返回 null。 */
export function readLatestKeywordCloud(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): KeywordCloudSnapshotView | null {
  const latest = db
    .select({ localDate: keywordCloudSnapshots.localDate })
    .from(keywordCloudSnapshots)
    .where(eq(keywordCloudSnapshots.ownerSub, ownerSub))
    .orderBy(desc(keywordCloudSnapshots.localDate), desc(keywordCloudSnapshots.generatedAt))
    .limit(1)
    .get();
  if (!latest) return null;
  return readSnapshotForDate(db, ownerSub, latest.localDate, now);
}

/** 页面与 GET 接口共用：快照 + 当前关键词 + 刷新冷却。 */
export function readKeywordCloudView(
  db: AppDatabase,
  ownerSub: string,
  now: Date = new Date(),
): KeywordCloudView {
  const snapshot = readLatestKeywordCloud(db, ownerSub, now);
  const keywords = readRadarSettings(db, ownerSub).keywords;
  const lastAttempt = readSetting(db, KEYWORD_CLOUD_LAST_ATTEMPT_KEY);
  const attemptMs = lastAttempt ? Date.parse(lastAttempt) : Number.NaN;
  const remaining = Number.isFinite(attemptMs)
    ? Math.max(0, attemptMs + KEYWORD_CLOUD_REFRESH_COOLDOWN_MS - now.getTime())
    : 0;
  return {
    snapshot,
    keywords,
    cooldownRemainingMs: remaining,
    lastAttemptAt: lastAttempt,
  };
}

function latestSnapshotMeta(db: AppDatabase, ownerSub: string): { date: string; generatedAt: string } | null {
  const row = db
    .select({
      localDate: keywordCloudSnapshots.localDate,
      generatedAt: keywordCloudSnapshots.generatedAt,
    })
    .from(keywordCloudSnapshots)
    .where(eq(keywordCloudSnapshots.ownerSub, ownerSub))
    .orderBy(desc(keywordCloudSnapshots.localDate), desc(keywordCloudSnapshots.generatedAt))
    .limit(1)
    .get();
  return row ? { date: row.localDate, generatedAt: row.generatedAt } : null;
}

/**
 * 生成一份词云快照。
 *
 * - 手动触发受 5 分钟冷却；无论成功失败都记 last_attempt。
 * - 没有来源数据 / 只有旧数据时返回 stale，沿用上一份快照并说明原因。
 * - 同一天重算先删当天的行再插入，不碰旧日期历史。
 */
export async function generateKeywordCloud(
  db: AppDatabase,
  actor: ActorContext,
  deps: GenerateKeywordCloudDeps = {},
): Promise<KeywordCloudGenerateResult> {
  const now = deps.now ?? new Date();
  const trigger = deps.trigger ?? "manual";
  const nowIso = now.toISOString();
  const previous = readLatestKeywordCloud(db, actor.sub, now);

  if (trigger === "manual") {
    const lastAttempt = readSetting(db, KEYWORD_CLOUD_LAST_ATTEMPT_KEY);
    const attemptMs = lastAttempt ? Date.parse(lastAttempt) : Number.NaN;
    if (Number.isFinite(attemptMs) && now.getTime() - attemptMs < KEYWORD_CLOUD_REFRESH_COOLDOWN_MS) {
      return {
        status: "skipped",
        reason: "刷新太频繁，5 分钟后再试",
        generatedAt: previous?.generatedAt ?? null,
        wordCount: previous?.words.length ?? 0,
        snapshot: previous,
      };
    }
    writeSetting(db, KEYWORD_CLOUD_LAST_ATTEMPT_KEY, nowIso, actor.sub, nowIso);
  }

  const sinceIso = new Date(now.getTime() - KEYWORD_CLOUD_WINDOW_MS).toISOString();
  let docs: KeywordCloudSourceDoc[];
  try {
    docs = [
      ...listAiNewsCloudSource(db, sinceIso),
      ...listRadarCloudSource(db, actor.sub, sinceIso),
      ...listDemandCloudSource(db, sinceIso),
    ];
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : "读取词云来源失败",
      generatedAt: previous?.generatedAt ?? null,
      wordCount: previous?.words.length ?? 0,
      snapshot: previous,
    };
  }

  const manualKeywords = readRadarSettings(db, actor.sub).keywords;
  if (docs.length === 0 && manualKeywords.length === 0) {
    return {
      status: "skipped",
      reason: "还没有 AIHOT、雷达或需求数据，等每日采集后再生成",
      generatedAt: previous?.generatedAt ?? null,
      wordCount: previous?.words.length ?? 0,
      snapshot: previous,
    };
  }

  const latestSourceAt = docs.reduce(
    (latest, doc) => (doc.effectiveAt > latest ? doc.effectiveAt : latest),
    "",
  );
  const previousMeta = latestSnapshotMeta(db, actor.sub);
  // 手动刷新是用户明确要求重算；只有每日调度在没有新数据时才沿用上一份。
  if (
    trigger === "schedule" &&
    previousMeta &&
    latestSourceAt &&
    latestSourceAt <= previousMeta.generatedAt
  ) {
    return {
      status: "stale",
      reason: `没有新数据，沿用 ${previousMeta.date} 的词云`,
      generatedAt: previous?.generatedAt ?? null,
      wordCount: previous?.words.length ?? 0,
      snapshot: previous,
    };
  }

  const accumulators = new Map<string, Accumulator>();
  for (const doc of docs) accumulateDoc(accumulators, doc, now);
  accumulateManual(accumulators, manualKeywords, nowIso);

  const ranked = [...accumulators.values()]
    .sort((a, b) => b.score - a.score || a.word.localeCompare(b.word, "zh-CN"))
    .slice(0, KEYWORD_CLOUD_MAX_WORDS);
  if (ranked.length === 0) {
    return {
      status: "skipped",
      reason: "来源里没有抽出可用的词，等下一次采集",
      generatedAt: previous?.generatedAt ?? null,
      wordCount: previous?.words.length ?? 0,
      snapshot: previous,
    };
  }

  const categoryMap = new Map<string, KeywordCloudCategory>();
  const uncertain: KeywordClassifyInput[] = [];
  for (const entry of ranked) {
    const input: KeywordClassifyInput = {
      word: entry.word,
      key: entry.key,
      contexts: entry.contexts,
      sourceCategories: entry.sourceCategories,
    };
    const rule = classifyKeywordByRules(input);
    categoryMap.set(entry.key, rule.category);
    if (!rule.confident) uncertain.push(input);
  }

  let aiReason: string | null = null;
  if (uncertain.length > 0) {
    const cached = readCachedKeywordCategories(
      db,
      uncertain.map((item) => item.key),
    );
    for (const [key, category] of cached) categoryMap.set(key, category);

    const unresolved = uncertain.filter((item) => !cached.has(item.key));
    if (unresolved.length > 0) {
      const classified = deps.classify
        ? await deps.classify(unresolved)
        : await aiClassifyKeywords(db, unresolved, deps.fetchImpl);
      aiReason = classified.reason;
      const toCache: Array<{ key: string; word: string; category: KeywordCloudCategory }> = [];
      for (const item of unresolved) {
        const category = classified.categories.get(item.key);
        if (!category) continue;
        categoryMap.set(item.key, category);
        toCache.push({ key: item.key, word: item.word, category });
      }
      if (toCache.length > 0) writeCachedKeywordCategories(db, toCache, nowIso);
    }
  }

  const localDate = localDateKey(now);
  const maxScore = ranked[0]?.score ?? 1;
  const rows: Array<typeof keywordCloudSnapshots.$inferInsert> = ranked.map((entry, index) => {
    const sourceCount = Object.values(entry.sourceCounts).reduce((sum, value) => sum + value, 0);
    return {
      id: ulid(),
      ownerSub: actor.sub,
      localDate,
      generatedAt: nowIso,
      trigger,
      word: entry.word,
      normalized: entry.key,
      category: categoryMap.get(entry.key) ?? "hot",
      weight: maxScore > 0 ? Number((entry.score / maxScore).toFixed(4)) : 0,
      rank: index + 1,
      sourceCount,
      sourceStats: JSON.stringify(entry.sourceCounts),
      lastSeenAt: entry.lastSeenAt,
    };
  });

  try {
    db.transaction((tx) => {
      const database = tx as unknown as AppDatabase;
      database
        .delete(keywordCloudSnapshots)
        .where(
          and(
            eq(keywordCloudSnapshots.ownerSub, actor.sub),
            eq(keywordCloudSnapshots.localDate, localDate),
          ),
        )
        .run();
      for (const row of rows) {
        database.insert(keywordCloudSnapshots).values(row).run();
      }
    });
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : "写词云快照失败",
      generatedAt: previous?.generatedAt ?? null,
      wordCount: previous?.words.length ?? 0,
      snapshot: previous,
    };
  }

  writeSetting(db, KEYWORD_CLOUD_LAST_RUN_KEY, localDate, actor.sub, nowIso);
  writeSetting(db, KEYWORD_CLOUD_LAST_GENERATED_KEY, nowIso, actor.sub, nowIso);

  const snapshot = readSnapshotForDate(db, actor.sub, localDate, now);
  return {
    status: "ok",
    reason: aiReason,
    generatedAt: nowIso,
    wordCount: rows.length,
    snapshot,
  };
}

/**
 * 运营循环每日一次：AIHOT 采集后调用。当天已经跑过就跳过；
 * 没有新数据也把当天标记为已跑，避免每个 tick 重复尝试。
 */
export async function runKeywordCloudTick(
  db: AppDatabase,
  actor: ActorContext,
  deps: GenerateKeywordCloudDeps = {},
): Promise<KeywordCloudGenerateResult | null> {
  const now = deps.now ?? new Date();
  const today = localDateKey(now);
  if (readSetting(db, KEYWORD_CLOUD_LAST_RUN_KEY) === today) return null;

  const result = await generateKeywordCloud(db, actor, { ...deps, now, trigger: "schedule" });
  if (result.status === "ok" || result.status === "stale" || result.status === "skipped") {
    writeSetting(db, KEYWORD_CLOUD_LAST_RUN_KEY, today, actor.sub, now.toISOString());
  }
  return result;
}
