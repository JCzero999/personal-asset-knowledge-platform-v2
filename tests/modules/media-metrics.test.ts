import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ValidationError } from "../../src/domain/errors";
import {
  createEpisode,
  listCopies,
  listMetricsWindow,
  markCopyPublished,
  metricReminder,
  prepareCopies,
  recordMetric,
  shiftDateKey,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-metrics",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

async function createCopy(handle: DatabaseHandle, title: string, published: boolean) {
  const episode = await createEpisode(handle.db, actor, {
    sourceKind: "free",
    title,
    topicText: "简历怎么改",
    bodyMarkdown: `# ${title}\n\n先改最近一段经历。`,
  });
  const result = await prepareCopies(handle.db, actor, episode.id, { platforms: ["xiaohongshu"] });
  const copy = result.copies[0];
  if (published) {
    markCopyPublished(handle.db, actor, copy.id, {
      externalUrl: "https://www.xiaohongshu.com/explore/test",
    });
  }
  return copy;
}

describe("自媒体运营：作品数据采集 v1", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  it("日期键加减天数跨月正确", () => {
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDateKey("2026-12-10", -6)).toBe("2026-12-04");
  });

  it("同一条作品同一天覆盖，不产生第二条", async () => {
    const copy = await createCopy(handle, "覆盖测试", true);
    recordMetric(handle.db, actor, {
      copyId: copy.id,
      collectedAt: "2026-12-10",
      views: 100,
      likes: 5,
      comments: 2,
      shares: 1,
      followersDelta: 3,
    });
    recordMetric(handle.db, actor, {
      copyId: copy.id,
      collectedAt: "2026-12-10",
      views: 120,
      likes: 7,
      comments: 4,
      shares: 2,
      followersDelta: 5,
    });

    const rows = listMetricsWindow(handle.db, actor.sub, {
      today: "2026-12-10",
      days: 7,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.views).toBe(120);
    expect(rows[0]?.followersDelta).toBe(5);
  });

  it("近 7 天窗口含今天与前 6 天，第 8 天不进", async () => {
    const copy = await createCopy(handle, "窗口测试", true);
    recordMetric(handle.db, actor, {
      copyId: copy.id,
      collectedAt: "2026-12-03",
      views: 8,
    });
    recordMetric(handle.db, actor, {
      copyId: copy.id,
      collectedAt: "2026-12-04",
      views: 7,
    });
    recordMetric(handle.db, actor, {
      copyId: copy.id,
      collectedAt: "2026-12-10",
      views: 10,
    });

    const rows = listMetricsWindow(handle.db, actor.sub, {
      today: "2026-12-10",
      days: 7,
    });
    expect(rows.map((row) => row.collectedAt)).toEqual(["2026-12-10", "2026-12-04"]);
    expect(rows.every((row) => row.copyTitle === "窗口测试")).toBe(true);
  });

  it("每日提醒只算已发布且今天还没登记的作品", async () => {
    const published = await createCopy(handle, "已发布作品", true);
    await createCopy(handle, "还没发布的作品", false);

    const before = metricReminder(handle.db, actor.sub, "2026-12-10");
    expect(before.publishedCount).toBe(1);
    expect(before.pendingCount).toBe(1);
    expect(before.recordedTodayCount).toBe(0);
    expect(before.works[0]?.copyId).toBe(published.id);

    recordMetric(handle.db, actor, {
      copyId: published.id,
      collectedAt: "2026-12-10",
      views: 30,
    });
    const after = metricReminder(handle.db, actor.sub, "2026-12-10");
    expect(after.pendingCount).toBe(0);
    expect(after.recordedTodayCount).toBe(1);
    expect(after.works[0]?.recordedToday).toBe(true);
  });

  it("只统计本人作品，别人的数据不混进来", async () => {
    const copy = await createCopy(handle, "我的作品", true);
    recordMetric(handle.db, actor, {
      copyId: copy.id,
      collectedAt: "2026-12-10",
      views: 12,
    });

    expect(listMetricsWindow(handle.db, "another-owner", { today: "2026-12-10" })).toEqual([]);
    expect(metricReminder(handle.db, "another-owner", "2026-12-10").publishedCount).toBe(0);
  });

  it("负数和非法日期被拦住", async () => {
    const copy = await createCopy(handle, "校验测试", true);
    expect(() =>
      recordMetric(handle.db, actor, {
        copyId: copy.id,
        collectedAt: "2026-12-10",
        views: -1,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      recordMetric(handle.db, actor, {
        copyId: copy.id,
        collectedAt: "2026/12/10",
        views: 1,
      }),
    ).toThrow(ValidationError);
  });

  it("没有发布的作品不会出现在登记列表里", async () => {
    await createCopy(handle, "草稿作品", false);
    const reminder = metricReminder(handle.db, actor.sub, "2026-12-10");
    expect(reminder.works).toEqual([]);
    // listCopies 仍能看到这份草稿，只是不能登记数据。
    expect(reminder.publishedCount).toBe(0);
  });

  it("发布列表的标题与平台可用于界面登记", async () => {
    const copy = await createCopy(handle, "登记列表测试", true);
    const reminder = metricReminder(handle.db, actor.sub, "2026-12-10");
    expect(reminder.works[0]).toMatchObject({
      copyId: copy.id,
      title: "登记列表测试",
      platform: "xiaohongshu",
    });
    // 保证 listCopies 与提醒用的是同一份文案。
    expect(listCopies(handle.db, copy.episodeId)[0]?.title).toBe("登记列表测试");
  });
});
