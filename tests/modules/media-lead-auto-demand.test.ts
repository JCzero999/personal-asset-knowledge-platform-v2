import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  addLead,
  assessLeadForAutoDemand,
  collectOwnComments,
  createEpisode,
  importLeads,
  listCopies,
  listLeads,
  markCopyPublished,
  maybeAutoConvertLeadToDemand,
  prepareCopies,
  saveMediaSettings,
  summarizeLeadForDemand,
  type CommentCollectResult,
  type MediaCommentBridge,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { demandTopics, mediaLeadDemandRuns } from "../../src/server/db/schema";

const BASE_ACTOR = {
  sub: "owner-lead-auto",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const ELIGIBLE = "简历第一轮就被刷了怎么改";
const ELIGIBLE_2 = "没有经验可以投什么岗位";
const ELIGIBLE_3 = "面试总被问到离职原因";
const ELIGIBLE_4 = "Excel 模板怎么快速套用";

class FakeCommentBridge implements MediaCommentBridge {
  result: CommentCollectResult = { ok: true, comments: [], worksScanned: 1 };

  async collect(): Promise<CommentCollectResult> {
    return this.result;
  }
}

describe("线索按规则自动转待审核需求（ADR-080）", () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterEach(() => {
    handle.close();
  });

  function enable(actor = BASE_ACTOR) {
    saveMediaSettings(handle.db, actor, { leadAutoDemand: true });
  }

  function demandRows() {
    return handle.db.select().from(demandTopics).all();
  }

  it("默认关闭：新线索不创建需求，也不写运行记录", () => {
    const result = importLeads(handle.db, BASE_ACTOR, {
      channel: "xiaohongshu",
      text: ELIGIBLE,
    });

    expect(result.created).toHaveLength(1);
    expect(result.autoDemand).toEqual({ created: 0, skipped: 0, ignored: 0 });
    expect(result.created[0]?.demandTopicId).toBeNull();
    expect(demandRows()).toHaveLength(0);
    expect(handle.db.select().from(mediaLeadDemandRuns).all()).toHaveLength(0);
  });

  it("打开后一条合格线索生成 1 条 pending 需求，来源与 lead id 可回溯", () => {
    enable();
    const result = importLeads(handle.db, BASE_ACTOR, {
      channel: "xiaohongshu",
      text: `${ELIGIBLE}？`,
    });

    expect(result.autoDemand.created).toBe(1);
    expect(result.created[0]?.status).toBe("converted");
    const topic = demandRows()[0];
    expect(topic.status).toBe("pending");
    expect(topic.channel).toBe("lead");
    expect(topic.sourceTopicId).toBe(`lead:${result.created[0]?.id}`);
    expect(topic.topicText).toBe(ELIGIBLE);

    const lead = listLeads(handle.db, BASE_ACTOR.sub, "converted")[0];
    expect(lead?.demandTopicId).toBe(topic.id);

    const run = handle.db.select().from(mediaLeadDemandRuns).all()[0];
    expect(run?.status).toBe("created");
    expect(run?.leadId).toBe(result.created[0]?.id);
    expect(run?.demandTopicId).toBe(topic.id);
  });

  it("短文本、纯表情、纯链接都被忽略", () => {
    enable();
    const result = importLeads(handle.db, BASE_ACTOR, {
      channel: "xiaohongshu",
      text: [
        "简历怎么改",
        "😀😀😀😀😀😀😀😀😀",
        "https://example.com/only-link",
      ].join("\n"),
    });

    expect(result.created).toHaveLength(2);
    expect(result.rejected).toHaveLength(1);
    expect(result.autoDemand).toEqual({ created: 0, skipped: 0, ignored: 2 });
    expect(demandRows()).toHaveLength(0);
    expect(handle.db.select().from(mediaLeadDemandRuns).all()).toHaveLength(0);
  });

  it("纯函数口径：有效字符阈值与标题摘要一致", () => {
    expect(assessLeadForAutoDemand("简历怎么改").eligible).toBe(false);
    expect(assessLeadForAutoDemand("😀😀😀😀😀😀😀😀").eligible).toBe(false);
    expect(assessLeadForAutoDemand("https://example.com/a").eligible).toBe(false);
    expect(assessLeadForAutoDemand(ELIGIBLE).eligible).toBe(true);
    expect(summarizeLeadForDemand(`？？${ELIGIBLE}！！`)).toBe(ELIGIBLE);
  });

  it("7 天内同指纹去重，第 8 天可以再建一条", () => {
    enable();
    const day0 = new Date("2026-12-01T04:00:00Z");
    const first = importLeads(
      handle.db,
      BASE_ACTOR,
      { channel: "xiaohongshu", text: ELIGIBLE },
      day0,
    );
    expect(first.autoDemand.created).toBe(1);

    // 换一个渠道，线索本身不算重复；但需求题目指纹相同，应跳过。
    const second = importLeads(
      handle.db,
      BASE_ACTOR,
      { channel: "wechat_mp", text: ELIGIBLE },
      new Date(day0.getTime() + 60 * 60 * 1000),
    );
    expect(second.created).toHaveLength(1);
    expect(second.autoDemand.skipped).toBe(1);
    expect(demandRows()).toHaveLength(1);

    const day8 = new Date(day0.getTime() + 8 * 24 * 60 * 60 * 1000);
    const third = importLeads(
      handle.db,
      BASE_ACTOR,
      { channel: "douyin", text: ELIGIBLE },
      day8,
    );
    expect(third.autoDemand.created).toBe(1);
    expect(demandRows()).toHaveLength(2);
    expect(demandRows().map((row) => row.channel)).toEqual(["lead", "lead"]);
    expect(demandRows().every((row) => row.status === "pending")).toBe(true);
  });

  it("每天最多 3 条，第 4 条记 skipped，线索留在箱里", () => {
    enable();
    const result = importLeads(handle.db, BASE_ACTOR, {
      channel: "xiaohongshu",
      text: [ELIGIBLE, ELIGIBLE_2, ELIGIBLE_3, ELIGIBLE_4].join("\n"),
    });

    expect(result.autoDemand.created).toBe(3);
    expect(result.autoDemand.skipped).toBe(1);
    expect(demandRows()).toHaveLength(3);

    const runs = handle.db.select().from(mediaLeadDemandRuns).all();
    expect(runs.filter((row) => row.status === "created")).toHaveLength(3);
    const skipped = runs.filter((row) => row.status === "skipped");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.reason).toContain("每天 3 条上限");
    expect(result.created.filter((lead) => lead.status === "pending")).toHaveLength(1);
  });

  it("自动转出的需求绝不自动 approved", () => {
    enable();
    const result = importLeads(handle.db, BASE_ACTOR, {
      channel: "xiaohongshu",
      text: ELIGIBLE,
    });
    expect(result.autoDemand.created).toBe(1);
    expect(demandRows()[0]?.status).toBe("pending");
  });

  it("单条新增线索同样按开关同步转换", () => {
    enable();
    const lead = addLead(handle.db, BASE_ACTOR, {
      channel: "other",
      questionText: ELIGIBLE,
    });
    expect(lead.status).toBe("converted");
    expect(lead.demandTopicId).toBe(demandRows()[0]?.id);
  });

  it("评论采集写入的线索也走同一规则", async () => {
    enable();
    saveMediaSettings(handle.db, BASE_ACTOR, {
      commentsEnabled: true,
      leadAutoDemand: true,
    });
    const episode = await createEpisode(handle.db, BASE_ACTOR, {
      sourceKind: "free",
      title: "简历怎么改",
      topicText: "简历怎么改",
      bodyMarkdown: "# 简历怎么改\n\n先改最近一段经历。",
    });
    await prepareCopies(handle.db, BASE_ACTOR, episode.id, { platforms: ["xiaohongshu"] });
    const copy = listCopies(handle.db, episode.id).find(
      (item) => item.platform === "xiaohongshu",
    )!;
    markCopyPublished(handle.db, BASE_ACTOR, copy.id, {
      externalUrl: "https://www.xiaohongshu.com/explore/abcdef",
    });

    const bridge = new FakeCommentBridge();
    bridge.result = {
      ok: true,
      worksScanned: 1,
      comments: [{ text: ELIGIBLE, work: copy.id }],
    };
    const outcome = await collectOwnComments(handle.db, BASE_ACTOR, { bridge });

    expect(outcome.status).toBe("ok");
    expect(outcome.leadsCreated).toBe(1);
    expect(demandRows()).toHaveLength(1);
    expect(demandRows()[0]?.status).toBe("pending");
    expect(demandRows()[0]?.channel).toBe("lead");
  });

  it("直接调用服务时，关闭开关不写任何记录", () => {
    const result = maybeAutoConvertLeadToDemand(
      handle.db,
      BASE_ACTOR,
      { id: "lead-demo", questionText: ELIGIBLE, sourceUrl: null },
    );
    expect(result.status).toBe("disabled");
    expect(demandRows()).toHaveLength(0);
    expect(handle.db.select().from(mediaLeadDemandRuns).all()).toHaveLength(0);
  });
});
