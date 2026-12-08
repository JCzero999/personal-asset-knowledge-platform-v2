import { and, eq, like } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import type { StructurePlatformId } from "@/lib/structures";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { settings } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

/**
 * 结构模板库设置（ADR-091）。
 *
 * - `structure_templates_enabled`：总开关，默认开；没有 active 模板时等于不启用。
 * - `structure_min_likes` / `structure_min_plays`：列表信号阈值，默认 0，
 *   即「取各源列表里信号最高的一批」。
 * - `structure:keyword_index:<platform>`：每源关键词轮换位置，和雷达分开。
 *
 * 值存在通用 settings 表里（与 radar:last_run 同样用法，不加密）。
 */

export const STRUCTURE_ENABLED_KEY = "structure_templates_enabled";
export const STRUCTURE_MIN_LIKES_KEY = "structure_min_likes";
export const STRUCTURE_MIN_PLAYS_KEY = "structure_min_plays";
export const STRUCTURE_KEYWORD_INDEX_PREFIX = "structure:keyword_index:";

export interface StructureSettingsView {
  enabled: boolean;
  minLikes: number;
  minPlays: number;
  updatedAt: string | null;
}

function readValue(db: AppDatabase, key: string): string | null {
  const row = db
    .select({ value: settings.valueEncrypted })
    .from(settings)
    .where(eq(settings.key, key))
    .get();
  return row?.value ?? null;
}

function parseNonNegative(raw: string | null, fallback: number): number {
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

export function readStructureSettings(db: AppDatabase): StructureSettingsView {
  const enabled = readValue(db, STRUCTURE_ENABLED_KEY);
  const likes = readValue(db, STRUCTURE_MIN_LIKES_KEY);
  const plays = readValue(db, STRUCTURE_MIN_PLAYS_KEY);
  return {
    enabled: enabled === null ? true : enabled !== "0" && enabled !== "false",
    minLikes: parseNonNegative(likes, 0),
    minPlays: parseNonNegative(plays, 0),
    updatedAt: null,
  };
}

/** 单条开关只影响「之后生成的文案」；已有草稿不回溯改写。 */
export function saveStructureSettings(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): StructureSettingsView {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ValidationError("请求体不是对象");
  }
  const input = body as Record<string, unknown>;
  const current = readStructureSettings(db);
  const enabled = input.enabled === undefined ? current.enabled : Boolean(input.enabled);
  const minLikes =
    input.minLikes === undefined ? current.minLikes : readThreshold(input.minLikes, "minLikes");
  const minPlays =
    input.minPlays === undefined
      ? current.minPlays
      : readThreshold(input.minPlays, "minPlays");
  const nowIso = now.toISOString();

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    for (const [key, value] of [
      [STRUCTURE_ENABLED_KEY, enabled ? "1" : "0"],
      [STRUCTURE_MIN_LIKES_KEY, String(minLikes)],
      [STRUCTURE_MIN_PLAYS_KEY, String(minPlays)],
    ] as const) {
      database
        .insert(settings)
        .values({
          key,
          valueEncrypted: value,
          updatedAt: nowIso,
          updatedBy: actor.sub,
        })
        .onConflictDoUpdate({
          target: settings.key,
          set: { valueEncrypted: value, updatedAt: nowIso, updatedBy: actor.sub },
        })
        .run();
    }

    writeAudit(database, {
      actor,
      action: "structure.settings.update",
      targetType: "structure_settings",
      targetId: actor.sub,
      detail: { enabled, minLikes, minPlays },
      createdAt: nowIso,
    });
  });

  return { ...readStructureSettings(db), updatedAt: nowIso };
}

function readThreshold(raw: unknown, field: string): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new ValidationError("阈值要是 0 到 1000000 之间的数字", { field });
  }
  return Math.floor(value);
}

function keywordIndexKey(platform: StructurePlatformId): string {
  return `${STRUCTURE_KEYWORD_INDEX_PREFIX}${platform}`;
}

export function readStructureKeywordIndex(
  db: AppDatabase,
  platform: StructurePlatformId,
): number {
  const raw = readValue(db, keywordIndexKey(platform));
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

export function advanceStructureKeywordIndex(
  db: AppDatabase,
  platform: StructurePlatformId,
  ownerSub: string,
  now: Date = new Date(),
): void {
  const next = String(readStructureKeywordIndex(db, platform) + 1);
  db.insert(settings)
    .values({
      key: keywordIndexKey(platform),
      valueEncrypted: next,
      updatedAt: now.toISOString(),
      updatedBy: ownerSub,
    })
    .onConflictDoUpdate({
      target: settings.key,
      set: { valueEncrypted: next, updatedAt: now.toISOString(), updatedBy: ownerSub },
    })
    .run();
}

/** 每源每轮只取一个词；成功读到一页后轮换，失败 / 跳过留在原词。 */
export function pickStructureKeyword(keywords: string[], index: number): string | null {
  if (keywords.length === 0) return null;
  return keywords[Math.abs(index) % keywords.length] ?? null;
}

/** 供测试清理关键词轮换状态；只删本模块的键。 */
export function clearStructureKeywordIndex(
  db: AppDatabase,
  platform: StructurePlatformId,
): void {
  db.delete(settings)
    .where(and(eq(settings.key, keywordIndexKey(platform)), like(settings.key, "structure:%")))
    .run();
}
