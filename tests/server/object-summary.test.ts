import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { SqliteObjectRepository } from "../../src/server/repositories/sqlite-object-repository";
import { seedCategory, seedTag } from "../helpers/seed";
import type { CreateObjectInput } from "../../src/server/ports/object-repository";

/**
 * `summarize` 是工作台侧栏与系统页的口径来源：计数必须来自 SQL 聚合，
 * 不受分页截断影响，并和 `list` 共享同一套筛选条件。
 */

const OWNER = "user_summary";

let handle: DatabaseHandle;
let repo: SqliteObjectRepository;

const work = (title: string, ownerSub = OWNER): CreateObjectInput => ({
  type: "work",
  title,
  library: "external",
  ownerSub,
  category: "course",
  tags: ["教学"],
});

const asset = (title: string, ownerSub = OWNER): CreateObjectInput => ({
  type: "asset",
  title,
  library: "external",
  ownerSub,
  tags: ["教学"],
});

beforeAll(() => {
  handle = openDatabase({ file: ":memory:" });
  seedCategory(handle, "课程", "course");
  seedTag(handle, "教学");
});

afterAll(() => {
  handle.close();
});

beforeEach(() => {
  handle.sqlite.exec(`
    DELETE FROM content_refs;
    DELETE FROM sync_jobs;
    DELETE FROM library_events;
    DELETE FROM objects;
  `);
  repo = new SqliteObjectRepository(handle.db);
});

/** 3 件作品（draft / finished / published）+ 1 外库资产 + 1 内库资产，另有归档、删除、他人各一条。 */
async function seedMixed(): Promise<{
  draft: string;
  finished: string;
  published: string;
  external: string;
  internal: string;
  archived: string;
  deleted: string;
}> {
  const draft = await repo.create(work("草稿作品"));
  const finished = await repo.create(work("已完成作品"));
  const published = await repo.create(work("已发布作品"));
  await repo.changeStatus({ objectId: finished.id, to: "finished" });
  await repo.changeStatus({ objectId: published.id, to: "finished" });
  await repo.changeStatus({ objectId: published.id, to: "published" });

  const external = await repo.create(asset("外库资产"));
  const internal = await repo.create({ ...asset("内库资产"), library: "internal" });

  const archived = await repo.create(work("归档作品"));
  await repo.archive(archived.id);

  const deleted = await repo.create(asset("已删除资产"));
  await repo.softDelete(deleted.id);

  await repo.create(work("别人的作品", "user_other"));

  return {
    draft: draft.id,
    finished: finished.id,
    published: published.id,
    external: external.id,
    internal: internal.id,
    archived: archived.id,
    deleted: deleted.id,
  };
}

describe("summarize", () => {
  it("空库返回 0 与空分组", async () => {
    expect(await repo.summarize({ ownerSub: OWNER })).toEqual({ total: 0, groups: [] });
  });

  it("按 type × library × status 分组，默认排除归档与软删", async () => {
    await seedMixed();

    const summary = await repo.summarize({ ownerSub: OWNER });

    expect(summary.total).toBe(5);
    expect(summary.groups).toHaveLength(5);
    expect(summary.groups).toEqual(
      expect.arrayContaining([
        { type: "work", library: "external", status: "draft", count: 1 },
        { type: "work", library: "external", status: "finished", count: 1 },
        { type: "work", library: "external", status: "published", count: 1 },
        { type: "asset", library: "external", status: null, count: 1 },
        { type: "asset", library: "internal", status: null, count: 1 },
      ]),
    );
  });

  it("total 恒等于分组之和", async () => {
    await seedMixed();
    const summary = await repo.summarize({ ownerSub: OWNER });
    expect(summary.total).toBe(summary.groups.reduce((sum, g) => sum + g.count, 0));
  });

  it("归档只在 archivedOnly 里出现，与 list 口径一致", async () => {
    await seedMixed();

    const active = await repo.summarize({ ownerSub: OWNER });
    const archived = await repo.summarize({ ownerSub: OWNER, archivedOnly: true });
    const all = await repo.summarize({ ownerSub: OWNER, includeArchived: true });

    expect(active.total).toBe(5);
    expect(archived.total).toBe(1);
    expect(archived.groups).toEqual([
      { type: "work", library: "external", status: "draft", count: 1 },
    ]);
    expect(all.total).toBe(6);
  });

  it("软删默认不计，includeDeleted 才算进来", async () => {
    await seedMixed();

    expect((await repo.summarize({ ownerSub: OWNER })).total).toBe(5);
    expect(
      (await repo.summarize({ ownerSub: OWNER, includeDeleted: true })).total,
    ).toBe(6);
  });

  it("按 owner 隔离，别人的内容不会计入", async () => {
    await seedMixed();

    expect((await repo.summarize({ ownerSub: OWNER })).total).toBe(5);
    const other = await repo.summarize({ ownerSub: "user_other" });
    expect(other.total).toBe(1);
    expect(other.groups).toEqual([
      { type: "work", library: "external", status: "draft", count: 1 },
    ]);
  });

  it("类型 / 库别 / 阶段 / 关键字筛选与 list 同口径", async () => {
    await seedMixed();

    expect((await repo.summarize({ ownerSub: OWNER, type: "work" })).total).toBe(3);
    expect((await repo.summarize({ ownerSub: OWNER, type: "asset" })).total).toBe(2);
    expect((await repo.summarize({ ownerSub: OWNER, library: "internal" })).total).toBe(1);
    expect((await repo.summarize({ ownerSub: OWNER, library: "external" })).total).toBe(4);
    expect(
      (await repo.summarize({ ownerSub: OWNER, type: "work", status: "published" })).total,
    ).toBe(1);
    expect((await repo.summarize({ ownerSub: OWNER, search: "资产" })).total).toBe(2);
    expect((await repo.summarize({ ownerSub: OWNER, search: "作品", type: "work" })).total).toBe(3);
  });

  it("新增时间窗只数窗口内的对象", async () => {
    const old = "2026-01-01T00:00:00.000Z";
    await repo.create({ ...asset("旧资产"), now: old });
    await repo.create({ ...asset("新资产"), now: "2026-11-14T00:00:00.000Z" });

    const since = "2026-11-08T00:00:00.000Z";
    const summary = await repo.summarize({ ownerSub: OWNER, createdSince: since });

    expect(summary.total).toBe(1);
    expect(summary.groups).toEqual([
      { type: "asset", library: "external", status: null, count: 1 },
    ]);
  });

  it("AI 处置状态可直接聚合（待复核口径）", async () => {
    await repo.create({ ...asset("待复核资产"), aiStatus: "needs_review" });
    await repo.create(asset("未打分资产"));

    expect((await repo.summarize({ ownerSub: OWNER, aiStatus: "needs_review" })).total).toBe(1);
  });

  it("忽略 limit / offset：分页参数不改变聚合结果", async () => {
    await seedMixed();

    const plain = await repo.summarize({ ownerSub: OWNER });
    const paged = await repo.summarize({ ownerSub: OWNER, limit: 1, offset: 5 });

    expect(paged).toEqual(plain);
  });
});
