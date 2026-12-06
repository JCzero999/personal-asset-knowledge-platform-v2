import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ConflictError } from "../../src/domain/errors";
import {
  createManualDemandTopic,
  readAutoReviewSettings,
  revokeAutoApproval,
  runDemandAutoReview,
  saveAutoReviewSettings,
} from "../../src/modules/demand";
import { addLead, convertLeadToDemand, listLeads } from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { demandTopics } from "../../src/server/db/schema";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

describe("匿名线索与需求自动通过", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  it("线索只留题目文字，同一句话不会重复进箱", () => {
    const lead = addLead(handle.db, actor, {
      channel: "xiaohongshu",
      questionText: "@someone 简历第一轮就被刷，怎么改？",
    });
    expect(lead.questionText).not.toContain("@");
    expect(lead.questionText).toContain("简历");

    const emailLead = addLead(handle.db, actor, {
      channel: "other",
      questionText: "Excel 模板 a@b.com 怎么用",
    });
    expect(emailLead.questionText).not.toContain("a@b.com");

    expect(() =>
      addLead(handle.db, actor, {
        channel: "xiaohongshu",
        questionText: " 简历第一轮就被刷  怎么改",
      }),
    ).toThrow(ConflictError);
  });

  it("线索转成需求后仍是待审核；规则开着才自动通过", () => {
    const lead = listLeads(handle.db, actor.sub, "pending").find((item) =>
      item.questionText.includes("简历"),
    )!;
    const converted = convertLeadToDemand(handle.db, actor, lead.id);
    expect(converted.lead.status).toBe("converted");

    const pending = handle.db
      .select()
      .from(demandTopics)
      .all()
      .find((row) => row.id === converted.demandTopicId);
    expect(pending?.status).toBe("pending");

    saveAutoReviewSettings(handle.db, actor, {
      enabled: true,
      channels: ["manual", "douyin", "x"],
      keywords: ["简历"],
      dailyLimit: 10,
    });
    expect(readAutoReviewSettings(handle.db, actor.sub).enabled).toBe(true);

    const result = runDemandAutoReview(handle.db, actor, {
      onlyIds: [converted.demandTopicId],
    });
    expect(result.approved).toBe(1);

    const approved = handle.db
      .select()
      .from(demandTopics)
      .all()
      .find((row) => row.id === converted.demandTopicId);
    expect(approved?.status).toBe("approved");
    expect((approved?.reviewNote ?? "").startsWith("自动通过")).toBe(true);

    const revoked = revokeAutoApproval(handle.db, actor, converted.demandTopicId);
    expect(revoked.status).toBe("pending");
  });

  it("不命中关键词或不在这条渠道的题目不自动通过；每日上限生效", () => {
    const a = createManualDemandTopic(handle.db, actor, { topicText: "Excel 模板怎么做" });
    const b = createManualDemandTopic(handle.db, actor, { topicText: "简历排版怎么改" });
    const c = createManualDemandTopic(handle.db, actor, { topicText: "简历投递没有回音" });

    saveAutoReviewSettings(handle.db, actor, {
      enabled: true,
      channels: ["manual", "douyin", "x"],
      keywords: ["简历"],
      dailyLimit: 1,
    });

    const result = runDemandAutoReview(handle.db, actor, { onlyIds: [a.id, b.id, c.id] });
    expect(result.approved).toBe(1);
    expect(result.skipped).toBe(2);

    const rows = handle.db.select().from(demandTopics).all();
    expect(rows.find((row) => row.id === a.id)?.status).toBe("pending");
    const approvedOne = [b, c].find(
      (item) => rows.find((row) => row.id === item.id)?.status === "approved",
    );
    expect(approvedOne).toBeTruthy();

    const revoked = revokeAutoApproval(handle.db, actor, approvedOne!.id);
    expect(revoked.status).toBe("pending");
  });
});
