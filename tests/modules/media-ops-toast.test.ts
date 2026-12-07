import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  createOpsNotifiersFromEnv,
  LocalToastNotifier,
  runOpsHealthCheck,
  toastEnabledFromEnv,
  type OpsAlertEvent,
  type OpsCheckId,
} from "../../src/modules/media";

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

type SpawnCall = {
  command: string;
  args: readonly string[];
  options: {
    detached: boolean;
    stdio: "ignore";
    windowsHide: boolean;
    env: NodeJS.ProcessEnv;
  };
};

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pakp-ops-toast-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function fakeSpawn(calls: SpawnCall[]) {
  return (
    command: string,
    args: readonly string[],
    options: SpawnCall["options"],
  ) => {
    calls.push({ command, args, options });
    return {
      on() {
        return undefined;
      },
      unref() {
        return undefined;
      },
    };
  };
}

function downEvent(): OpsAlertEvent {
  return {
    id: "bridge:down:2026-12-07T10:00:00.000Z",
    at: "2026-12-07T10:00:00.000Z",
    kind: "down",
    check: "bridge",
    title: "本机发布桥接异常",
    message: "「本机发布桥接」连续 2 次检查失败：连不上 9400",
    nextStep: "启动桥接",
  };
}

describe("本机弹窗通知器", () => {
  it("故障迁移时弹一次，重复失败不再弹；恢复时再弹一次", async () => {
    const dir = tempDir();
    const statusFile = join(dir, "status.json");
    const now = new Date("2026-12-07T10:00:00Z");
    writeFileSync(statusFile, JSON.stringify({ lastTickAt: now.toISOString() }));

    const calls: SpawnCall[] = [];
    const toast = new LocalToastNotifier({
      platform: "win32",
      env: {},
      spawnImpl: fakeSpawn(calls),
    });

    const bridgeDown: FetchLike = async (input) => {
      if (String(input).includes(":9400")) throw new Error("ECONNREFUSED");
      return new Response("{}", { status: 200 });
    };
    const bridgeUp: FetchLike = async (input) => {
      if (String(input).includes(":9400")) {
        return new Response(JSON.stringify({ ok: true, wechatApi: false }), {
          status: 200,
        });
      }
      return new Response("{}", { status: 200 });
    };

    const base = {
      now,
      statusFile,
      alertsFile: join(dir, "alerts.json"),
      historyFile: join(dir, "alerts.jsonl"),
      bridgeBase: "http://127.0.0.1:9400",
      bridgeToken: "test-token",
      appUrl: "http://127.0.0.1:3000/api/health",
      notifiers: [toast],
      alertChecks: ["bridge"] as OpsCheckId[],
    };

    await runOpsHealthCheck({ ...base, fetchImpl: bridgeDown });
    expect(calls).toHaveLength(0);

    await runOpsHealthCheck({ ...base, fetchImpl: bridgeDown });
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe("powershell.exe");
    expect(calls[0].args).toContain("-EncodedCommand");
    expect(calls[0].options.detached).toBe(true);
    expect(calls[0].options.stdio).toBe("ignore");
    expect(calls[0].options.env.PAKP_TOAST_TITLE).toBe("本机发布桥接异常");
    expect(calls[0].options.env.PAKP_TOAST_BODY).toContain("连续 2 次");

    await runOpsHealthCheck({ ...base, fetchImpl: bridgeDown });
    expect(calls).toHaveLength(1);

    await runOpsHealthCheck({ ...base, fetchImpl: bridgeUp });
    expect(calls).toHaveLength(2);
    expect(calls[1].options.env.PAKP_TOAST_TITLE).toBe("本机发布桥接已恢复");
  });

  it("OPS_TOAST_DISABLED=1 时不再装配、也不再 spawn", async () => {
    expect(toastEnabledFromEnv({}, "win32")).toBe(true);
    expect(toastEnabledFromEnv({ OPS_TOAST_DISABLED: "1" }, "win32")).toBe(false);
    expect(toastEnabledFromEnv({ OPS_TOAST_DISABLED: "true" }, "win32")).toBe(false);
    expect(toastEnabledFromEnv({}, "linux")).toBe(false);

    const historyFile = join(tempDir(), "alerts.jsonl");
    expect(
      createOpsNotifiersFromEnv({
        historyFile,
        env: { OPS_TOAST_DISABLED: "1" },
        platform: "win32",
      }).map((item) => item.name),
    ).toEqual(["file"]);
    expect(
      createOpsNotifiersFromEnv({
        historyFile,
        env: {},
        platform: "win32",
      }).map((item) => item.name),
    ).toEqual(["file", "toast"]);

    const calls: SpawnCall[] = [];
    const disabled = new LocalToastNotifier({
      platform: "win32",
      env: { OPS_TOAST_DISABLED: "1" },
      spawnImpl: fakeSpawn(calls),
    });
    disabled.send(downEvent());
    expect(disabled.enabled).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("spawn 同步抛错或子进程 error 都不向外抛，也不写日志内容", () => {
    const throwing = new LocalToastNotifier({
      platform: "win32",
      env: {},
      spawnImpl: () => {
        throw new Error("spawn powershell.exe ENOENT");
      },
    });
    expect(() => throwing.send(downEvent())).not.toThrow();

    const asyncError = new LocalToastNotifier({
      platform: "win32",
      env: {},
      spawnImpl: () => ({
        on(event: string, listener: (...args: unknown[]) => void) {
          if (event === "error") listener(new Error("子进程启动失败"));
          return undefined;
        },
        unref() {
          return undefined;
        },
      }),
    });
    expect(() => asyncError.send(downEvent())).not.toThrow();
  });

  it("落盘的文件通知照常工作，弹窗失败不占用文件渠道", async () => {
    const historyFile = join(tempDir(), "alerts.jsonl");
    const notifiers = createOpsNotifiersFromEnv({
      historyFile,
      env: {},
      platform: "win32",
      toast: {
        name: "toast",
        send() {
          throw new Error("弹窗坏了");
        },
      },
    });
    const errors: string[] = [];
    for (const notifier of notifiers) {
      try {
        await notifier.send(downEvent());
      } catch (error) {
        errors.push(String(error));
      }
    }
    expect(errors).toHaveLength(1);
    expect(readFileSync(historyFile, "utf8")).toContain("本机发布桥接异常");
  });
});
