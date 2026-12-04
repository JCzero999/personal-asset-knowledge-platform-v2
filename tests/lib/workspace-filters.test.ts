import { describe, expect, it } from "vitest";

import { withLifecycleParams } from "@/components/lifecycle";
import {
  activeFilterChips,
  buildWorkspaceHref,
  clampPage,
  hasActiveFilters,
  LIST_LIMIT,
  MAX_PAGE,
  pageCountFor,
  parseWorkspaceFilters,
  toListObjectsQuery,
  type WorkspaceFilters,
} from "@/lib/workspace-filters";

const filters: WorkspaceFilters = {
  q: "",
  type: null,
  library: null,
  status: null,
  tag: null,
  category: null,
  added: null,
  sort: "updated",
  archived: "active",
  view: "galaxy",
  page: 1,
};

describe("parseWorkspaceFilters", () => {
  it("空参数得到默认视图", () => {
    const parsed = parseWorkspaceFilters({});
    expect(parsed).toEqual(filters);
    expect(hasActiveFilters(parsed)).toBe(false);
  });

  it("解析全部合法参数并去掉关键字首尾空格", () => {
    const parsed = parseWorkspaceFilters({
      q: "  设计  ",
      type: "work",
      library: "external",
      status: "published",
      sort: "title",
      archived: "only",
    });

    expect(parsed).toEqual({
      q: "设计",
      type: "work",
      library: "external",
      status: "published",
      tag: null,
      category: null,
      added: null,
      sort: "title",
      archived: "only",
      view: "galaxy",
      page: 1,
    });
    expect(hasActiveFilters(parsed)).toBe(true);
  });

  it("只有 view=list 是显式的，其余都落到星系视图", () => {
    expect(parseWorkspaceFilters({}).view).toBe("galaxy");
    expect(parseWorkspaceFilters({ view: "list" }).view).toBe("list");
    expect(parseWorkspaceFilters({ view: "video" }).view).toBe("galaxy");
  });

  it("非法值退回默认而不是抛错", () => {
    const parsed = parseWorkspaceFilters({
      type: "video",
      library: "cloud",
      status: "pending",
      sort: "size",
      archived: "yes",
    });

    expect(parsed).toEqual(filters);
  });

  it("类型为资产时丢弃状态，避免必然为空的组合", () => {
    const parsed = parseWorkspaceFilters({ type: "asset", status: "finished" });
    expect(parsed.type).toBe("asset");
    expect(parsed.status).toBeNull();
  });

  it("类型为全部或作品时保留状态", () => {
    expect(parseWorkspaceFilters({ status: "draft" }).status).toBe("draft");
    expect(parseWorkspaceFilters({ type: "work", status: "draft" }).status).toBe("draft");
  });

  it("标签参数去空格，空值视为未筛选", () => {
    expect(parseWorkspaceFilters({ tag: "  工具类 " }).tag).toBe("工具类");
    expect(parseWorkspaceFilters({ tag: "   " }).tag).toBeNull();
    expect(hasActiveFilters(parseWorkspaceFilters({ tag: "工具类" }))).toBe(true);
  });

  it("新增时间窗只接受 1d / 7d / 30d，其余退回不限", () => {
    expect(parseWorkspaceFilters({ added: "7d" }).added).toBe("7d");
    expect(parseWorkspaceFilters({ added: "30d" }).added).toBe("30d");
    expect(parseWorkspaceFilters({ added: "90d" }).added).toBeNull();
    expect(parseWorkspaceFilters({ added: "week" }).added).toBeNull();
    expect(parseWorkspaceFilters({}).added).toBeNull();
    expect(hasActiveFilters(parseWorkspaceFilters({ added: "7d" }))).toBe(true);
  });

  it("分类只接受安全的 code，其余退回未筛选", () => {
    expect(parseWorkspaceFilters({ category: " design " }).category).toBe("design");
    expect(parseWorkspaceFilters({ category: "Design_2" }).category).toBe("Design_2");
    expect(parseWorkspaceFilters({ category: "设计" }).category).toBeNull();
    expect(parseWorkspaceFilters({ category: "a b" }).category).toBeNull();
    expect(parseWorkspaceFilters({ category: "a".repeat(65) }).category).toBeNull();
    expect(parseWorkspaceFilters({}).category).toBeNull();
    expect(hasActiveFilters(parseWorkspaceFilters({ category: "design" }))).toBe(true);
  });

  it("重复参数取第一个", () => {
    expect(parseWorkspaceFilters({ type: ["work", "asset"] }).type).toBe("work");
  });
});

