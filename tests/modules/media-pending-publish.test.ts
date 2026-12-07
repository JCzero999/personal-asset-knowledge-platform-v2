import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildPendingPublishMessage,
  createEpisode,
  isPendingWechatCopy,
  listCopies,
  listPendingWechatCopies,
  loadPendingPublishState,
  markCopyPublished,
  prepareCopies,
  prunePendingPublishState,
  publishEpisode,
  runPendingPublishReminder,
  type PendingPublishItem,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const deps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
};

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pakp-pending-publish-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

class RecordingToast {
  enabled = true;
  calls: { title: string; body: string }[] = [];

  show(title: string, body: string): void {
    this.calls.push({ title, body });
  }
}

/**
 * 起一期并停到「等你点发布」：prepareCopies 生成两个平台文案，
 * manual 发布把非已发布文案置为 `manual`，正是公众号被桥接填好后的真实状态。
 */
async function seedManualEpisode(
  handle: DatabaseHandle,
  title: string,
): Promise<{ episodeId: string; wechatCopyId: string }> {
  const episode = await createEpisode(handle.db, actor, {
    sourceKind: "free",
    title,
    topicText: "公众号怎么发",
    bodyMarkdown: "# 公众号怎么发\n\n先写标题，再写正文。",
  });
  await prepareCopies(handle.db, actor, episode.id, { deps });
  await publishEpisode(handle.db, actor, episode.id, { mode: "manual", bridge: null });
  const wechat = listCopies(handle.db, episode.id).find(
    (copy) => copy.platform === "wechat_mp",
  );
  if (!wechat) throw new Error("没有生成公众号文案");
  return { episodeId: episode.id, wechatCopyId: wechat.id };
}

function item(title: string): PendingPublishItem {
  return {
    copyId: `c-${title}`,
    episodeId: `e-${title}`,
    episodeTitle: "期",
    title,
    status: "manual",
    updatedAt: "2026-12-07T10:00:00.000Z",
  };
}

describe("公众号待发表判定", () => {
  it("已生成 / 已填好且无链接才算；已发布、失败、其它平台都不算", () => {
    const base = {
      platform: "wechat_mp",
      status: "manual",
      body: "正文内容",
      externalUrl: null,
      publishedAt: null,
    };
    expect(isPendingWechatCopy(base)).toBe(true);
    expect(isPendingWechatCopy({ ...base, status: "draft" })).toBe(true);
    expect(isPendingWechatCopy({ ...base, status: "queued" })).toBe(true);
    expect(isPendingWechatCopy({ ...base, status: "published" })).toBe(false);
    expect(isPendingWechatCopy({ ...base, status: "failed" })).toBe(false);
    expect(isPendingWechatCopy({ ...base, status: "publishing" })).toBe(false);
    expect(isPendingWechatCopy({ ...base, platform: "xiaohongshu" })).toBe(false);
    expect(isPendingWechatCopy({ ...base, externalUrl: "https://mp.weixin.qq.com/s/x" })).toBe(false);
    expect(isPendingWechatCopy({ ...base, publishedAt: "2026-12-07T10:00:00.000Z" })).toBe(false);
    expect(isPendingWechatCopy({ ...base, body: "   " })).toBe(false);
  });

  it("多篇只汇总一条，标题最多列 3 篇", () => {
    const message = buildPendingPublishMessage([
      item("第一篇"),
      item("第二篇"),
      item("第三篇"),
      item("第四篇"),
    ]);
    expect(message).toContain("4 篇公众号文案");
    expect(message).toContain("第一篇、第二篇、第三篇");
    expect(message).toContain("等 4 篇");
    expect(message).toContain("去 /admin/media");
  });
});

