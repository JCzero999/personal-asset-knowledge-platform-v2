import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  applyCheckResults,
  createOpsNotifiersFromEnv,
  emptyAlertState,
  evaluateHeartbeat,
  evaluateLogin,
  FileOpsNotifier,
  parseAlertHistory,
  parseOpsStatus,
  runHeartbeatWatchdog,
  runOpsHealthCheck,
  safeRunHeartbeatWatchdog,
  WebhookOpsNotifier,
  webhookUrlFromEnv,
  type OpsAlertEvent,
  type OpsCheckId,
  type OpsCheckResult,
  type OpsNotifier,
} from "../../src/modules/media";

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pakp-ops-health-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function check(
  id: OpsCheckResult["id"],
  state: OpsCheckResult["state"],
  detail = "测试",
  nextStep: string | null = null,
  now = new Date("2026-12-07T10:00:00Z"),
): OpsCheckResult {
  return {
    id,
    label: id,
    state,
    detail,
    nextStep,
    checkedAt: now.toISOString(),
  };
}

function event(): OpsAlertEvent {
  return {
    id: "bridge:down:2026-12-07T10:00:00.000Z",
    at: "2026-12-07T10:00:00.000Z",
    kind: "down",
    check: "bridge",
    title: "本机发布桥接异常",
    message: "连不上桥接",
    nextStep: "启动桥接",
  };
}

class CollectingNotifier implements OpsNotifier {
  name = "fake";
  events: OpsAlertEvent[] = [];

  send(next: OpsAlertEvent): void {
    this.events.push(next);
  }
}

