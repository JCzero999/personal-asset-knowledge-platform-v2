import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  collectOwnComments,
  CommentBridgeUnavailableError,
  COMMENT_BACKOFF_MS,
  convertLeadToDemand,
  createEpisode,
  importLeads,
  listCommentSyncs,
  listCopies,
  listLeads,
  markCopyPublished,
  prepareCopies,
  readMediaSettings,
  saveMediaSettings,
  type CommentCollectRequest,
  type CommentCollectResult,
  type MediaCommentBridge,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

class FakeCommentBridge implements MediaCommentBridge {
  calls: CommentCollectRequest[] = [];
  result: CommentCollectResult = { ok: true, comments: [], worksScanned: 1 };
  error: Error | null = null;

  async collect(request: CommentCollectRequest): Promise<CommentCollectResult> {
    this.calls.push(request);
    if (this.error) throw this.error;
    return this.result;
  }
}

async function seedPublishedWork(handle: DatabaseHandle, url: string): Promise<string> {
  const episode = await createEpisode(handle.db, actor, {    sourceKind: "free",
    title: "简历怎么改",
    topicText: "简历怎么改",
    bodyMarkdown: "# 简历怎么改\n\n先改最近一段经历。",
  });
  await prepareCopies(handle.db, actor, episode.id, { platforms: ["xiaohongshu"] });
  const copy = listCopies(handle.db, episode.id).find((item) => item.platform === "xiaohongshu")!;
  markCopyPublished(handle.db, actor, copy.id, { externalUrl: url });
  return copy.id;
}

describe("粘贴导入评论", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  it("一行一条，去身份、去重，重复行只计数不打回整批", () => {
    const result = importLeads(handle.db, actor, {
      channel: "xiaohongshu",
      text: [
        "@someone 简历第一轮就被刷，怎么改？",
        "",
        "没有经验能投什么岗位？",
        "简历第一轮就被刷，怎么改",
      ].join("\n"),
    });

    expect(result.created).toHaveLength(2);
    expect(result.duplicates).toBe(1);
    expect(result.rejected).toHaveLength(0);
    expect(result.created[0]?.questionText).not.toContain("@");
    expect(result.created[0]?.questionText).toContain("简历");
  });

  it("导入的线索还能走原来的转需求链路", () => {
    const lead = listLeads(handle.db, actor.sub, "pending")[0]!;
    const converted = convertLeadToDemand(handle.db, actor, lead.id);
    expect(converted.lead.status).toBe("converted");
    expect(converted.demandTopicId).toBeTruthy();
  });

  it("坏行只返回行号与原因，不把整批打回", () => {
    const result = importLeads(handle.db, actor, {
      channel: "other",
      text: ["a", "Excel 模板怎么用"].join("\n"),
    });
    expect(result.created).toHaveLength(1);
    expect(result.rejected[0]?.line).toBe(1);
  });
});

