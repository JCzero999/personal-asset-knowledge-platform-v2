import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deliveryOverview } from "../../src/modules/delivery";
import {
  addOperatingCost,
  deleteOperatingCost,
  listOperatingCosts,
} from "../../src/modules/delivery/logic/cost-service";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-1",
  userId: "u1",
  permissions: ["settings:write", "system:read"],
};

const now = new Date(2026, 11, 6, 10, 0, 0);

describe("经营开支与总览", () => {
  let handle: DatabaseHandle;

  beforeAll(() => {
    handle = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    handle.close();
  });

  it("记一笔、列出来、再删掉", () => {
    const created = addOperatingCost(
      handle.db,
      actor,
      { category: "ai", label: "DeepSeek 用量", amountFen: 4 },
      now,
    );
    expect(created.spentAt).toBe("2026-12-06");

    const listed = listOperatingCosts(handle.db, actor.sub);
    expect(listed.map((item) => item.id)).toContain(created.id);

    deleteOperatingCost(handle.db, actor, created.id, now);
    expect(listOperatingCosts(handle.db, actor.sub)).toHaveLength(0);
  });

  it("删别人的记录当作不存在", () => {
    const created = addOperatingCost(
      handle.db,
      actor,
      { category: "tool", label: "订阅", amountFen: 100 },
      now,
    );
    expect(() =>
      deleteOperatingCost(handle.db, { ...actor, sub: "someone-else" }, created.id, now),
    ).toThrow();
    deleteOperatingCost(handle.db, actor, created.id, now);
    expect(listOperatingCosts(handle.db, actor.sub)).toHaveLength(0);
  });

  it("总览把本月开支算成负净额，没成交时不瞎给单数", () => {
    addOperatingCost(
      handle.db,
      actor,
      { category: "ai", label: "模型调用", amountFen: 300 },
      now,
    );
    const overview = deliveryOverview(handle.db, actor.sub, now);
    expect(overview.analysis.costFen).toBe(300);
    expect(overview.analysis.revenueFen).toBe(0);
    expect(overview.analysis.netFen).toBe(-300);
    expect(overview.analysis.ordersToBreakeven).toBeNull();
    expect(overview.activeCount).toBeGreaterThanOrEqual(1);
    expect(overview.channels.some((item) => item.id === "xianyu")).toBe(true);
  });
});
