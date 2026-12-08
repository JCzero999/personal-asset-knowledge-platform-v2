import { and, eq } from "drizzle-orm";

import { DomainError, isDomainError, NotFoundError } from "@/domain/errors";
import type { AiNewsItemView } from "@/lib/ai-news";
import { createAiNewsDemandTopic } from "@/shared/contracts/demand-topics";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { aiNewsItems, demandTopics } from "@/server/db/schema";
import { writeAudit } from "@/server/services/audit-service";

import { readAiNewsItem, toAiNewsItemView } from "./store";

/**
 * 通过一条 AI 热点，生成 pending 需求主题（ADR-102）。
 *
 * 复用 demand 的公开契约，不新建平行流程；不自动 approved、不送自动审核、
 * 不自动装配。重复通过幂等，返回原来的需求主题 id。
 */

export interface ApproveAiNewsResult {
  item: AiNewsItemView;
  demandTopicId: string;
}

export function approveAiNewsItem(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  now: Date = new Date(),
): ApproveAiNewsResult {
  const nowIso = now.toISOString();
  const current = readAiNewsItem(db, id);
  if (!current) throw new NotFoundError("没有这条 AI 热点");

  if (current.promotedTopicId) {
    return { item: toAiNewsItemView(current), demandTopicId: current.promotedTopicId };
  }

  let demandTopicId = "";
  try {
    const topic = createAiNewsDemandTopic(
      db,
      actor,
      {
        topicText: current.title.slice(0, 200),
        sourceUrl: current.url,
        itemId: current.id,
      },
      nowIso,
    );
    demandTopicId = topic.id;
  } catch (error) {
    if (!isDomainError(error) || error.code !== "CONFLICT") throw error;
    const existing = db
      .select({ id: demandTopics.id })
      .from(demandTopics)
      .where(
        and(
          eq(demandTopics.channel, "aihot"),
          eq(demandTopics.sourceTopicId, `ai-news:${current.id}`),
        ),
      )
      .get();
    if (!existing) throw error;
    demandTopicId = existing.id;
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(aiNewsItems)
      .set({ promotedTopicId: demandTopicId, updatedAt: nowIso })
      .where(eq(aiNewsItems.id, current.id))
      .run();

    writeAudit(database, {
      actor,
      action: "ai-news.item.promote",
      targetType: "ai_news_item",
      targetId: current.id,
      detail: { demandTopicId },
      createdAt: nowIso,
    });
  });

  const updated = readAiNewsItem(db, current.id);
  if (!updated) throw new DomainError("INTERNAL", "AI 热点条目不见了");
  return { item: toAiNewsItemView(updated), demandTopicId };
}
