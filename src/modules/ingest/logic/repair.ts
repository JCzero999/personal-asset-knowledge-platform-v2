import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";

import {
  INGEST_EXCLUDED_CATEGORY_CODES,
  type IngestRunStatus,
  type IngestSource,
  type IngestSourceRunView,
} from "@/lib/ingest";
import { normalizeSearchText } from "@/lib/search-query";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ingestItems, objectTags, objects, tags } from "@/server/db/schema";
import { replaceObjectTags } from "@/server/repositories/tag-links";
import { writeAudit } from "@/server/services/audit-service";
import { listCategories } from "@/server/services/vocabulary-service";
import type { AssetAiDeps } from "@/shared/contracts/asset-ai";

import {
  fetchBridgeSource,
  type IngestBridgeClient,
} from "./collect";
import {
  classifyIngestItemForDraft,
  type ResolvedCategory,
} from "./convert";
import {
  ingestTitleHash,
  normalizeIngestSummary,
  normalizeIngestTitle,
  normalizeIngestUrl,
} from "./normalize";
import { recordIngestRun, type PassedIngestItem } from "./store";

/**
 * 历史入库草稿修复（ADR-136）。
 *
 * 只扫描 `ingest_items.status='draft'` 且指向未删除对象的草稿；不碰其它资产。
 * 修复范围限定为「明显坏掉」的草稿：Sponsor 标题 / 赞助位链接、旧形态分类、
 * 空标签。每改一条写 `ingest.repair` 审计，保留修改前后字段；整轮写一条
 * `ingest_runs` 与 `ingest.run` 审计。没有破坏性删除。
 */

const EXCLUDED_CATEGORY_CODES = new Set<string>(INGEST_EXCLUDED_CATEGORY_CODES);
const DEFAULT_REPAIR_LIMIT = 50;

export class IngestRepairError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestRepairError";
  }
}

export interface IngestDraftFields {
  title: string;
  url: string;
  urlKey: string;
  titleHash: string;
  categoryCode: string | null;
  tags: string[];
}

export interface RepairIngestDraftItemView {
  itemId: string;
  objectId: string;
  source: IngestSource;
  status: "repaired" | "unchanged" | "failed";
  reason: string | null;
  before: IngestDraftFields;
  after: IngestDraftFields | null;
}

export interface RepairIngestDraftsReport {
  runId: string;
  status: IngestRunStatus;
  checked: number;
  repaired: number;
  unchanged: number;
  failed: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  items: RepairIngestDraftItemView[];
}

export interface RepairIngestDraftsOptions {
  limit?: number;
  now?: Date;
  deps?: AssetAiDeps;
  /** 测试或指定桥接客户端；不传则按环境变量创建。 */
  bridgeClient?: IngestBridgeClient | null;
  /** 赞助位无法从桥接解析时的显式兜底，形如 owner/repo。 */
  repoOverrides?: readonly string[];
}

export interface SponsorRepoCandidate {
  title: string;
  url: string;
  summary: string;
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function sameTags(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const normalized = new Set(right.map((label) => label.trim().toLowerCase()));
  return left.every((label) => normalized.has(label.trim().toLowerCase()));
}

function dedupeLabels(labels: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const label of labels) {
    const key = label.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(label.trim());
  }
  return out;
}

function comparableText(raw: string): string {
  return normalizeIngestSummary(raw)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, " ")
    .trim();
}

/** 从 GitHub 赞助位链接里取 owner；不是赞助位返回 null。 */
export function sponsorOwnerFromUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.hostname.replace(/^www\./i, "").toLowerCase() !== "github.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0]?.toLowerCase() !== "sponsors" || parts.length < 2) return null;
  const owner = decodeURIComponent(parts[1] ?? "").trim();
  return owner || null;
}

/**
 * 从同一 owner 的 GitHub Trending 列表里找赞助位对应的真实仓库。
 * 优先用摘要匹配；只有一个候选时可直接用；多个候选且无法匹配就返回 null，
 * 让调用方要求人工给 `--repo owner/repo`，不猜。
 */
