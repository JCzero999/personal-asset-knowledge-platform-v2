import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { probeDurationSec } from "./probe";
import { CommandError, lastLine, runCommand, tryCommand } from "./process";
import type { VideoTtsEngine } from "./types";

/**
 * 中文配音（ADR-103）。
 *
 * 优先 edge-tts（自然度更好，但需要网络与 Python 包）；失败时退回
 * Windows SAPI（System.Speech，离线）。两条都不可用时整次合成失败，
 * 不静音硬凑一条「成功」的成片。
 *
 * 不接任何付费 TTS，不保存密钥。单段文本走命令行参数或临时文件，
 * 不拼 shell 字符串，避免中文引号把命令截断。
 */

export interface TtsOptions {
  pythonPath?: string;
  powershellPath?: string;
  edgeVoice?: string;
  sapiVoice?: string;
  /** 尝试顺序；默认先 edge-tts 再 SAPI。 */
  order?: VideoTtsEngine[];
  timeoutMs?: number;
  ffprobePath?: string;
}

export interface TtsSegmentResult {
  engine: VideoTtsEngine;
  file: string;
  durationSec: number;
  voice: string;
}

const EDGE_VOICE = "zh-CN-XiaoxiaoNeural";
const SAPI_VOICE = "Microsoft Huihui Desktop";
const MIN_AUDIO_BYTES = 400;

const SAPI_SCRIPT = [
  "param([string]$TextFile, [string]$OutFile)",
  "Add-Type -AssemblyName System.Speech",
  "$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "try { $synth.SelectVoice('Microsoft Huihui Desktop') } catch { }",
  "$synth.Rate = 0",
  "$text = [System.IO.File]::ReadAllText($TextFile, [System.Text.Encoding]::UTF8)",
  "$synth.SetOutputToWaveFile($OutFile)",
  "$synth.Speak($text)",
  "$synth.Dispose()",
].join("\r\n");

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

function validateAudio(file: string): boolean {
  if (!existsSync(file)) return false;
  try {
    return statSync(file).size >= MIN_AUDIO_BYTES;
  } catch {
    return false;
  }
}

async function synthesizeEdge(
  text: string,
  outFile: string,
  options: TtsOptions,
): Promise<TtsSegmentResult> {
  const python = options.pythonPath ?? process.env.PYTHON_PATH?.trim() ?? "python";
  const voice = options.edgeVoice ?? process.env.VIDEO_TTS_VOICE?.trim() ?? EDGE_VOICE;
  const result = await runCommand(
    python,
    ["-m", "edge_tts", "--text", text, "--voice", voice, "--write-media", outFile],
    { timeoutMs: options.timeoutMs ?? 90_000 },
  );
  if (result.code !== 0) {
    throw new Error(`edge-tts 退出码 ${result.code}：${lastLine(result.stderr) || "无输出"}`);
  }
  if (!validateAudio(outFile)) {
    throw new Error("edge-tts 没有生成可用的音频文件");
  }
  const probe = await probeDurationSec(outFile, options.ffprobePath ?? "ffprobe");
  return { engine: "edge-tts", file: outFile, durationSec: probe.durationSec, voice };
}

function writeSapiScript(dir: string): string {
  const scriptPath = path.join(dir, "sapi-synth.ps1");
  writeFileSync(scriptPath, `${SAPI_SCRIPT}\r\n`, "utf8");
  return scriptPath;
}

async function synthesizeSapi(
  text: string,
  outFile: string,
  workDir: string,
  options: TtsOptions,
): Promise<TtsSegmentResult> {
  const powershell =
    options.powershellPath ?? process.env.POWERSHELL_PATH?.trim() ?? "powershell";
  const textFile = `${outFile}.txt`;
  writeFileSync(textFile, text, "utf8");
  const scriptPath = writeSapiScript(workDir);
  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-TextFile",
    textFile,
    "-OutFile",
    outFile,
  ];

  let result = await tryCommand(powershell, args, {
    timeoutMs: options.timeoutMs ?? 60_000,
  });
  if (result === null && powershell === "powershell") {
    // Windows PowerShell 不在 PATH 时再试一次 PowerShell 7。
    result = await tryCommand("pwsh", args, {
      timeoutMs: options.timeoutMs ?? 60_000,
    });
  }
  if (result === null) {
    throw new Error("找不到 powershell / pwsh，无法使用 Windows SAPI");
  }
  if (result.code !== 0) {
    throw new Error(`SAPI 退出码 ${result.code}：${lastLine(result.stderr) || "无输出"}`);
  }
  if (!validateAudio(outFile)) {
    throw new Error("SAPI 没有生成可用的音频文件（可能没有安装中文语音）");
  }
  const probe = await probeDurationSec(outFile, options.ffprobePath ?? "ffprobe");
  const voice = options.sapiVoice ?? process.env.VIDEO_TTS_SAPI_VOICE?.trim() ?? SAPI_VOICE;
  return { engine: "sapi", file: outFile, durationSec: probe.durationSec, voice: `sapi:${voice}` };
}

/**
 * 合成一段配音：按顺序尝试 edge-tts → SAPI，第一个成功即返回。
 * 两个都失败时把两次原因一起抛出，方便页面直接显示。
 */
export async function synthesizeSpeech(
  text: string,
  outputDir: string,
  stem: string,
  options: TtsOptions = {},
): Promise<TtsSegmentResult> {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("配音文本为空");
  ensureDir(outputDir);

  const order = options.order ?? ["edge-tts", "sapi"];
  const failures: string[] = [];

  for (const engine of order) {
    try {
      if (engine === "edge-tts") {
        const out = path.join(outputDir, `${stem}.mp3`);
        return await synthesizeEdge(clean, out, options);
      }
      const out = path.join(outputDir, `${stem}.wav`);
      return await synthesizeSapi(clean, out, outputDir, options);
    } catch (error) {
      const message =
        error instanceof CommandError
          ? error.message
          : error instanceof Error
            ? error.message
            : String(error);
      failures.push(`${engine}：${message}`);
    }
  }

  throw new Error(`配音失败（${failures.join("；")}）`);
}
