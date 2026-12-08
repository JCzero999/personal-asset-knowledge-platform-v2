import { eq } from "drizzle-orm";

import { ValidationError } from "@/domain/errors";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { modelCostSettings } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

/**
 * 模型费用采集设置（ADR-093）。
 *
 * 默认开启、每天本地 06:00 之后由运营循环跑一轮。关闭后不认领当天额度，
 * 打开当天仍能补跑。
 */

export const DEFAULT_MODEL_COST_SYNC_HOUR = 6;

export interface ModelCostSettingsView {
  ownerSub: string;
  enabled: boolean;
  syncHour: number;
  updatedAt: string | null;
}

export function readModelCostSettings(
  db: AppDatabase,
  ownerSub: string,
): ModelCostSettingsView {
  const row = db
    .select()
    .from(modelCostSettings)
    .where(eq(modelCostSettings.ownerSub, ownerSub))
    .get();

  if (!row) {
    return {
      ownerSub,
      enabled: true,
      syncHour: DEFAULT_MODEL_COST_SYNC_HOUR,
      updatedAt: null,
    };
  }

  return {
    ownerSub: row.ownerSub,
    enabled: row.enabled,
    syncHour: row.syncHour,
    updatedAt: row.updatedAt,
  };
}

/** 环境变量 `MODEL_COST_SYNC_HOUR` 优先，非法值回落默认 06:00。 */
export function parseModelCostSyncHour(raw: string | null | undefined): number {
  const text = (raw ?? "").trim();
  if (!text) return DEFAULT_MODEL_COST_SYNC_HOUR;
  const hour = Number(text);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return DEFAULT_MODEL_COST_SYNC_HOUR;
  }
  return hour;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function saveModelCostSettings(
  db: AppDatabase,
  actor: ActorContext,
  body: unknown,
  now: Date = new Date(),
): ModelCostSettingsView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");

  const current = readModelCostSettings(db, actor.sub);
  const enabled =
    body.enabled === undefined ? current.enabled : Boolean(body.enabled);

  let syncHour = current.syncHour;
  if (body.syncHour !== undefined) {
    const value = typeof body.syncHour === "string" ? Number(body.syncHour) : body.syncHour;
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 23) {
      throw new ValidationError("采集小时要是 0–23 的整数", { field: "syncHour" });
    }
    syncHour = value as number;
  }

  const nowIso = now.toISOString();
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(modelCostSettings)
      .values({
        ownerSub: actor.sub,
        enabled,
        syncHour,
        updatedAt: nowIso,
      })
      .onConflictDoUpdate({
        target: modelCostSettings.ownerSub,
        set: { enabled, syncHour, updatedAt: nowIso },
      })
      .run();

    writeAudit(database, {
      actor,
      action: "model_cost.settings.update",
      targetType: "model_cost_settings",
      targetId: actor.sub,
      detail: { enabled, syncHour },
      createdAt: nowIso,
    });
  });

  return readModelCostSettings(db, actor.sub);
}
