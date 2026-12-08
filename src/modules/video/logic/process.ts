import { spawn } from "node:child_process";

/**
 * 本机命令执行（ADR-103）。
 *
 * 合成链路只依赖本机 ffmpeg / python / PowerShell，不引入 Node 端视频库。
 * 统一收口超时、错误输出与 `ENOENT`，让上层能写清楚「缺哪个工具」。
 */

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunCommandOptions {
  timeoutMs?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** 输出最多保留多少字符；默认 64KB，防止 ffmpeg 日志撑爆内存。 */
  maxOutputChars?: number;
}

export class CommandError extends Error {
  constructor(
    message: string,
    readonly command: string,
    readonly result?: CommandResult,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

function appendCapped(current: string, chunk: string, cap: number): string {
  if (current.length >= cap) return current;
  const next = current + chunk;
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** 执行命令并收集输出；非 0 退出码不抛错，由调用方判断。 */
export function runCommand(
  command: string,
  args: string[],
  options: RunCommandOptions = {},
): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const cap = options.maxOutputChars ?? 64 * 1024;

  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timer: NodeJS.Timeout | null = null;

    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const finish = (result: CommandResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      child.kill();
      reject(error);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill();
        fail(
          new CommandError(
            `命令超时（${Math.round(timeoutMs / 1000)} 秒）：${command}`,
            command,
            { code: -1, stdout, stderr },
          ),
        );
      }, timeoutMs);
      timer.unref?.();
    }

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout = appendCapped(stdout, chunk, cap);
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr = appendCapped(stderr, chunk, cap);
    });

    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        fail(new CommandError(`找不到命令：${command}`, command));
        return;
      }
      fail(new CommandError(`命令启动失败：${command}（${error.message}）`, command));
    });

    child.on("close", (code) => {
      finish({ code: code ?? -1, stdout, stderr });
    });
  });
}

/** 启动失败（命令不存在 / 无权限）时返回 null；超时与其它错误照常抛出。 */
export async function tryCommand(
  command: string,
  args: string[],
  options: RunCommandOptions = {},
): Promise<CommandResult | null> {
  try {
    return await runCommand(command, args, options);
  } catch (error) {
    if (error instanceof CommandError && error.message.startsWith("找不到命令")) {
      return null;
    }
    throw error;
  }
}

export function resolveTool(name: string, envVar: string): string {
  const configured = process.env[envVar]?.trim();
  return configured || name;
}

export function lastLine(text: string, max = 300): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const line = lines.length > 0 ? lines[lines.length - 1]! : "";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