export function pickSponsorRepo(
  owner: string,
  summary: string,
  items: readonly SponsorRepoCandidate[],
): SponsorRepoCandidate | null {
  const wantedOwner = owner.trim().toLowerCase();
  const candidates = items.filter((item) => {
    let url: URL;
    try {
      url = new URL(item.url);
    } catch {
      return false;
    }
    if (url.hostname.replace(/^www\./i, "").toLowerCase() !== "github.com") return false;
    const parts = url.pathname.split("/").filter(Boolean);
    return (
      parts.length === 2 &&
      decodeURIComponent(parts[0] ?? "").toLowerCase() === wantedOwner
    );
  });

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const target = comparableText(summary);
  if (target) {
    const matched = candidates.find((candidate) => {
      const text = comparableText(candidate.summary);
      if (!text) return false;
      return (
        text === target ||
        (target.length >= 30 && (text.includes(target) || target.includes(text)))
      );
    });
    if (matched) return matched;
  }
  return null;
}

function overrideForOwner(
  owner: string,
  overrides: readonly string[] | undefined,
): { title: string; url: string } | null {
  for (const raw of overrides ?? []) {
    const parts = raw.trim().replace(/^https?:\/\/github\.com\//i, "").split("/");
    if (parts.length !== 2) continue;
    const [repoOwner, repo] = parts;
    if (!repoOwner || !repo || repoOwner.toLowerCase() !== owner.toLowerCase()) continue;
    return {
      title: `${repoOwner}/${repo}`,
      url: `https://github.com/${repoOwner}/${repo}`,
    };
  }
  return null;
}

async function resolveSponsorTarget(
  owner: string,
  summary: string,
  options: RepairIngestDraftsOptions,
  now: Date,
): Promise<{ title: string; url: string }> {
  const override = overrideForOwner(owner, options.repoOverrides);
  if (override) return override;

  const fetched = await fetchBridgeSource("github_trending", {
    now,
    limit: 30,
    ...(options.bridgeClient !== undefined ? { client: options.bridgeClient } : {}),
  });
  if (fetched.status !== "ok") {
    throw new IngestRepairError(
      `赞助位仓库解析失败：GitHub Trending 读取 ${fetched.status}${
        fetched.reason ? `（${fetched.reason}）` : ""
      }`,
    );
  }
  const hit = pickSponsorRepo(owner, summary, fetched.items);
  if (!hit) {
    throw new IngestRepairError(
      `赞助位仓库解析失败：Trending 里没有找到 @${owner} 的确定仓库，请加 --repo owner/repo`,
    );
  }
  return { title: hit.title, url: hit.url };
}

function objectTagLabels(db: AppDatabase, objectId: string): string[] {
  return db
    .select({ label: tags.label })
    .from(objectTags)
    .innerJoin(tags, eq(tags.id, objectTags.tagId))
    .where(eq(objectTags.objectId, objectId))
    .all()
    .map((row) => row.label);
}

function realCategoryFallback(
  db: AppDatabase,
  objectCategory: string | null,
  itemCategory: string | null,
  classified: ResolvedCategory,
): ResolvedCategory {
  if (!EXCLUDED_CATEGORY_CODES.has(classified.code)) return classified;

  const current =
    objectCategory && !EXCLUDED_CATEGORY_CODES.has(objectCategory)
      ? objectCategory
      : itemCategory && !EXCLUDED_CATEGORY_CODES.has(itemCategory)
        ? itemCategory
        : null;
  if (!current) {
    throw new IngestRepairError(
      `分类没有落到真实大类（模型给出 ${classified.code}），未修改`,
    );
  }
  const row = listCategories(db).find((category) => category.code === current);
  return {
    code: current,
    label: row?.label ?? current,
    remappedFrom: classified.remappedFrom,
  };
}

function looksLikeRepoTitle(title: string): boolean {
  return /^[^/\s]+\/[^/\s]+$/.test(title.trim());
}

function beforeFields(
  item: { title: string; url: string; urlKey: string; titleHash: string; categoryCode: string | null; tags: string },
  object: { title: string; categoryCode: string | null },
): IngestDraftFields & { objectTitle: string; objectCategoryCode: string | null } {
  return {
    title: item.title,
    url: item.url,
    urlKey: item.urlKey,
    titleHash: item.titleHash,
    categoryCode: item.categoryCode ?? object.categoryCode,
    tags: parseStringArray(item.tags),
    objectTitle: object.title,
    objectCategoryCode: object.categoryCode,
  };
}

function sourceViews(
  stats: Map<IngestSource, { checked: number; repaired: number; failed: number }>,
): IngestSourceRunView[] {
  return [...stats.entries()].map(([source, value]) => ({
    source,
    status:
      value.failed > 0
        ? value.repaired > 0
          ? "partial"
          : "failed"
        : "ok",
    fetched: 0,
    inserted: 0,
    duplicates: 0,
    skipped: 0,
    failed: value.failed,
    news: 0,
    reason: `历史草稿修复：检查 ${value.checked}，修复 ${value.repaired}，失败 ${value.failed}`,
  }));
}

export async function repairIngestDrafts(
  db: AppDatabase,
  actor: ActorContext,
  options: RepairIngestDraftsOptions = {},
): Promise<RepairIngestDraftsReport> {
  const clock = options.now ?? new Date();
  const startedAt = clock.toISOString();
  const limit = Math.max(1, options.limit ?? DEFAULT_REPAIR_LIMIT);
  const rows = db
    .select()
    .from(ingestItems)
    .where(
      and(
        eq(ingestItems.ownerSub, actor.sub),
        eq(ingestItems.status, "draft"),
        eq(ingestItems.destination, "asset"),
        isNotNull(ingestItems.draftObjectId),
      ),
    )
    .limit(limit)
    .all();

  const items: RepairIngestDraftItemView[] = [];
  const stats = new Map<
    IngestSource,
    { checked: number; repaired: number; failed: number }
  >();
  let repaired = 0;
  let unchanged = 0;
  let failed = 0;

  for (const row of rows) {
    const source = row.source as IngestSource;
    const stat = stats.get(source) ?? { checked: 0, repaired: 0, failed: 0 };
    stat.checked += 1;
    stats.set(source, stat);

    const object = row.draftObjectId
      ? db
          .select()
          .from(objects)
          .where(and(eq(objects.id, row.draftObjectId), isNull(objects.deletedAt)))
          .get()
      : undefined;
    const existingTags = object ? objectTagLabels(db, object.id) : [];
    const baseBefore = object
      ? beforeFields(row, object)
      : {
          title: row.title,
          url: row.url,
          urlKey: row.urlKey,
          titleHash: row.titleHash,
          categoryCode: row.categoryCode,
          tags: parseStringArray(row.tags),
          objectTitle: "",
          objectCategoryCode: null,
        };

    if (!object) {
      failed += 1;
      stat.failed += 1;
      const reason = "草稿对象不存在或已删除，未修改";
      items.push({
        itemId: row.id,
        objectId: row.draftObjectId ?? "",
        source,
        status: "failed",
        reason,
        before: baseBefore,
        after: null,
      });
      writeAudit(db, {
        actor,
        action: "ingest.repair",
        targetType: "object",
        targetId: row.draftObjectId ?? row.id,
        detail: { source: "ingest-repair", ingestItemId: row.id, before: baseBefore, reason },
        result: "error",
        createdAt: startedAt,
      });
      continue;
    }

    const sponsorOwner = sponsorOwnerFromUrl(row.url);
    const isSponsorTitle = row.title.trim().toLowerCase() === "sponsor";
    // 已经改成 owner/repo 的赞助位条目不再按 Sponsor 重跑，避免每次扫描都重新解析。
    const needsSponsorRepair =
      isSponsorTitle || (sponsorOwner !== null && !looksLikeRepoTitle(row.title));
    const itemTags = parseStringArray(row.tags);
    const categoryNeedsRepair =
      EXCLUDED_CATEGORY_CODES.has(object.categoryCode ?? "") ||
      EXCLUDED_CATEGORY_CODES.has(row.categoryCode ?? "");
    const tagsNeedRepair = existingTags.length === 0 || itemTags.length === 0;
    const needsRepair =
      needsSponsorRepair || categoryNeedsRepair || tagsNeedRepair;

    if (!needsRepair) {
      unchanged += 1;
      items.push({
        itemId: row.id,
        objectId: object.id,
        source,
        status: "unchanged",
        reason: null,
        before: baseBefore,
        after: null,
      });
      continue;
    }

    try {
      if (isSponsorTitle && !sponsorOwner) {
        throw new IngestRepairError(
          "标题是 Sponsor 但链接不是 GitHub 赞助位，无法确定真实仓库",
        );
      }

      const target = needsSponsorRepair && sponsorOwner
        ? await resolveSponsorTarget(sponsorOwner, row.summary, options, options.now ?? new Date())
        : { title: row.title, url: row.url };

      const title = normalizeIngestTitle(target.title);
      const normalizedUrl = normalizeIngestUrl(target.url);
      if (!title || !normalizedUrl) {
        throw new IngestRepairError("真实仓库标题或链接不合法");
      }
      const titleHash = ingestTitleHash(title);

      // 目标仓库可能已经在修复后的新一轮采集里有了独立条目。此时不重复
      // 占 URL 唯一键，也不改另一条记录：只把标题/分类/标签落到这条旧草稿，
      // 保留原赞助链接，并在审计里记 duplicateOf。
      const conflict = db
        .select({ id: ingestItems.id, title: ingestItems.title })
        .from(ingestItems)
        .where(
          and(
            eq(ingestItems.ownerSub, actor.sub),
            eq(ingestItems.urlKey, normalizedUrl.key),
            ne(ingestItems.id, row.id),
          ),
        )
        .get();
      const finalUrl = conflict ? row.url : normalizedUrl.url;
      const finalUrlKey = conflict ? row.urlKey : normalizedUrl.key;
      const duplicateOf = conflict
        ? { ingestItemId: conflict.id, title: conflict.title }
        : null;

      const passedItem: PassedIngestItem = {
        id: row.id,
        ownerSub: row.ownerSub,
        source,
        title,
        url: finalUrl,
        summary: row.summary,
        bodyText: row.bodyText,
        aiScore: row.aiScore,
        aiReason: row.aiReason,
        aiKeyPoints: parseStringArray(row.aiKeyPoints),
      };
      const classified = await classifyIngestItemForDraft(
        db,
        actor,
        passedItem,
        options.deps ?? {},
      );
      const category = realCategoryFallback(
        db,
        object.categoryCode,
        row.categoryCode,
        classified.category,
      );
      const tagLabels =
        classified.tagLabels.length > 0
          ? dedupeLabels(classified.tagLabels)
          : dedupeLabels(existingTags);
      if (tagLabels.length === 0) {
        throw new IngestRepairError(
          "分类模型没有给出可用标签，现有标签也为空，未修改",
        );
      }

      const after: IngestDraftFields = {
        title,
        url: finalUrl,
        urlKey: finalUrlKey,
        titleHash,
        categoryCode: category.code,
        tags: tagLabels,
      };
      const titleChanged = title !== row.title || object.title !== title;
      const urlChanged = finalUrl !== row.url;
      const categoryChanged =
        category.code !== object.categoryCode || category.code !== row.categoryCode;
      const tagsChanged =
        !sameTags(tagLabels, existingTags) || !sameTags(tagLabels, itemTags);

      if (!titleChanged && !categoryChanged && !tagsChanged) {
        unchanged += 1;
        items.push({
          itemId: row.id,
          objectId: object.id,
          source,
          status: "unchanged",
          reason: null,
          before: baseBefore,
          after: null,
        });
        continue;
      }

      const updatedAt = (options.now ?? new Date()).toISOString();
      db.transaction((tx) => {
        const result = tx
          .update(objects)
          .set({
            title,
            titleNorm: normalizeSearchText(title),
            categoryCode: category.code,
            revision: sql`${objects.revision} + 1`,
            updatedAt,
          })
          .where(
            and(
              eq(objects.id, object.id),
              eq(objects.revision, object.revision),
              isNull(objects.deletedAt),
            ),
          )
          .run();
        if (result.changes === 0) {
          throw new IngestRepairError("草稿对象已被其他写入修改，未修改");
        }

        replaceObjectTags(tx, object.id, tagLabels);

        tx.update(ingestItems)
          .set({
            title,
            titleHash,
            url: finalUrl,
            urlKey: finalUrlKey,
            categoryCode: category.code,
            tags: JSON.stringify(tagLabels),
            updatedAt,
          })
          .where(eq(ingestItems.id, row.id))
          .run();

        writeAudit(tx, {
          actor,
          action: "ingest.repair",
          targetType: "object",
          targetId: object.id,
          detail: {
            source: "ingest-repair",
            ingestItemId: row.id,
            before: baseBefore,
            after,
            changes: [
              ...(titleChanged ? ["title"] : []),
              ...(urlChanged ? ["url"] : []),
              ...(categoryChanged ? ["category"] : []),
              ...(tagsChanged ? ["tags"] : []),
            ],
            classificationNotes: classified.notes,
            createdCategories: classified.tagging.createdCategories,
            createdTags: classified.tagging.createdTags,
            similarityMerges: classified.tagging.similarityMerges,
            categoryRemap: category.remappedFrom,
            duplicateOf,
            undo: {
              action: "ingest.repair",
              objectId: object.id,
              ingestItemId: row.id,
              title: baseBefore.objectTitle,
              categoryCode: baseBefore.objectCategoryCode,
              tags: baseBefore.tags,
              ingestTitle: baseBefore.title,
              ingestUrl: baseBefore.url,
            },
          },
          createdAt: updatedAt,
        });

        if (
          classified.tagging.createdCategories.length > 0 ||
          classified.tagging.createdTags.length > 0 ||
          classified.tagging.similarityMerges.length > 0
        ) {
          writeAudit(tx, {
            actor,
            action: "ingest.vocabulary",
            targetType: "vocabulary",
            targetId: row.id,
            detail: {
              source: "ingest-repair",
              ingestItemId: row.id,
              categoryCode: category.code,
              categoryCreated: classified.tagging.createdCategories,
              tagsCreated: classified.tagging.createdTags,
              similarityMerges: classified.tagging.similarityMerges,
              notes: classified.notes,
              undo: "vocabulary.admin",
            },
            createdAt: updatedAt,
          });
        }
      });

      repaired += 1;
      stat.repaired += 1;
      items.push({
        itemId: row.id,
        objectId: object.id,
        source,
        status: "repaired",
        reason: null,
        before: baseBefore,
        after,
      });
    } catch (error) {
      failed += 1;
      stat.failed += 1;
      const reason = error instanceof Error ? error.message : String(error);
      items.push({
        itemId: row.id,
        objectId: object.id,
        source,
        status: "failed",
        reason,
        before: baseBefore,
        after: null,
      });
      writeAudit(db, {
        actor,
        action: "ingest.repair",
        targetType: "object",
        targetId: object.id,
        detail: {
          source: "ingest-repair",
          ingestItemId: row.id,
          before: baseBefore,
          reason,
        },
        result: "error",
        createdAt: (options.now ?? new Date()).toISOString(),
      });
    }
  }

  const finishedAt = (options.now ?? new Date()).toISOString();
  const status: IngestRunStatus =
    rows.length === 0
      ? "skipped"
      : failed === 0
        ? "ok"
        : repaired > 0
          ? "partial"
          : "failed";
  const reason =
    rows.length === 0
      ? "历史草稿修复：没有需要处理的 status=draft 入库草稿"
      : `历史草稿修复：检查 ${rows.length}，修复 ${repaired}，未变 ${unchanged}，失败 ${failed}；详见 ingest.repair 审计`;
  const run = recordIngestRun(db, {
    ownerSub: actor.sub,
    trigger: "manual",
    status,
    sources: sourceViews(stats),
    fetched: 0,
    inserted: 0,
    duplicates: 0,
    passed: 0,
    rejected: 0,
    news: 0,
    drafted: 0,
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
    targetId: run.id,
    detail: {
      mode: "repair-drafts",
      checked: rows.length,
      repaired,
      unchanged,
      failed,
      reason,
    },
    createdAt: finishedAt,
  });

  return {
    runId: run.id,
    status,
    checked: rows.length,
    repaired,
    unchanged,
    failed,
    startedAt,
    finishedAt,
    durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)),
    items,
  };
}
