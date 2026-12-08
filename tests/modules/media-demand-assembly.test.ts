import { describe, expect, it } from "vitest";

import { localDateKey } from "../../src/lib/commerce";
import { GENERATED_PACK_MARKER } from "../../src/lib/generated-pack";
import { createManualDemandTopic, reviewDemandTopic } from "../../src/modules/demand";
import {
  demandTopicFingerprint,
  getEpisode,
  listCopies,
  runDailyDemandAssembly,
  saveMediaSettings,
} from "../../src/modules/media";
import { getGeneratedPack } from "../../src/modules/studio";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const ownerSub = "owner-assembly";
const actor = {
  sub: ownerSub,
  userId: ownerSub,
  permissions: ["settings:write", "system:read"],
};

const modelOutput = JSON.stringify({
  title: "把简历改到能过初筛",
  summary: "先改最近一段经历，再按岗位关键词补到项目里，最后删掉与岗位无关的内容。",
  audience: "投了很多简历但没有面试的人。",
  keyPoints: ["先改最近一段经历", "按岗位关键词补项目", "删掉无关内容"],
  steps: ["找出目标岗位的三个关键词", "把关键词写进最近一段经历", "删掉与岗位无关的内容"],
  checklist: ["每个关键词都能在简历里找到", "最近一段经历能说清结果"],
  cautions: ["不同岗位要各改一版，不要一份投所有"],
  evidenceIds: [],
});

const prepareDeps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
  visuals: false as const,
};

function approved(handle: DatabaseHandle, text: string): string {
  const topic = createManualDemandTopic(handle.db, actor, { topicText: text });
  reviewDemandTopic(handle.db, actor, topic.id, { status: "approved" });
  return topic.id;
}

function pending(handle: DatabaseHandle, text: string): string {
  return createManualDemandTopic(handle.db, actor, { topicText: text }).id;
}

function rejected(handle: DatabaseHandle, text: string): string {
  const topic = createManualDemandTopic(handle.db, actor, { topicText: text });
  reviewDemandTopic(handle.db, actor, topic.id, { status: "rejected" });
  return topic.id;
}

function count(handle: DatabaseHandle, table: string): number {
  const row = handle.sqlite
    .prepare(`select count(*) as n from ${table}`)
    .get() as { n: number };
  return row.n;
}

function topicStatus(handle: DatabaseHandle, id: string): string {
  const row = handle.sqlite
    .prepare("select status from demand_topics where id = ?")
    .get(id) as { status: string };
  return row.status;
}

const workingAi = {
  chat: async () => modelOutput,
  model: "test-model",
};

const localDate = (year: number, month: number, day: number, hour: number, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0);

