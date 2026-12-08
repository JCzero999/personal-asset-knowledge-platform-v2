import { ConflictError, DomainError, NotFoundError } from "@/domain/errors";
import type { ContentConvertReport } from "@/lib/content-capture";
import type { AssetAiDeps } from "@/shared/contracts/asset-ai";
import {
  createRadarDemandTopic,
  getDemandTopic,
  reviewDemandTopic,
} from "@/modules/demand";
import { generateKnowledgePack } from "@/modules/studio";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { writeAudit } from "@/server/services/audit-service";

import {
  markContentItemDemandTopic,
  markContentItemDraft,
  readContentItem,
} from "./store";

/**
 * 内容抓取条目 → 外库草稿（ADR-107）。
 *
 * 不新建平行生成链路：复用现有 `需求主题 → 生成知识包 → 自动建外库草稿`。
 * 用户点「转为草稿」就是一次人工确认，所以环节里的需求主题直接记通过；
 * 生成物仍带「生成内容」标记，仍走原审核 / 发布流程，不自动打分、不进内库。
 */

export interface ConvertToDraftOptions extends AssetAiDeps {
  now?: Date;
}

function topicTextFor(title: string, summary: string): string {
  const text = (title.trim() || summary.trim()).slice(0, 200);
  return text.length >= 2 ? text : `内容抓取：${text || "未命名条目"}`;
}

export async function convertContentItemToDraft(
  db: AppDatabase,
  actor: ActorContext,
  itemId: string,
  options: ConvertToDraftOptions = {},
): Promise<ContentConvertReport> {
  const item = readContentItem(db, actor.sub, itemId);
  if (!item) throw new NotFoundError("没有这条抓取内容");

  if (item.status === "draft" && item.generatedPackId && item.demandTopicId) {
    return {
      itemId: item.id,
      demandTopicId: item.demandTopicId,
      generatedPackId: item.generatedPackId,
      objectId: item.draftObjectId,
      title: item.title,
      alreadyConverted: true,
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  let topicId = item.demandTopicId;

  if (topicId) {
    const topic = getDemandTopic(db, topicId);
    if (topic.status === "rejected") {
      throw new ConflictError("这条内容对应的需求主题已被拒绝，不能再生成草稿");
    }
    if (topic.status === "pending") {
      reviewDemandTopic(
        db,
        actor,
        topicId,
        { status: "approved", note: "内容抓取转草稿：用户主动点选" },
        nowIso,
      );
    }
  } else {
    const topic = createRadarDemandTopic(
      db,
      actor,
      {
        topicText: topicTextFor(item.title, item.summary),
        channel: item.platform as
          | "douyin"
          | "xiaohongshu"
          | "wechat_mp"
          | "bilibili"
          | "wechat_channels",
        sourceUrl: item.url,
        candidateId: `capture:${item.id}`,
      },
      nowIso,
    );
    topicId = topic.id;
    markContentItemDemandTopic(db, actor.sub, item.id, topicId, nowIso);

    reviewDemandTopic(
      db,
      actor,
      topicId,
      { status: "approved", note: "内容抓取转草稿：用户主动点选" },
      nowIso,
    );
  }

  let pack;
  try {
    pack = await generateKnowledgePack(db, actor, topicId, {
      ...options,
      generatedBy: "manual",
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("INTERNAL", "生成知识包失败，条目仍保留，可稍后重试", {
      itemId: item.id,
    });
  }

  const objectId = pack.objectId;
  markContentItemDraft(db, actor.sub, item.id, {
    demandTopicId: topicId,
    generatedPackId: pack.id,
    draftObjectId: objectId,
    nowIso,
  });

  writeAudit(db, {
    actor,
    action: "capture.item.convert_draft",
    targetType: "content_item",
    targetId: item.id,
    detail: {
      demandTopicId: topicId,
      generatedPackId: pack.id,
      objectId,
      platform: item.platform,
    },
    createdAt: nowIso,
  });

  return {
    itemId: item.id,
    demandTopicId: topicId,
    generatedPackId: pack.id,
    objectId,
    title: pack.title,
    alreadyConverted: false,
  };
}