describe("公众号待发表提醒", () => {
  it("已填未发会提醒一次；标记已发布后不再提醒", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const { wechatCopyId } = await seedManualEpisode(handle, "待发表一期");
      const dir = tempDir();
      const stateFile = join(dir, "pending-publish.json");
      const toast = new RecordingToast();
      const now = new Date(2026, 11, 7, 10, 0);

      const pending = listPendingWechatCopies(handle.db, actor.sub);
      expect(pending).toHaveLength(1);
      expect(pending[0].title).toContain("待发表一期");

      const first = await runPendingPublishReminder({
        db: handle.db,
        ownerSub: actor.sub,
        now,
        stateFile,
        toast,
      });
      expect(first.notified).toHaveLength(1);
      expect(toast.calls).toHaveLength(1);
      expect(toast.calls[0].title).toContain("公众号有文案等你点发表");
      expect(toast.calls[0].body).toContain("/admin/media");
      expect(loadPendingPublishState(stateFile).days["2026-12-07"].copyIds).toEqual([
        pending[0].copyId,
      ]);

      markCopyPublished(
        handle.db,
        actor,
        wechatCopyId,
        { externalUrl: "https://mp.weixin.qq.com/s/example" },
        now,
      );
      expect(listPendingWechatCopies(handle.db, actor.sub)).toHaveLength(0);

      const afterPublish = await runPendingPublishReminder({
        db: handle.db,
        ownerSub: actor.sub,
        now,
        stateFile,
        toast,
      });
      expect(afterPublish.pending).toHaveLength(0);
      expect(afterPublish.notified).toHaveLength(0);
      expect(toast.calls).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("同一份文案每个本地日最多提醒一次，次日可以再提醒", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      await seedManualEpisode(handle, "跨日提醒");
      const stateFile = join(tempDir(), "pending-publish.json");
      const toast = new RecordingToast();
      const dayOne = new Date(2026, 11, 7, 9, 0);
      const options = {
        db: handle.db,
        ownerSub: actor.sub,
        stateFile,
        toast,
      };

      expect((await runPendingPublishReminder({ ...options, now: dayOne })).notified).toHaveLength(1);
      expect((await runPendingPublishReminder({ ...options, now: dayOne })).notified).toHaveLength(0);
      expect(toast.calls).toHaveLength(1);

      const dayTwo = new Date(2026, 11, 8, 9, 0);
      expect((await runPendingPublishReminder({ ...options, now: dayTwo })).notified).toHaveLength(1);
      expect(toast.calls).toHaveLength(2);
      const state = loadPendingPublishState(stateFile);
      expect(state.days["2026-12-07"].copyIds).toHaveLength(1);
      expect(state.days["2026-12-08"].copyIds).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("多篇待发表只弹一条汇总，并全部记入当天去重", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const first = await seedManualEpisode(handle, "汇总甲");
      const second = await seedManualEpisode(handle, "汇总乙");
      expect(first.episodeId).not.toBe(second.episodeId);

      const stateFile = join(tempDir(), "pending-publish.json");
      const toast = new RecordingToast();
      const result = await runPendingPublishReminder({
        db: handle.db,
        ownerSub: actor.sub,
        now: new Date(2026, 11, 7, 11, 0),
        stateFile,
        toast,
      });

      expect(result.pending).toHaveLength(2);
      expect(result.notified).toHaveLength(2);
      expect(toast.calls).toHaveLength(1);
      expect(toast.calls[0].body).toContain("2 篇公众号文案");
      expect(toast.calls[0].body).toContain("汇总甲");
      expect(toast.calls[0].body).toContain("汇总乙");
      const state = loadPendingPublishState(stateFile);
      expect(state.days["2026-12-07"].copyIds).toHaveLength(2);
      expect(state.lastNotifiedCount).toBe(2);
    } finally {
      handle.close();
    }
  });

  it("弹窗关闭时不占当天名额；状态文件坏掉按未提醒处理", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      await seedManualEpisode(handle, "关闭弹窗");
      const dir = tempDir();
      const stateFile = join(dir, "pending-publish.json");
      const toast = new RecordingToast();
      toast.enabled = false;

      const first = await runPendingPublishReminder({
        db: handle.db,
        ownerSub: actor.sub,
        now: new Date(2026, 11, 7, 10, 0),
        stateFile,
        toast,
      });
      expect(first.notified).toHaveLength(0);
      expect(toast.calls).toHaveLength(0);
      expect(loadPendingPublishState(stateFile).days).toEqual({});

      const restored = await runPendingPublishReminder({
        db: handle.db,
        ownerSub: actor.sub,
        now: new Date(2026, 11, 7, 11, 0),
        stateFile,
        toast: { show: () => undefined },
      });
      expect(restored.notified).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("只保留最近 14 天的去重记录", () => {
    const state = {
      version: 1 as const,
      updatedAt: "2026-12-07T00:00:00.000Z",
      days: {
        "2026-11-20": { copyIds: ["old"], notifiedAt: "2026-11-20T00:00:00.000Z" },
        "2026-12-07": { copyIds: ["today"], notifiedAt: "2026-12-07T00:00:00.000Z" },
        "2027-01-01": { copyIds: ["future"], notifiedAt: "2027-01-01T00:00:00.000Z" },
      },
      lastNotifiedAt: null,
      lastNotifiedCount: 0,
    };
    const pruned = prunePendingPublishState(state, "2026-12-07");
    expect(Object.keys(pruned.days)).toEqual(["2026-12-07"]);
  });
});
