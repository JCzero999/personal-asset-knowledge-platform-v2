import { describe, expect, it } from "vitest";

import { localDateKey } from "../../src/lib/commerce";
import {
  autoScheduleEpisodes,
  createCollection,
  createEpisode,
  getEpisode,
  listCollections,
  listCopies,
  nextScheduleSlot,
  prepareCopies,
  readAutoScheduleTime,
  readMediaSettings,
  runMediaTick,
  saveMediaSettings,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const ownerSub = "owner-auto-schedule";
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

/** 这些用例关注排期；给三个平台登记能覆盖测试主题的合集，避免内容管理拦发布。 */
function seedCollections(db: DatabaseHandle["db"]): void {
  for (const platform of ["xiaohongshu", "wechat_mp", "douyin"] as const) {
    if (listCollections(db, actor.sub, platform).some((item) => item.name === "简历与求职")) {
      continue;
    }
    createCollection(db, actor, {
      platform,
      name: "简历与求职",
      description: "简历写法与求职记录",
    });
  }
}

async function seedReadyEpisode(
  handle: DatabaseHandle,
  title: string,
  now: Date = new Date(2027, 6, 1, 9),
  publishAt?: string,
): Promise<string> {
  seedCollections(handle.db);
  const episode = await createEpisode(
    handle.db,
    actor,
    {
      sourceKind: "free",
      title,
      topicText: "简历怎么改",
      bodyMarkdown: "# 简历怎么改\n\n先改最近一段经历。",
      publishAt,
    },
    now,
  );
  if (!publishAt) {
    await prepareCopies(handle.db, actor, episode.id, {
      platforms: ["xiaohongshu"],
      now,
      deps,
    });
  }
  return episode.id;
}

const local = (year: number, month: number, day: number, hour: number, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0);

describe("内容自动排期（ADR-081）", () => {
  it("默认设置：开启，时间 20:00；非法时间被拒绝", () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const settings = readMediaSettings(handle.db, ownerSub);
      expect(settings.autoScheduleEnabled).toBe(true);
      expect(settings.autoScheduleTime).toBe("20:00");

      const saved = saveMediaSettings(handle.db, actor, { autoScheduleTime: "21:30" });
      expect(saved.autoScheduleTime).toBe("21:30");

      expect(() =>
        saveMediaSettings(handle.db, actor, { autoScheduleTime: "25:00" }),
      ).toThrow(/HH:mm/);
      expect(() =>
        saveMediaSettings(handle.db, actor, { autoScheduleTime: "9:00" }),
      ).toThrow(/HH:mm/);
      expect(() => readAutoScheduleTime(123)).toThrow(/HH:mm/);
    } finally {
      handle.close();
    }
  });

  it("纯函数：当天未到 20:00 取当天，已到取次日，跨零点也取次日", () => {
    const before = nextScheduleSlot(local(2027, 6, 1, 9), "20:00");
    expect(localDateKey(before)).toBe("2027-06-01");
    expect(before.getHours()).toBe(20);
    expect(before.getMinutes()).toBe(0);

    const exact = nextScheduleSlot(local(2027, 6, 1, 20), "20:00");
    expect(localDateKey(exact)).toBe("2027-06-02");

    const after = nextScheduleSlot(local(2027, 6, 1, 21), "20:00");
    expect(localDateKey(after)).toBe("2027-06-02");

    const crossMidnight = nextScheduleSlot(local(2027, 6, 1, 23, 50), "20:00");
    expect(localDateKey(crossMidnight)).toBe("2027-06-02");
    expect(crossMidnight.getHours()).toBe(20);

    // 自定义时间：09:30 之前取当天，之后取次日。
    expect(localDateKey(nextScheduleSlot(local(2027, 6, 1, 9), "09:30"))).toBe(
      "2027-06-01",
    );
    expect(localDateKey(nextScheduleSlot(local(2027, 6, 1, 9, 30), "09:30"))).toBe(
      "2027-06-02",
    );
  });

  it("纯函数：已有排期的本地日期会被跳过", () => {
    const occupied = new Set(["2027-06-01", "2027-06-02"]);
    const slot = nextScheduleSlot(local(2027, 6, 1, 9), "20:00", occupied);
    expect(localDateKey(slot)).toBe("2027-06-03");
    expect(slot.getHours()).toBe(20);
  });

  it("关闭时不排期：publishAt 保持为空，状态与文案都不动", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      saveMediaSettings(handle.db, actor, { autoScheduleEnabled: false });
      const episodeId = await seedReadyEpisode(handle, "关闭时不要排期");

      const result = autoScheduleEpisodes(handle.db, actor, {
        now: local(2027, 6, 1, 9),
      });
      expect(result.enabled).toBe(false);
      expect(result.scheduled).toHaveLength(0);

      const episode = getEpisode(handle.db, ownerSub, episodeId);
      expect(episode.publishAt).toBeNull();
      expect(episode.status).toBe("ready");
      expect(listCopies(handle.db, episodeId)[0].status).toBe("draft");
    } finally {
      handle.close();
    }
  });

  it("开启时：ready 期排到当天 20:00，期转 scheduled、文案转 queued", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const episodeId = await seedReadyEpisode(handle, "自动排到今晚");

      const result = autoScheduleEpisodes(handle.db, actor, {
        now: local(2027, 6, 1, 9),
      });
      expect(result.enabled).toBe(true);
      expect(result.scheduled).toHaveLength(1);
      expect(result.scheduled[0].episodeId).toBe(episodeId);

      const episode = getEpisode(handle.db, ownerSub, episodeId);
      const publishAt = new Date(episode.publishAt as string);
      expect(localDateKey(publishAt)).toBe("2027-06-01");
      expect(publishAt.getHours()).toBe(20);
      expect(publishAt.getMinutes()).toBe(0);
      expect(episode.status).toBe("scheduled");
      expect(listCopies(handle.db, episodeId)[0].status).toBe("queued");
    } finally {
      handle.close();
    }
  });

  it("当天 20:00 已过：排到次日 20:00；跨零点同样走次日", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const evening = await seedReadyEpisode(handle, "今晚已经过了", local(2027, 6, 1, 21));
      autoScheduleEpisodes(handle.db, actor, { now: local(2027, 6, 1, 21) });
      const eveningAt = new Date(
        getEpisode(handle.db, ownerSub, evening).publishAt as string,
      );
      expect(localDateKey(eveningAt)).toBe("2027-06-02");

      const midnight = await seedReadyEpisode(handle, "跨零点", local(2027, 6, 1, 23, 50));
      autoScheduleEpisodes(handle.db, actor, { now: local(2027, 6, 1, 23, 50) });
      const midnightAt = new Date(
        getEpisode(handle.db, ownerSub, midnight).publishAt as string,
      );
      // 次日已被「今晚已经过了」占用，跨零点这期顺延到再下一天。
      expect(localDateKey(midnightAt)).toBe("2027-06-03");
    } finally {
      handle.close();
    }
  });

  it("每天最多排 1 期：两期积压分别落在相邻两天", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const first = await seedReadyEpisode(handle, "第一期", local(2027, 6, 1, 8));
      const second = await seedReadyEpisode(handle, "第二期", local(2027, 6, 1, 8, 5));

      const result = autoScheduleEpisodes(handle.db, actor, {
        now: local(2027, 6, 1, 9),
      });
      expect(result.scheduled).toHaveLength(2);

      const firstAt = new Date(
        getEpisode(handle.db, ownerSub, first).publishAt as string,
      );
      const secondAt = new Date(
        getEpisode(handle.db, ownerSub, second).publishAt as string,
      );
      expect(localDateKey(firstAt)).toBe("2027-06-01");
      expect(localDateKey(secondAt)).toBe("2027-06-02");
      expect(firstAt.getHours()).toBe(20);
      expect(secondAt.getHours()).toBe(20);
      expect(localDateKey(firstAt)).not.toBe(localDateKey(secondAt));
    } finally {
      handle.close();
    }
  });

  it("已有 publishAt 不覆盖，并且占住当天，新期顺延一天", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const manualAt = local(2027, 6, 1, 22).toISOString();
      const manual = await seedReadyEpisode(
        handle,
        "人工设过时间",
        local(2027, 6, 1, 8),
        manualAt,
      );
      const fresh = await seedReadyEpisode(handle, "新排的一期", local(2027, 6, 1, 8, 5));

      const result = autoScheduleEpisodes(handle.db, actor, {
        now: local(2027, 6, 1, 9),
      });
      expect(result.scheduled.map((item) => item.episodeId)).toEqual([fresh]);

      const manualEpisode = getEpisode(handle.db, ownerSub, manual);
      expect(manualEpisode.publishAt).toBe(manualAt);

      const freshAt = new Date(getEpisode(handle.db, ownerSub, fresh).publishAt as string);
      expect(localDateKey(freshAt)).toBe("2027-06-02");
    } finally {
      handle.close();
    }
  });

  it("运营 tick 先排期再调度：新 ready 期不会被 auto 立即发走，到点后才发", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      saveMediaSettings(handle.db, actor, { publishMode: "auto", dailyLimit: 20 });
      const episodeId = await seedReadyEpisode(handle, "等到晚上再发", local(2027, 6, 1, 9));

      const bridge = new FakeBridge();
      const morning = await runMediaTick(handle.db, {
        actor,
        now: local(2027, 6, 1, 9),
        bridge,
      });
      expect(morning.scheduling.scheduled).toHaveLength(1);
      expect(morning.scheduling.scheduled[0].episodeId).toBe(episodeId);
      expect(morning.dispatched).toBe(0);
      expect(bridge.calls).toHaveLength(0);

      const episode = getEpisode(handle.db, ownerSub, episodeId);
      expect(episode.status).toBe("scheduled");
      expect(localDateKey(new Date(episode.publishAt as string))).toBe("2027-06-01");

      const due = await runMediaTick(handle.db, {
        actor,
        now: local(2027, 6, 1, 20, 5),
        bridge,
      });
      expect(due.scheduling.scheduled).toHaveLength(0);
      expect(due.dispatched).toBe(1);
      expect(bridge.calls).toHaveLength(1);
      expect(getEpisode(handle.db, ownerSub, episodeId).status).toBe("published");
    } finally {
      handle.close();
    }
  });
});
