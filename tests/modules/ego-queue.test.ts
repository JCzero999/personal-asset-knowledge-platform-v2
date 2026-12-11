import { describe, expect, it } from "vitest";

import {
  createEgoQueue,
  EgoQueueTimeoutError,
  type EgoQueueStartInfo,
  type EgoQueueWaitInfo,
} from "../../src/modules/media/logic/ego-queue";

/**
 * ego 单写队列（ADR-131）。
 *
 * 2026-12-11 实测登录态检测与发布会因为两个 ego 进程并发操作同一浏览器而
 * 互相打断。这里只测队列本身：一次一个、按到达顺序、排队超时不运行、超时后
 * 不堵住后面的任务。
 */

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("ego 单写队列", () => {
  it("同一时刻只运行一个任务，并按到达顺序执行", async () => {
    const queue = createEgoQueue({ timeoutMs: 5_000 });
    const events: string[] = [];
    let running = 0;
    let maxRunning = 0;

    const task = (name: string, ms: number) => async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      events.push(`${name}:start`);
      await sleep(ms);
      events.push(`${name}:end`);
      running -= 1;
      return name;
    };

    const results = await Promise.all([
      queue.run("A", task("A", 30)),
      queue.run("B", task("B", 5)),
      queue.run("C", task("C", 5)),
    ]);

    expect(results).toEqual(["A", "B", "C"]);
    expect(maxRunning).toBe(1);
    expect(events).toEqual([
      "A:start",
      "A:end",
      "B:start",
      "B:end",
      "C:start",
      "C:end",
    ]);
    expect(queue.snapshot()).toMatchObject({ running: 0, waiting: 0 });
  });

  it("排队时回调前面任务数与等待时长，不排队时不打日志", async () => {
    const waits: EgoQueueWaitInfo[] = [];
    const starts: EgoQueueStartInfo[] = [];
    const queue = createEgoQueue({
      timeoutMs: 5_000,
      onWait: (info) => waits.push(info),
      onStart: (info) => starts.push(info),
    });

    const gate = deferred();
    const first = queue.run("login-status", async () => {
      await gate.promise;
      return "first";
    });
    const second = queue.run("publish", async () => "second");

    await sleep(10);
    gate.resolve();
    await expect(first).resolves.toBe("first");
    await expect(second).resolves.toBe("second");

    expect(waits).toEqual([{ label: "publish", ahead: 1 }]);
    expect(starts).toHaveLength(2);
    expect(starts[0]).toMatchObject({ label: "login-status", ahead: 0 });
    expect(starts[1].label).toBe("publish");
    expect(starts[1].ahead).toBe(1);
    expect(starts[1].waitedMs).toBeGreaterThanOrEqual(0);
  });

  it("排队超过上限时拒绝且不运行，前面的任务结束后新任务仍可执行", async () => {
    const queue = createEgoQueue({
      timeoutMs: 40,
      onWait: () => {},
      onStart: () => {},
    });
    const gate = deferred();
    const slow = queue.run("slow", async () => {
      await gate.promise;
      return "slow";
    });
    const abandoned = queue.run("abandoned", async () => "should-not-run");

    await expect(abandoned).rejects.toBeInstanceOf(EgoQueueTimeoutError);
    gate.resolve();
    await expect(slow).resolves.toBe("slow");

    // 超时的任务已经让出位置；队列没有被堵死。
    await expect(queue.run("after", async () => "after")).resolves.toBe("after");
    expect(queue.snapshot()).toMatchObject({ running: 0, waiting: 0 });
  });
});