describe("buildWorkspaceHref", () => {
  it("默认条件不写进 URL", () => {
    expect(buildWorkspaceHref(filters)).toBe("/workspace");
    expect(buildWorkspaceHref(filters, { sort: "updated", archived: "active" })).toBe(
      "/workspace",
    );
  });

  it("列表形态显式写 view=list，星系保持默认不写", () => {
    expect(buildWorkspaceHref(filters, { view: "list" })).toBe("/workspace?view=list");
    expect(buildWorkspaceHref(filters, { view: "galaxy" })).toBe("/workspace");
    expect(buildWorkspaceHref(filters, { view: "list", type: "asset" })).toBe(
      "/workspace?view=list&type=asset",
    );
  });

  it("按工具条顺序拼接非默认条件", () => {
    expect(
      buildWorkspaceHref(filters, {
        q: "笔记",
        type: "work",
        library: "internal",
        status: "draft",
        sort: "created",
        archived: "only",
      }),
    ).toBe(
      "/workspace?q=%E7%AC%94%E8%AE%B0&type=work&library=internal&status=draft&sort=created&archived=only",
    );
  });

  it("切到资产时同时清掉状态参数", () => {
    const withStatus: WorkspaceFilters = { ...filters, status: "published" };
    expect(buildWorkspaceHref(withStatus, { type: "asset" })).toBe("/workspace?type=asset");
  });

  it("标签写进 URL，清空时不留参数", () => {
    expect(buildWorkspaceHref(filters, { tag: "工具类" })).toBe(
      "/workspace?tag=%E5%B7%A5%E5%85%B7%E7%B1%BB",
    );
    expect(buildWorkspaceHref({ ...filters, tag: "工具类" }, { tag: null })).toBe("/workspace");
  });

  it("分类写进 URL，清空后不留参数，且与其它筛选并存并可往返", () => {
    expect(buildWorkspaceHref(filters, { category: "design" })).toBe("/workspace?category=design");
    expect(buildWorkspaceHref({ ...filters, category: "design" }, { category: null })).toBe(
      "/workspace",
    );
    expect(
      buildWorkspaceHref(filters, { type: "work", category: "design", library: "internal" }),
    ).toBe("/workspace?type=work&category=design&library=internal");

    const href = buildWorkspaceHref(filters, { q: "复盘", category: "design", view: "list" });
    const search = new URLSearchParams(href.split("?")[1]);
    expect(parseWorkspaceFilters(Object.fromEntries(search.entries())).category).toBe("design");
  });

  it("切换归档范围保留其它筛选", () => {
    const current: WorkspaceFilters = { ...filters, q: "复盘", type: "work" };
    expect(buildWorkspaceHref(current, { archived: "only" })).toBe(
      "/workspace?q=%E5%A4%8D%E7%9B%98&type=work&archived=only",
    );
  });

  it("新增时间窗写进 URL，摘掉后不留参数", () => {
    expect(buildWorkspaceHref(filters, { added: "7d" })).toBe("/workspace?added=7d");
    expect(buildWorkspaceHref({ ...filters, added: "7d" }, { added: null })).toBe("/workspace");
    expect(
      buildWorkspaceHref(filters, { added: "7d", type: "asset", library: "external" }),
    ).toBe("/workspace?type=asset&library=external&added=7d");
  });

  it("解析后再生成的地址可以往返一致", () => {
    const href = buildWorkspaceHref(filters, {
      q: "asset",
      type: "asset",
      library: "external",
      sort: "title",
    });
    const search = new URLSearchParams(href.split("?")[1]);
    expect(parseWorkspaceFilters(Object.fromEntries(search.entries()))).toEqual({
      q: "asset",
      type: "asset",
      library: "external",
      status: null,
      tag: null,
      category: null,
      added: null,
      sort: "title",
      archived: "active",
      view: "galaxy",
      page: 1,
    });
  });
});

