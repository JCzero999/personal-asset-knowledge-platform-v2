import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { localDateKey } from "../../src/lib/commerce";
import {
  createManualDemandTopic,
  saveAutoReviewSettings,
} from "../../src/modules/demand";
import {
  createCollection,
  createEpisode,
  dispatchDueEpisodes,
  listCopies,
  prepareCopies,
  publishedToday,
  PUBLISHING_STALE_MS,
  resolveOwnerActor,
  runMediaTick,
  saveMediaSettings,
  systemMediaActor,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const ownerSub = "owner-loop";

const actor = {
  sub: ownerSub,
  userId: ownerSub,
  permissions: ["settings:write", "system:read"],
};

const deps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
};

class FakeBridge implements MediaBridge {
  calls: PublishJob[] = [];

  async publish(job: PublishJob): Promise<PublishResult> {
    this.calls.push(job);
    return {
      ok: true,
      externalUrl: `https://example.com/${job.platform}/${job.jobId}`,
      contentManagement: {
        collectionName: job.collectionName,
        collectionId: job.collectionId,
        collectionSelected: Boolean(job.collectionName),
        filledFields: job.collectionName ? ["合集"] : [],
        missingFields: [],
        notes: [],
      },
    };
  }
}

/** 这些用例关注运营循环；给三个平台登记能覆盖测试主题的合集，避免内容管理拦发布。 */
function seedCollections(db: DatabaseHandle["db"]): void {
  for (const platform of ["xiaohongshu", "wechat_mp", "douyin"] as const) {
    createCollection(db, actor, {
      platform,
      name: "简历与求职",
      description: "简历写法与求职记录",
    });
  }
}