describe("保活检查与告警状态机", () => {
  it("第 1 次失败不告警，第 2 次告警一次，第 3 次不重复；恢复后发一次并清零", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    const failure = check("bridge", "fail", "连不上 127.0.0.1:9400", "启动桥接", now);

    let applied = applyCheckResults(emptyAlertState(now), [failure], now);
    expect(applied.events).toHaveLength(0);
    expect(applied.state.checks.bridge?.consecutive).toBe(1);

    applied = applyCheckResults(
      applied.state,
      [failure],
      new Date("2026-12-07T10:10:00Z"),
    );
    expect(applied.events).toHaveLength(1);
    expect(applied.events[0].kind).toBe("down");
    expect(applied.events[0].message).toContain("连续 2 次");
    expect(applied.state.checks.bridge?.alertedAt).not.toBeNull();

    applied = applyCheckResults(
      applied.state,
      [failure],
      new Date("2026-12-07T10:20:00Z"),
    );
    expect(applied.events).toHaveLength(0);
    expect(applied.state.checks.bridge?.consecutive).toBe(3);

    const recovered = check("bridge", "ok", "桥接在线", null, new Date());
    applied = applyCheckResults(
      applied.state,
      [recovered],
      new Date("2026-12-07T10:30:00Z"),
    );
    expect(applied.events).toHaveLength(1);
    expect(applied.events[0].kind).toBe("recovered");
    expect(applied.events[0].message).toContain("已恢复正常");
    expect(applied.state.checks.bridge).toBeUndefined();

    applied = applyCheckResults(
      applied.state,
      [recovered],
      new Date("2026-12-07T10:40:00Z"),
    );
    expect(applied.events).toHaveLength(0);
  });

  it("unknown 不累计失败，也不误发恢复", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    const applied = applyCheckResults(
      emptyAlertState(now),
      [check("login", "unknown", "桥接不可用")],
      now,
    );
    expect(applied.events).toHaveLength(0);
    expect(applied.state.checks.login).toBeUndefined();
  });

  it("心跳超过 25 分钟算不新鲜；缺文件、坏 JSON 都算失败", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    const fresh = evaluateHeartbeat(
      JSON.stringify({ lastTickAt: "2026-12-07T09:50:00Z" }),
      now,
    );
    expect(fresh.state).toBe("ok");

    const stale = evaluateHeartbeat(
      JSON.stringify({ lastTickAt: "2026-12-07T09:30:00Z" }),
      now,
    );
    expect(stale.state).toBe("fail");
    expect(stale.detail).toContain("30 分钟");

    expect(evaluateHeartbeat(null, now).state).toBe("fail");
    expect(evaluateHeartbeat("{oops", now).state).toBe("fail");
    expect(evaluateHeartbeat(JSON.stringify({}), now).state).toBe("fail");
  });

  it("历史 updated_at 没有 Z 时按 UTC 解析，避免本地时间错位", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    const result = evaluateHeartbeat(
      JSON.stringify({ updated_at: "2026-12-07 09:50:00" }),
      now,
    );
    expect(result.state).toBe("ok");
  });

  it("登录态：桥接不可用是 unknown，显式 false 才算没登录", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    const bridgeDown = check("bridge", "fail", "连不上", null, now);
    const unknown = evaluateLogin(null, bridgeDown, now);
    expect(unknown.state).toBe("unknown");
    expect(unknown.detail).toContain("不等于没登录");

    const noFlags = evaluateLogin(
      { ok: true, wechatApi: false },
      check("bridge", "ok"),
      now,
    );
    expect(noFlags.state).toBe("unknown");
    expect(noFlags.detail).toContain("页面模式");

    const notLoggedIn = evaluateLogin(
      { ok: true, wechatApi: false, xiaohongshuLoggedIn: false },
      check("bridge", "ok"),
      now,
    );
    expect(notLoggedIn.state).toBe("fail");
    expect(notLoggedIn.detail).toContain("小红书");
    expect(notLoggedIn.nextStep).toContain("media:login");

    const loggedIn = evaluateLogin(
      { ok: true, loggedIn: true },
      check("bridge", "ok"),
      now,
    );
    expect(loggedIn.state).toBe("ok");
  });

  it("连续两轮真实运行才落一次告警，恢复后落一次恢复", async () => {
    const dir = tempDir();
    const now = new Date("2026-12-07T10:00:00Z");
    const statusFile = join(dir, "status.json");
    const alertsFile = join(dir, "alerts.json");
    const historyFile = join(dir, "alerts.jsonl");
    const notifier = new CollectingNotifier();
    writeFileSync(statusFile, JSON.stringify({ lastTickAt: now.toISOString() }));

    const bridgeDown: FetchLike = async (input) => {
      if (String(input).includes(":9400")) throw new Error("ECONNREFUSED");
      return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    };
    const bridgeUp: FetchLike = async (input) => {
      if (String(input).includes(":9400")) {
        return new Response(JSON.stringify({ ok: true, wechatApi: false }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    };

    const base = {
      now,
      statusFile,
      alertsFile,
      historyFile,
      bridgeBase: "http://127.0.0.1:9400",
      bridgeToken: "test-token",
      appUrl: "http://127.0.0.1:3000/api/health",
      notifiers: [new FileOpsNotifier(historyFile), notifier],
      alertChecks: ["bridge", "login", "app"] as OpsCheckId[],
    };

    const first = await runOpsHealthCheck({ ...base, fetchImpl: bridgeDown });
    expect(first.newAlerts).toHaveLength(0);
    expect(first.activeFaults.find((fault) => fault.check === "bridge")?.consecutive).toBe(1);
    expect(first.checks.find((item) => item.id === "login")?.state).toBe("unknown");

    const second = await runOpsHealthCheck({ ...base, fetchImpl: bridgeDown });
    expect(second.newAlerts).toHaveLength(1);
    expect(notifier.events).toHaveLength(1);
    expect(notifier.events[0].kind).toBe("down");
    expect(readFileSync(historyFile, "utf8").trim().split("\n")).toHaveLength(1);

    const third = await runOpsHealthCheck({ ...base, fetchImpl: bridgeDown });
    expect(third.newAlerts).toHaveLength(0);
    expect(notifier.events).toHaveLength(1);

    const recovered = await runOpsHealthCheck({ ...base, fetchImpl: bridgeUp });
    expect(recovered.recovered).toHaveLength(1);
    expect(recovered.activeFaults).toHaveLength(0);
    expect(notifier.events).toHaveLength(2);
    expect(parseAlertHistory(readFileSync(historyFile, "utf8"))).toHaveLength(2);
  });

  it("桥接 401 与应用不可达分别判定，保活异常不向外抛", async () => {
    const dir = tempDir();
    const now = new Date("2026-12-07T10:00:00Z");
    const statusFile = join(dir, "status.json");
    writeFileSync(statusFile, JSON.stringify({ lastTickAt: now.toISOString() }));

    const fetchImpl: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes(":9400")) return new Response("{}", { status: 401 });
      throw new Error("connect ECONNREFUSED 127.0.0.1:3000");
    };

    const result = await runOpsHealthCheck({
      now,
      statusFile,
      alertsFile: join(dir, "alerts.json"),
      historyFile: join(dir, "alerts.jsonl"),
      bridgeBase: "http://127.0.0.1:9400",
      bridgeToken: "test-token",
      appUrl: "http://127.0.0.1:3000/api/health",
      fetchImpl,
      threshold: 1,
      alertChecks: ["bridge", "login", "app"] as OpsCheckId[],
      notifiers: [
        {
          name: "broken",
          send() {
            throw new Error("通知渠道坏了");
          },
        },
      ],
    });

    expect(result.checks.find((item) => item.id === "bridge")?.detail).toContain("鉴权失败");
    expect(result.checks.find((item) => item.id === "app")?.state).toBe("fail");
    expect(result.notifierErrors).toHaveLength(2);
    expect(result.notifierErrors.every((item) => item.includes("broken"))).toBe(true);
  });

  it("看门狗只查心跳；loop.pid 不存在时写进原因，安全包装不抛错", async () => {
    const dir = tempDir();
    const now = new Date("2026-12-07T10:00:00Z");
    const statusFile = join(dir, "status.json");
    const alertsFile = join(dir, "watchdog-alerts.json");
    const historyFile = join(dir, "alerts.jsonl");
    const notifier = new CollectingNotifier();
    writeFileSync(
      statusFile,
      JSON.stringify({ lastTickAt: new Date(now.getTime() - 30 * 60_000).toISOString() }),
    );

    const options = {
      now,
      statusFile,
      alertsFile,
      historyFile,
      pidFile: join(dir, "loop.pid"),
      notifiers: [notifier],
    };

    const first = await runHeartbeatWatchdog(options);
    expect(first.newAlerts).toHaveLength(0);
    expect(first.checks[0].detail).toContain("loop.pid 缺失");

    const second = await runHeartbeatWatchdog(options);
    expect(second.newAlerts).toHaveLength(1);
    expect(second.newAlerts[0].check).toBe("heartbeat");
    expect(notifier.events).toHaveLength(1);

    const broken = await safeRunHeartbeatWatchdog({
      ...options,
      alertsFile: dir,
    });
    expect(broken.ok).toBe(false);
  });

  it("通知器从环境变量装配：没有 URL 只有文件；非法 URL 不启用 webhook", () => {
    const historyFile = join(tempDir(), "alerts.jsonl");
    expect(
      createOpsNotifiersFromEnv({ historyFile, env: {}, platform: "linux" }).map(
        (item) => item.name,
      ),
    ).toEqual(["file"]);
    expect(webhookUrlFromEnv({ OPS_ALERT_WEBHOOK_URL: "not-a-url" })).toBeNull();
    expect(
      webhookUrlFromEnv({ OPS_ALERT_WEBHOOK_URL: "https://webhook.invalid/hook" }),
    ).toBe("https://webhook.invalid/hook");
  });

  it("webhook 使用注入的 fetch，失败只抛普通错误", async () => {
    const calls: string[] = [];
    const notifier = new WebhookOpsNotifier(
      "https://webhook.invalid/hook",
      async (input) => {
        calls.push(String(input));
        return new Response(null, { status: 204 });
      },
    );
    await notifier.send(event());
    expect(calls).toEqual(["https://webhook.invalid/hook"]);

    const failing = new WebhookOpsNotifier(
      "https://webhook.invalid/hook",
      async () => new Response("", { status: 500 }),
    );
    await expect(failing.send(event())).rejects.toThrow(/HTTP 500/);
  });

  it("页面数据来源：status 的 checks / activeFaults 与 alerts.jsonl 都能解析", () => {
    const now = new Date("2026-12-07T10:00:00Z");
    const status = parseOpsStatus(
      JSON.stringify({
        updated_at: "2026-12-07 09:50:00",
        lastTickAt: "2026-12-07T09:50:00Z",
        tick_count: 3,
        checks: [
          {
            id: "bridge",
            label: "本机发布桥接",
            state: "fail",
            detail: "连不上",
            nextStep: "启动桥接",
            checkedAt: "2026-12-07T09:50:00Z",
          },
        ],
        health: {
          activeFaults: [
            {
              check: "bridge",
              label: "本机发布桥接",
              consecutive: 2,
              firstFailureAt: "2026-12-07T09:30:00Z",
              lastFailureAt: "2026-12-07T09:50:00Z",
              alertedAt: "2026-12-07T09:50:00Z",
              detail: "连不上",
              nextStep: "启动桥接",
            },
          ],
        },
        bridge: { up: false, wechatApi: false, checked_at: "2026-12-07 09:50:00" },
      }),
      now,
    );

    expect(status?.checks[0]).toMatchObject({
      id: "bridge",
      state: "fail",
      nextStep: "启动桥接",
    });
    expect(status?.activeFaults[0]).toMatchObject({
      check: "bridge",
      consecutive: 2,
    });
    expect(status?.heartbeatStale).toBe(false);
    expect(status?.updatedAtLocal).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const stale = parseOpsStatus(
      JSON.stringify({ lastTickAt: "2026-12-07T09:00:00Z" }),
      now,
    );
    expect(stale?.heartbeatStale).toBe(true);

    const rawHistory = [
      JSON.stringify(event()),
      "not json",
      JSON.stringify({ ...event(), kind: "recovered", title: "已恢复" }),
    ].join("\n");
    const history = parseAlertHistory(rawHistory, 10);
    expect(history).toHaveLength(2);
    expect(history[1].kind).toBe("recovered");
    const lastOnly = parseAlertHistory(rawHistory, 1);
    expect(lastOnly).toHaveLength(1);
    expect(lastOnly[0].kind).toBe("recovered");
  });
});