describe("toListObjectsQuery", () => {
  it("默认只按更新时间排序并带 limit", () => {
    expect(toListObjectsQuery(filters, 100)).toEqual({ sort: "updated", limit: 100 });
  });

  it("标签沿用到仓储查询条件", () => {
    expect(toListObjectsQuery({ ...filters, tag: "工具类" }, 20)).toEqual({
      tag: "工具类",
      sort: "updated",
      limit: 20,
    });
  });

  it("分类透传到仓储查询条件", () => {
    expect(toListObjectsQuery({ ...filters, category: "design" }, 20)).toEqual({
      category: "design",
      sort: "updated",
      limit: 20,
    });
    expect(toListObjectsQuery(filters, 100)).not.toHaveProperty("category");
  });

  it("关键字映射为 search，归档视图映射为 archivedOnly", () => {
    const query = toListObjectsQuery(
      { ...filters, q: "大纲", type: "work", status: "finished", archived: "only" },
      50,
    );

    expect(query).toEqual({
      search: "大纲",
      type: "work",
      status: "finished",
      sort: "updated",
      archivedOnly: true,
      limit: 50,
    });
  });

  it("新增时间窗换算成 createdSince（按注入的 now 计算）", () => {
    const now = new Date("2026-11-14T04:00:00.000Z");
    expect(toListObjectsQuery({ ...filters, added: "7d" }, 100, now).createdSince).toBe(
      "2026-11-07T04:00:00.000Z",
    );
    expect(toListObjectsQuery({ ...filters, added: "1d" }, 100, now).createdSince).toBe(
      "2026-11-13T04:00:00.000Z",
    );
    expect(toListObjectsQuery({ ...filters, added: "30d" }, 100, now).createdSince).toBe(
      "2026-10-15T04:00:00.000Z",
    );
    expect(toListObjectsQuery(filters, 100, now)).not.toHaveProperty("createdSince");
  });
});

describe("activeFilterChips", () => {
  it("按工具条顺序给出中文条件（分类取词表展示名）", () => {
    expect(
      activeFilterChips(
        {
          q: "设计",
          type: "work",
          category: "design",
          library: "external",
          status: "published",
          tag: "工具类",
          added: "7d",
          sort: "title",
          archived: "only",
          view: "list",
          page: 1,
        },
        new Map([["design", "设计方法"]]),
      ),
    ).toEqual([
      { key: "q", label: "关键字「设计」" },
      { key: "type", label: "作品" },
      { key: "category", label: "分类「设计方法」" },
      { key: "library", label: "外库" },
      { key: "status", label: "已发布" },
      { key: "tag", label: "标签「工具类」" },
      { key: "added", label: "近 7 天" },
      { key: "archived", label: "已归档" },
      { key: "sort", label: "按标题排序" },
    ]);
  });

  it("词表里没有该分类时退回 code", () => {
    expect(activeFilterChips({ ...filters, category: "legacy-code" })).toEqual([
      { key: "category", label: "分类「legacy-code」" },
    ]);
  });

  it("默认视图没有条件", () => {
    expect(activeFilterChips(filters)).toEqual([]);
  });
});

