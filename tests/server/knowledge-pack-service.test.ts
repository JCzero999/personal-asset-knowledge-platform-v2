import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildValueScores } from "../../src/domain/value";
import type { BusinessObject } from "../../src/domain/objects";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { SqliteObjectRepository } from "../../src/server/repositories/sqlite-object-repository";
import { parseMinLevel, exportKnowledgePack } from "../../src/server/services/knowledge-pack-service";
import { actor } from "../helpers/actor";

/**
 * 知识包是只读拷贝：等级线、归属、归档都在读侧过滤，
 * 导出前后对象行与队列表必须逐字相同。
 */

const at = "2026-12-04T00:00:00.000Z";

function scores(point: number) {
  return buildValueScores({
    scores: {
      practice: point,
      reuse: point,
      transferability: point,
      uniqueness: point,
      timeliness: point,
    },
    assessedAt: at,
    model: "test",
    source: "model",
  });
}

let handle: DatabaseHandle;
let repo: SqliteObjectRepository;

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
});

afterAll(() => {
  handle.close();
});

beforeEach(() => {
  handle.sqlite.exec(`
    DELETE FROM lifecycle_jobs;
    DELETE FROM sync_jobs;
    DELETE FROM library_events;
    DELETE FROM content_refs;
    DELETE FROM audit_events;
    DELETE FROM value_assessment_history;
    DELETE FROM objects;
  `);
  repo = new SqliteObjectRepository(handle.db);
});

async function internalAsset(
  title: string,
  point: number,
  extras: { ownerSub?: string; originWorkId?: string; contentSnapshot?: string } = {},
): Promise<BusinessObject> {
  const value = scores(point);
  return repo.create({
    type: "asset",
    title,
    library: "internal",
    ownerSub: extras.ownerSub ?? "u1",
    category: "course",
    aiStatus: "approved",
    valueLevel: value.level,
    valueScores: value,
    valueAssessedAt: value.assessedAt,
    contentSnapshot: extras.contentSnapshot ?? `${title}的快照`,
    originWorkId: extras.originWorkId ?? null,
    sourceType: extras.originWorkId ? "practiced_work" : "external_direct",
  });
}

function fingerprint() {
  return {
    objects: handle.sqlite
      .prepare(
        `select id, revision, updated_at, library, ai_status, value_level, title, content_snapshot
           from objects order by id`,
      )
      .all(),
    refs: handle.sqlite.prepare("select count(*) as n from content_refs").get(),
    syncJobs: handle.sqlite.prepare("select count(*) as n from sync_jobs").get(),
    lifecycleJobs: handle.sqlite.prepare("select count(*) as n from lifecycle_jobs").get(),
    history: handle.sqlite.prepare("select count(*) as n from value_assessment_history").get(),
  };
}

describe("exportKnowledgePack", () => {
  it("只带出不低于 A 的本人未归档内库资产，并保持源数据不变", async () => {
    const work = await repo.create({
      type: "work",
      title: "来源课",
      library: "external",
      category: "course",
      ownerSub: "u1",
    });
    const sellable = await internalAsset("可售方法", 5, {
      originWorkId: work.id,
      contentSnapshot: "先写结论，再写步骤。",
    });
    await internalAsset("甲等补充", 4);
    await internalAsset("乙等留下", 3);
    await internalAsset("别人的", 5, { ownerSub: "u2" });
    const archived = await internalAsset("已归档高分", 5);
    await repo.archive(archived.id, at, actor("u1"));
    await repo.create({
      type: "asset",
      title: "还在外库",
      library: "external",
      ownerSub: "u1",
      aiStatus: "unscored",
    });

    const before = fingerprint();
    const pack = await exportKnowledgePack(handle.db, actor("u1"), {
      minLevel: "A",
      now: new Date("2026-12-04T01:00:00.000Z"),
      lightrag: { mode: "skip" },
    });
    const after = fingerprint();

    expect(after).toEqual(before);
    expect(pack.metadata.assetCount).toBe(2);
    expect(pack.metadata.levels).toMatchObject({ S: 1, A: 1, B: 0, C: 0 });
    expect(pack.markdown).toContain("可售方法");
    expect(pack.markdown).toContain("甲等补充");
    expect(pack.markdown).toContain("先写结论，再写步骤。");
    expect(pack.markdown).toContain("来源课");
    expect(pack.markdown).toContain("分类：课程");
    expect(pack.markdown).not.toContain("乙等留下");
    expect(pack.markdown).not.toContain("别人的");
    expect(pack.markdown).not.toContain("已归档高分");
    expect(pack.markdown).not.toContain("还在外库");
    expect(pack.metadata.assets.map((item) => item.id)).toEqual(
      expect.arrayContaining([sellable.id]),
    );
    expect(pack.metadata.graph.local.edges).toEqual([
      { source: sellable.id, target: work.id, label: "来源作品" },
    ]);
    expect(pack.metadata.readonly).toBe(true);
    expect(pack.metadata.billing).toBe(false);
  });

  it("LightRAG 失败不影响资产导出，也不写库", async () => {
    await internalAsset("可售方法", 5, { contentSnapshot: "正文保持原样" });
    const before = fingerprint();

    const pack = await exportKnowledgePack(handle.db, actor("u1"), {
      lightrag: {
        mode: "try",
        label: "可售方法",
        load: async () => {
          throw new Error("LightRAG 拒绝连接");
        },
      },
    });

    expect(fingerprint()).toEqual(before);
    expect(pack.markdown).toContain("正文保持原样");
    expect(pack.metadata.graph.lightrag.status).toBe("unavailable");
  });

  it("LightRAG 成功时把邻域写进元数据，源对象不变", async () => {
    await internalAsset("可售方法", 5);
    const before = fingerprint();

    const pack = await exportKnowledgePack(handle.db, actor("u1"), {
      lightrag: {
        mode: "try",
        load: async () => ({
          nodes: [
            { id: "方法", type: "concept", description: "很长的描述", filePath: "secret/path" },
          ],
          edges: [
            { source: "方法", target: "步骤", description: "包含", filePath: "secret/path" },
          ],
        }),
      },
    });

    expect(fingerprint()).toEqual(before);
    expect(pack.metadata.graph.lightrag).toMatchObject({
      status: "included",
      center: "可售方法",
    });
    expect(pack.markdown).toContain("`方法`");
    expect(pack.markdown).not.toContain("secret/path");
  });

  it("没有达标资产时仍给出空包", async () => {
    const pack = await exportKnowledgePack(handle.db, actor("u1"), { lightrag: { mode: "skip" } });
    expect(pack.metadata.assetCount).toBe(0);
    expect(pack.markdown).toContain("没有达到等级线的内库资产");
  });

  it("非法等级被拒绝", () => {
    expect(parseMinLevel(null)).toBe("A");
    expect(parseMinLevel("b")).toBe("B");
    expect(() => parseMinLevel("Z")).toThrow(/minLevel/);
  });
});