function seedUser(handle: DatabaseHandle, sub: string, state = "active"): void {
  const now = "2026-01-01T00:00:00.000Z";
  handle.sqlite
    .prepare(
      `insert into users (id, sub, display_name, email, state, created_at, last_seen_at)
       values (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(`usr_${sub}`, sub, sub, null, state, now, now);
}

async function seedEpisode(
  handle: DatabaseHandle,
  title: string,
  publishAt?: string,
): Promise<string> {
  seedCollections(handle.db);
  const episode = await createEpisode(handle.db, actor, {
    sourceKind: "free",
    title,
    topicText: "简历怎么改",
    bodyMarkdown: "# 简历怎么改\n\n先改最近一段经历。",
    publishAt,
  });
  await prepareCopies(handle.db, actor, episode.id, { deps });
  return episode.id;
}

function markPublishing(handle: DatabaseHandle, episodeId: string, updatedAt: string): void {
  handle.sqlite
    .prepare("update media_copies set status = 'publishing', updated_at = ? where episode_id = ?")
    .run(updatedAt, episodeId);
}

describe("运营循环身份与幂等", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
    seedUser(handle, ownerSub);
  });

  afterAll(() => {
    handle.close();
  });

  it("主人 sub 不存在时启动检查报错，不返回 actor", () => {
    expect(() => resolveOwnerActor(handle.db, "ghost-sub")).toThrow(/不在 users 表/);

    const disabled = openDatabase({ file: ":memory:" });
    try {
      seedUser(disabled, "disabled-sub", "disabled");
      expect(() => resolveOwnerActor(disabled.db, "disabled-sub")).toThrow(/已停用/);
    } finally {
      disabled.close();
    }
  });

  it("同一到期期连续两次 tick 只调用一次发布桥接", async () => {
    const fresh = openDatabase({ file: ":memory:" });
    try {
      seedUser(fresh, ownerSub);
      saveMediaSettings(fresh.db, actor, { publishMode: "auto", dailyLimit: 20 });
      await seedEpisode(fresh, "只发一次", "2027-04-01T08:00:00.000Z");

      const bridge = new FakeBridge();
      const first = await runMediaTick(fresh.db, {
        actor,
        now: new Date("2027-04-01T09:00:00Z"),
        bridge,
      });
      expect(first.dispatched).toBe(1);
      expect(bridge.calls).toHaveLength(3);
      expect(first.outcomes[0].published).toBe(3);

      const second = await runMediaTick(fresh.db, {
        actor,
        now: new Date("2027-04-01T09:10:00Z"),
        bridge,
      });
      expect(second.dispatched).toBe(0);
      expect(bridge.calls).toHaveLength(3);
    } finally {
      fresh.close();
    }
  });

  it("自动模式下 tick 以主人身份读到设置并自动通过需求", async () => {
    const fresh = openDatabase({ file: ":memory:" });
    try {
      seedUser(fresh, ownerSub);
      const ownerActor = resolveOwnerActor(fresh.db, ownerSub);
      saveAutoReviewSettings(fresh.db, ownerActor, {
        enabled: true,
        channels: ["manual"],
        keywords: [],
        dailyLimit: 5,
      });
      createManualDemandTopic(fresh.db, ownerActor, { topicText: "自动审核的题目" });

      // 系统身份读不到主人账号的设置，不应改动主人的题目。
      const asSystem = await runMediaTick(fresh.db, {
        actor: systemMediaActor(),
        now: new Date("2027-04-02T09:00:00Z"),
        bridge: null,
      });
      expect(asSystem.autoReview.enabled).toBe(false);
      expect(asSystem.autoReview.approved).toBe(0);

      const asOwner = await runMediaTick(fresh.db, {
        actor: ownerActor,
        now: new Date("2027-04-02T09:00:00Z"),
        bridge: null,
      });
      expect(asOwner.autoReview.enabled).toBe(true);
      expect(asOwner.autoReview.approved).toBe(1);
    } finally {
      fresh.close();
    }
  });

  it("publishing 未超时跳过，超过 30 分钟后重试发布", async () => {
    const fresh = openDatabase({ file: ":memory:" });
    try {
      seedUser(fresh, ownerSub);
      saveMediaSettings(fresh.db, actor, { publishMode: "auto", dailyLimit: 20 });
      const episodeId = await seedEpisode(fresh, "发布中断");
      const now = new Date("2027-04-03T09:00:00Z");

      markPublishing(fresh, episodeId, now.toISOString());
      const bridge = new FakeBridge();
      const locked = await dispatchDueEpisodes(fresh.db, actor, { bridge, now });
      expect(locked.dispatched).toBe(1);
      expect(locked.outcomes[0].skipped).toBe(3);
      expect(locked.outcomes[0].staleRetried).toBe(0);
      expect(locked.outcomes[0].reason ?? "").toContain("发布中");
      expect(bridge.calls).toHaveLength(0);

      const staleAt = new Date(now.getTime() - PUBLISHING_STALE_MS - 60_000).toISOString();
      markPublishing(fresh, episodeId, staleAt);
      const retried = await dispatchDueEpisodes(fresh.db, actor, { bridge, now });
      expect(retried.dispatched).toBe(1);
      expect(retried.outcomes[0].published).toBe(3);
      expect(retried.outcomes[0].staleRetried).toBe(3);
      expect(retried.outcomes[0].reason ?? "").toContain("超时");
      expect(bridge.calls).toHaveLength(3);
      expect(listCopies(fresh.db, episodeId).every((item) => item.status === "published")).toBe(
        true,
      );
    } finally {
      fresh.close();
    }
  });

  it("本地日期边界：23:59 与 00:01 归属不同的一天", () => {
    const fresh = openDatabase({ file: ":memory:" });
    try {
      const firstDay = new Date(2027, 4, 1, 23, 59, 0);
      const nextDay = new Date(2027, 4, 2, 0, 1, 0);
      const now = "2026-01-01T00:00:00.000Z";

      const insertEpisode = fresh.sqlite.prepare(
        `insert into media_episodes
         (id, owner_sub, source_kind, source_id, title, topic_text, body_markdown, status, publish_at, created_at, updated_at)
         values (?, ?, 'free', null, ?, ?, ?, 'published', null, ?, ?)`,
      );
      const insertCopy = fresh.sqlite.prepare(
        `insert into media_copies
         (id, episode_id, platform, title, body, tags, images, status, published_at, created_at, updated_at)
         values (?, ?, 'xiaohongshu', ?, ?, '[]', '[]', 'published', ?, ?, ?)`,
      );

      for (const [index, time] of [firstDay, nextDay].entries()) {
        const episodeId = `ep_date_${index}`;
        insertEpisode.run(
          episodeId,
          ownerSub,
          `日期边界 ${index}`,
          "日期边界",
          "# 正文\n\n内容",
          now,
          now,
        );
        insertCopy.run(
          `copy_date_${index}`,
          episodeId,
          `日期边界 ${index}`,
          "正文内容",
          time.toISOString(),
          now,
          now,
        );
      }

      expect(publishedToday(fresh.db, ownerSub, "xiaohongshu", localDateKey(firstDay))).toBe(1);
      expect(publishedToday(fresh.db, ownerSub, "xiaohongshu", localDateKey(nextDay))).toBe(1);
      expect(localDateKey(firstDay)).not.toBe(localDateKey(nextDay));
    } finally {
      fresh.close();
    }
  });
});