describe("page（真分页）", () => {
  it("缺省第 1 页，合法页码原样解析", () => {
    expect(parseWorkspaceFilters({}).page).toBe(1);
    expect(parseWorkspaceFilters({ page: "3" }).page).toBe(3);
    expect(parseWorkspaceFilters({ page: " 12 " }).page).toBe(12);
  });

  it("非法页码退回第 1 页，超上限夹到 MAX_PAGE", () => {
    for (const raw of ["", "0", "-2", "2.5", "abc", "1e400"]) {
      expect(parseWorkspaceFilters({ page: raw }).page).toBe(1);
    }
    expect(parseWorkspaceFilters({ page: String(MAX_PAGE + 5) }).page).toBe(MAX_PAGE);
  });

  it("页码不算筛选条件：不触发「已筛选」与清空", () => {
    expect(hasActiveFilters(parseWorkspaceFilters({ page: "4" }))).toBe(false);
  });

  it("第 1 页不写进 URL，其余页写入", () => {
    expect(buildWorkspaceHref(filters, { page: 1 })).toBe("/workspace");
    expect(buildWorkspaceHref({ ...filters, view: "list" }, { page: 3 })).toBe(
      "/workspace?view=list&page=3",
    );
  });

  it("换筛选回到第 1 页，只翻页时保留全部条件", () => {
    const current: WorkspaceFilters = {
      ...filters,
      view: "list",
      q: "笔记",
      tag: "工具类",
      page: 3,
    };

    expect(buildWorkspaceHref(current, { page: 2 })).toBe(
      "/workspace?view=list&q=%E7%AC%94%E8%AE%B0&tag=%E5%B7%A5%E5%85%B7%E7%B1%BB&page=2",
    );
    expect(buildWorkspaceHref(current, { type: "work" })).toBe(
      "/workspace?view=list&q=%E7%AC%94%E8%AE%B0&type=work&tag=%E5%B7%A5%E5%85%B7%E7%B1%BB",
    );
    // 不带 patch（「返回列表」）沿用当前页。
    expect(buildWorkspaceHref(current)).toContain("page=3");
  });

  it("同一份条件在页码间往返后，筛选与页码都还在", () => {
    const current: WorkspaceFilters = { ...filters, view: "list", q: "asset", sort: "title", page: 2 };
    const href = buildWorkspaceHref(current, { page: 5 });
    const parsed = parseWorkspaceFilters(
      Object.fromEntries(new URLSearchParams(href.split("?")[1]).entries()),
    );

    expect(parsed).toMatchObject({ q: "asset", sort: "title", page: 5, view: "list" });
  });

  it("pageCountFor：空库也算 1 页，整除不多出空页", () => {
    expect(pageCountFor(0)).toBe(1);
    expect(pageCountFor(1)).toBe(1);
    expect(pageCountFor(LIST_LIMIT)).toBe(1);
    expect(pageCountFor(LIST_LIMIT + 1)).toBe(2);
    expect(pageCountFor(LIST_LIMIT * 3)).toBe(3);
    expect(pageCountFor(50, 20)).toBe(3);
  });

  it("clampPage：首页、末页不足一页、越界夹到最后一页", () => {
    expect(clampPage(1, 250)).toBe(1);
    expect(clampPage(2, 250)).toBe(2);
    expect(clampPage(3, 250)).toBe(3);
    expect(clampPage(9, 250)).toBe(3);
    expect(clampPage(4, 50)).toBe(1);
    expect(clampPage(7, 0)).toBe(1);
    expect(clampPage(0, 250)).toBe(1);
  });

  it("第 2 页的 offset 按每页条数换算，第 1 页不带 offset", () => {
    expect(toListObjectsQuery(filters, LIST_LIMIT)).not.toHaveProperty("offset");
    expect(toListObjectsQuery({ ...filters, page: 2 }, LIST_LIMIT)).toMatchObject({
      limit: LIST_LIMIT,
      offset: LIST_LIMIT,
    });
    expect(toListObjectsQuery({ ...filters, page: 4, q: "复盘" }, 20)).toMatchObject({
      search: "复盘",
      limit: 20,
      offset: 60,
    });
  });
});

describe("翻页链接（含生命周期条件）", () => {
  it("翻页保留 q / tag / sort / view 与 aiStatus / valueLevel", () => {
    const current: WorkspaceFilters = {
      ...filters,
      view: "list",
      q: "复盘",
      tag: "工具类",
      sort: "title",
      page: 2,
    };
    const href = withLifecycleParams(buildWorkspaceHref(current, { page: 3 }), {
      aiStatus: "needs_review",
      valueLevel: null,
    });

    expect(Object.fromEntries(new URLSearchParams(href.split("?")[1]))).toMatchObject({
      view: "list",
      q: "复盘",
      tag: "工具类",
      sort: "title",
      page: "3",
      aiStatus: "needs_review",
    });
  });
});
