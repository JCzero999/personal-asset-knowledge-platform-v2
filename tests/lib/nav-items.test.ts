import { describe, expect, it } from "vitest";

import { NAV_ITEMS, homeNavItemsFor, navItemsFor } from "@/lib/nav-items";

describe("navItemsFor", () => {
  it("普通账号只看到三项，管理员项被过滤", () => {
    const items = navItemsFor(false);
    expect(items.map((item) => item.key)).toEqual(["workspace", "search", "graph"]);
    expect(items.some((item) => item.key === "admin")).toBe(false);
    expect(items.some((item) => item.key === "operations")).toBe(false);
  });

  it("管理员多出「系统」与最后一个「运营」，其余顺序不变", () => {
    const items = navItemsFor(true);
    expect(items.map((item) => item.key)).toEqual([
      "workspace",
      "search",
      "graph",
      "admin",
      "operations",
    ]);
    expect(items).toHaveLength(NAV_ITEMS.length);
  });

  it("导航项是同一个只读源，抽屉与图标栏不会各写一份", () => {
    expect(navItemsFor(true)[0]).toBe(NAV_ITEMS[0]);
    expect(navItemsFor(true)[0].href).toBe("/workspace");
    expect(navItemsFor(true).at(-1)?.href).toBe("/admin/demand-topics");
  });

  it("运营入口保留唯一文案、图标键与落点", () => {
    const operations = NAV_ITEMS.find((item) => item.key === "operations");
    expect(operations).toMatchObject({
      label: "运营",
      icon: "operations",
      href: "/admin/demand-topics",
      adminOnly: true,
    });
  });

  it("第一列不放账号（用户 / 角色）入口，仍从系统页进入", () => {
    const hrefs = NAV_ITEMS.map((item) => item.href);
    expect(hrefs).not.toContain("/admin/users");
    expect(hrefs).not.toContain("/admin/roles");
  });
});

describe("homeNavItemsFor", () => {
  it("首页管理员仍是四项，不出现「运营」", () => {
    expect(homeNavItemsFor(true).map((item) => item.key)).toEqual([
      "workspace",
      "search",
      "graph",
      "admin",
    ]);
    expect(homeNavItemsFor(false).map((item) => item.key)).toEqual([
      "workspace",
      "search",
      "graph",
    ]);
  });
});