describe("只读评论采集", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  const now = new Date("2026-12-07T08:00:00.000Z");

  it("开关没开时只返回 skipped，不读账号也不落记录", async () => {
    const bridge = new FakeCommentBridge();
    const outcome = await collectOwnComments(handle.db, actor, { bridge, now });
    expect(outcome.status).toBe("skipped");
    expect(outcome.reason).toContain("没有开启");
    expect(bridge.calls).toHaveLength(0);
    expect(listCommentSyncs(handle.db, actor.sub)).toHaveLength(0);
  });

  it("桥接没配置时记 skipped，不抛错", async () => {
    saveMediaSettings(handle.db, actor, {
      publishMode: "manual",
      dailyLimit: 3,
      commentsEnabled: true,
    });
    expect(readMediaSettings(handle.db, actor.sub).commentsEnabled).toBe(true);

    await seedPublishedWork(handle, "https://www.xiaohongshu.com/explore/abc123");

    const outcome = await collectOwnComments(handle.db, actor, { bridge: null, now });
    expect(outcome.status).toBe("skipped");
    expect(outcome.message).toContain("本机桥接");
    const runs = listCommentSyncs(handle.db, actor.sub);
    expect(runs[0]?.status).toBe("skipped");
  });

  it("只把自己作品链接交给桥接，评论去身份后进线索；当天不重复读", async () => {
    const workUrl = "https://www.xiaohongshu.com/explore/def456";
    const copyId = await seedPublishedWork(handle, workUrl);
    const bridge = new FakeCommentBridge();
    bridge.result = {
      ok: true,
      worksScanned: 1,
      comments: [
        { text: "@fan 简历怎么改", work: copyId },
        { text: "Excel 模板怎么用", work: copyId },
        { text: "这条来自未知作品", work: "unknown" },
      ],
    };

    const outcome = await collectOwnComments(handle.db, actor, { bridge, now, force: true });
    expect(outcome.status).toBe("ok");
    expect(outcome.commentsFound).toBe(3);
    expect(outcome.leadsCreated).toBe(3);
    expect(bridge.calls[0]?.works.every((work) => work.url.startsWith("https://www.xiaohongshu.com/"))).toBe(true);
    expect(bridge.calls[0]?.works.length).toBeLessThanOrEqual(5);

    const leads = listLeads(handle.db, actor.sub, "all");
    expect(leads[0]?.questionText).not.toContain("@");
    const fromWork = leads.find((lead) => lead.questionText.includes("简历"));
    expect(fromWork?.sourceUrl).toBe(workUrl);
    const unknownWork = leads.find((lead) => lead.questionText.includes("未知作品"));
    expect(unknownWork?.sourceUrl).toBeNull();

    const again = await collectOwnComments(handle.db, actor, {
      bridge,
      now: new Date("2026-12-07T09:00:00.000Z"),
    });
    expect(again.status).toBe("skipped");
    expect(again.reason).toContain("今天已经读过");
    expect(bridge.calls).toHaveLength(1);
  });

  it("强制重读时同样的评论只计重复，不重复建线索", async () => {
    const bridge = new FakeCommentBridge();
    const leadsBefore = listLeads(handle.db, actor.sub, "all").length;
    bridge.result = {
      ok: true,
      worksScanned: 1,
      comments: [{ text: "Excel 模板怎么用", work: null }],
    };

    const outcome = await collectOwnComments(handle.db, actor, {
      bridge,
      now: new Date("2026-12-07T10:00:00.000Z"),
      force: true,
    });
    expect(outcome.status).toBe("ok");
    expect(outcome.duplicates).toBe(1);
    expect(listLeads(handle.db, actor.sub, "all")).toHaveLength(leadsBefore);
  });

  it("桥接连不上记 skipped，不当成桥接代码失败", async () => {
    const other = openDatabase({ file: ":memory:" });
    try {
      saveMediaSettings(other.db, actor, {
        publishMode: "manual",
        dailyLimit: 3,
        commentsEnabled: true,
      });
      await seedPublishedWork(other, "https://www.xiaohongshu.com/explore/ghi789");
      const bridge = new FakeCommentBridge();
      bridge.error = new CommentBridgeUnavailableError("fetch failed");

      const outcome = await collectOwnComments(other.db, actor, {
        bridge,
        now,
        force: true,
      });
      expect(outcome.status).toBe("skipped");
      expect(outcome.message).toContain("连不上本机桥接");
      expect(listCommentSyncs(other.db, actor.sub)[0]?.status).toBe("skipped");
    } finally {
      other.close();
    }
  });

  it("skipped 不占整天：30 分钟内退避，超过后自动重试", async () => {
    const other = openDatabase({ file: ":memory:" });
    try {
      saveMediaSettings(other.db, actor, {
        publishMode: "manual",
        dailyLimit: 3,
        commentsEnabled: true,
      });
      await seedPublishedWork(other, "https://www.xiaohongshu.com/explore/skip123");
      const bridge = new FakeCommentBridge();
      bridge.error = new CommentBridgeUnavailableError("fetch failed");

      const first = await collectOwnComments(other.db, actor, {
        bridge,
        now: new Date("2026-12-07T08:00:00.000Z"),
        force: true,
      });
      expect(first.status).toBe("skipped");
      expect(listCommentSyncs(other.db, actor.sub)[0]?.status).toBe("skipped");

      const tooSoon = await collectOwnComments(other.db, actor, {
        bridge,
        now: new Date("2026-12-07T08:10:00.000Z"),
      });
      expect(tooSoon.status).toBe("skipped");
      expect(tooSoon.reason).toContain("30 分钟");
      expect(bridge.calls).toHaveLength(1);

      bridge.error = null;
      bridge.result = { ok: true, worksScanned: 1, comments: [] };
      const retried = await collectOwnComments(other.db, actor, {
        bridge,
        now: new Date("2026-12-07T08:31:00.000Z"),
      });
      expect(retried.status).toBe("ok");
      expect(bridge.calls).toHaveLength(2);

      // 成功后当天不再自动重读，和原来的每日一次一致。
      const again = await collectOwnComments(other.db, actor, {
        bridge,
        now: new Date("2026-12-07T09:00:00.000Z"),
      });
      expect(again.status).toBe("skipped");
      expect(again.reason).toContain("今天已经读过");
    } finally {
      other.close();
    }
  });

  it("桥接抛错记 failed，30 分钟内退避", async () => {
    const bridge = new FakeCommentBridge();
    bridge.error = new Error("ego 挂了 Bearer secret-token");

    const failed = await collectOwnComments(handle.db, actor, {
      bridge,
      now: new Date("2026-12-08T08:00:00.000Z"),
      force: true,
    });
    expect(failed.status).toBe("failed");
    expect(failed.message).not.toContain("secret-token");
    expect(listCommentSyncs(handle.db, actor.sub)[0]?.status).toBe("failed");

    const backoff = await collectOwnComments(handle.db, actor, {
      bridge,
      now: new Date("2026-12-08T08:10:00.000Z"),
    });
    expect(backoff.status).toBe("skipped");
    expect(backoff.reason).toContain("30 分钟");
    expect(bridge.calls).toHaveLength(1);

    const retried = await collectOwnComments(handle.db, actor, {
      bridge,
      now: new Date(new Date("2026-12-08T08:00:00.000Z").getTime() + COMMENT_BACKOFF_MS + 60_000),
      force: true,
    });
    expect(retried.status).toBe("failed");
    expect(bridge.calls).toHaveLength(2);
  });
});
