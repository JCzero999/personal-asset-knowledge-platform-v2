import { describe, expect, it } from "vitest";

import { parseOpsStatus } from "../../src/modules/media";

describe("本机循环心跳", () => {
  it("解析桥接状态和上一轮时间", () => {
    const view = parseOpsStatus(
      JSON.stringify({
        updated_at: "2026-12-06 15:10:00",
        tick_count: 3,
        loop_started_at: "2026-12-06 14:40:00",
        bridge: { up: true, wechatApi: false, checked_at: "2026-12-06 15:10:00" },
        media: { approved: 0, dispatched: 1, errors: [] },
      }),
    );

    expect(view).not.toBeNull();
    expect(view?.bridge.up).toBe(true);
    expect(view?.bridge.wechatApi).toBe(false);
    expect(view?.tickCount).toBe(3);
    expect(view?.updatedAt).toBe("2026-12-06 15:10:00");
    expect(view?.loopStartedAt).toBe("2026-12-06 14:40:00");
    expect(view?.lastErrorCount).toBe(0);
  });

  it("坏数据当作没有心跳，不抛错", () => {
    expect(parseOpsStatus("{oops")).toBeNull();
    expect(parseOpsStatus("null")).toBeNull();
    expect(parseOpsStatus("[]")).toBeNull();
  });

  it("缺桥接字段时按离线处理，错误只数本轮", () => {
    const view = parseOpsStatus(
      JSON.stringify({ updated_at: "2026-12-06 15:10:00", media: { errors: ["a", "b"] } }),
    );

    expect(view?.bridge.up).toBe(false);
    expect(view?.updatedAt).toBe("2026-12-06 15:10:00");
    expect(view?.lastErrorCount).toBe(2);
  });
});