describe("已通过需求自动装配（ADR-079）", () => {
  it("默认关闭：不写 pack、期、文案或运行记录", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      approved(handle, "默认关闭时不要动它");
      const result = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 1, 1, 9),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });

      expect(result.status).toBe("disabled");
      expect(result.enabled).toBe(false);
      expect(count(handle, "generated_packs")).toBe(0);
      expect(count(handle, "media_episodes")).toBe(0);
      expect(count(handle, "media_copies")).toBe(0);
      expect(count(handle, "demand_assembly_runs")).toBe(0);
      expect(count(handle, "objects")).toBe(0);
      expect(count(handle, "lifecycle_jobs")).toBe(0);
    } finally {
      handle.close();
    }
  });

  it("打开后只处理 approved，生成 1 份带来源标记的 pack、1 期与文案", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const approvedId = approved(handle, "应届生怎么改简历");
      const pendingId = pending(handle, "还在待审核的题目");
      const rejectedId = rejected(handle, "被拒绝的题目");
      saveMediaSettings(handle.db, actor, { demandDailyAssembly: true });

      const result = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 2, 1, 9),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });

      expect(result.status).toBe("done");
      expect(result.demandTopicId).toBe(approvedId);
      expect(result.packId).not.toBeNull();
      expect(result.episodeId).not.toBeNull();

      const pack = getGeneratedPack(handle.db, ownerSub, result.packId as string);
      expect(pack.generated).toBe(true);
      expect(pack.generatedBy).toBe("auto-assembly");
      expect(pack.demandTopicId).toBe(approvedId);
      expect(pack.bodyMarkdown).toContain(GENERATED_PACK_MARKER);
      expect(pack.bodyMarkdown).toContain("生成内容");

      const episode = getEpisode(handle.db, ownerSub, result.episodeId as string);
      expect(episode.sourceKind).toBe("pack");
      expect(episode.sourceId).toBe(pack.id);
      // 自动排期默认开启：装配出的期直接排到当天 20:00（本机本地时间）。
      expect(episode.publishAt).not.toBeNull();
      const scheduledAt = new Date(episode.publishAt as string);
      expect(localDateKey(scheduledAt)).toBe(localDateKey(localDate(2027, 2, 1, 9)));
      expect(scheduledAt.getHours()).toBe(20);
      expect(scheduledAt.getMinutes()).toBe(0);
      expect(episode.status).toBe("scheduled");

      const copies = listCopies(handle.db, episode.id);
      expect(copies).toHaveLength(1);
      expect(copies[0].platform).toBe("xiaohongshu");
      expect(copies[0].status).toBe("queued");

      expect(topicStatus(handle, approvedId)).toBe("approved");
      expect(topicStatus(handle, pendingId)).toBe("pending");
      expect(topicStatus(handle, rejectedId)).toBe("rejected");
      // 生成物本身不写 objects；自动装配同样会落一条外库作品草稿。
      expect(count(handle, "objects")).toBe(1);
      expect(
        handle.sqlite.prepare("select type, library, status from objects").get(),
      ).toEqual({ type: "work", library: "external", status: "draft" });
      expect(count(handle, "lifecycle_jobs")).toBe(0);
      expect(count(handle, "generated_packs")).toBe(1);
      expect(count(handle, "media_episodes")).toBe(1);
      expect(count(handle, "media_copies")).toBe(1);
      expect(count(handle, "demand_assembly_runs")).toBe(1);

      const run = handle.sqlite
        .prepare("select status, reason from demand_assembly_runs where id = ?")
        .get(result.runId) as { status: string; reason: string | null };
      expect(run.status).toBe("done");
      expect(run.reason).toBeNull();
    } finally {
      handle.close();
    }
  });

  it("每天最多 1 条；次日换下一条；第 8 天同一主题可再次装配", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const firstId = approved(handle, "第一天要装配的题目");
      const secondId = approved(handle, "第二天要装配的题目");
      saveMediaSettings(handle.db, actor, { demandDailyAssembly: true });

      const day1 = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 3, 1, 9),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(day1.status).toBe("done");
      expect(day1.demandTopicId).toBe(firstId);

      const sameDay = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 3, 1, 18),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(sameDay.status).toBe("skipped");
      expect(sameDay.reason).toContain("今天已经装配过");
      expect(count(handle, "generated_packs")).toBe(1);

      const day2 = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 3, 2, 9),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(day2.status).toBe("done");
      expect(day2.demandTopicId).toBe(secondId);
      expect(count(handle, "generated_packs")).toBe(2);

      // 第 8 天：第一条已满 7 天，可再次装配；第二条仍在 7 天内，被去重。
      const day8 = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 3, 8, 9, 1),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(day8.status).toBe("done");
      expect(day8.demandTopicId).toBe(firstId);
      expect(count(handle, "generated_packs")).toBe(3);
    } finally {
      handle.close();
    }
  });

  it("7 天内同一主题指纹重复时跳过，即使来自另一条需求", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      approved(handle, "简历怎么改？");
      approved(handle, "简历 怎么改");
      saveMediaSettings(handle.db, actor, { demandDailyAssembly: true });

      const day1 = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 4, 1, 9),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(day1.status).toBe("done");

      const day2 = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 4, 2, 9),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(day2.status).toBe("skipped");
      expect(day2.reason).toContain("近 7 天");

      expect(demandTopicFingerprint("简历怎么改？")).toBe(
        demandTopicFingerprint("简历 怎么改"),
      );
      expect(demandTopicFingerprint("简历 怎么改")).toBe("简历怎么改");
      expect(count(handle, "generated_packs")).toBe(1);
      expect(count(handle, "demand_assembly_runs")).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("失败写 failed 与原因，当天不重试，次日可重新判断", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      approved(handle, "模型失败时不要重试到死");
      saveMediaSettings(handle.db, actor, { demandDailyAssembly: true });

      const failingAi = {
        chat: async () => {
          throw new Error("模型暂时不可用");
        },
        model: "test-model",
      };

      const failed = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 5, 1, 9),
        deps: { ai: failingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(failed.status).toBe("failed");
      expect(failed.reason).toContain("模型暂时不可用");
      expect(count(handle, "generated_packs")).toBe(0);

      const run = handle.sqlite
        .prepare("select status, reason from demand_assembly_runs where id = ?")
        .get(failed.runId) as { status: string; reason: string | null };
      expect(run.status).toBe("failed");
      expect(run.reason).toContain("模型暂时不可用");

      const retrySameDay = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 5, 1, 20),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(retrySameDay.status).toBe("skipped");
      expect(retrySameDay.reason).toContain("今天已经装配过");
      expect(count(handle, "generated_packs")).toBe(0);

      const nextDay = await runDailyDemandAssembly(handle.db, actor, {
        now: localDate(2027, 5, 2, 9),
        deps: { ai: workingAi, prepare: prepareDeps, platforms: ["xiaohongshu"] },
      });
      expect(nextDay.status).toBe("done");
      expect(count(handle, "generated_packs")).toBe(1);
    } finally {
      handle.close();
    }
  });
});
