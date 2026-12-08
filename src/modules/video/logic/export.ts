import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DomainError } from "@/domain/errors";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { VIDEO_PLATFORM_LABEL } from "@/lib/video";

import { getVideoJob, markVideoJobExported } from "./video-service";
import type {
  VideoJobView,
  VideoScriptSegment,
  VideoSubtitleLine,
} from "./types";

/**
 * 视频素材包导出（ADR-099 第一期）。
 *
 * 只写四个文本文件：脚本、SRT 字幕、分镜表、素材占位清单。
 * 不合成视频、不生成剪映工程、不上传。目录固定在仓库的
 * `data/exports/video-<id>/`，测试可用 `rootDir` 指到临时目录。
 * 重复导出会覆盖同名文件，但不删除其他文件。
 */

export const VIDEO_EXPORT_FILES = [
  "script.md",
  "subtitles.srt",
  "storyboard.md",
  "materials.json",
  "import-steps.md",
] as const;

export interface ExportVideoOptions {
  /** 导出根目录；默认仓库根目录（process.cwd()）。 */
  rootDir?: string;
  now?: Date;
}

export interface ExportVideoResult {
  id: string;
  /** 仓库相对路径，正斜杠分隔，例如 data/exports/video-01J...。 */
  exportPath: string;
  /** 写入的文件名，顺序固定。 */
  files: string[];
  status: "exported";
  reexported: boolean;
}

function srtTime(totalSeconds: number): string {
  const milliseconds = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1000);
  const millis = milliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

function escapeTable(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function scriptMarkdown(job: VideoJobView): string {
  const script = job.script!;
  const lines: string[] = [
    `# ${script.sourceTitle}`,
    "",
    `- 平台：${VIDEO_PLATFORM_LABEL[job.platform]}`,
    `- 预计时长：${script.estimatedDurationSec} 秒`,
    `- 来源：${job.sourceKind === "pack" ? "生成知识包" : "需求主题"}`,
    `- 生成模型：${script.model}`,
    `- 生成时间：${script.generatedAt}`,
    "",
    "## 标题候选",
    "",
    ...script.titleCandidates.map((title, index) => `${index + 1}. ${title}`),
    "",
    "## 3 秒钩子",
    "",
    script.hook3s,
    "",
    "## 口播稿",
    "",
    ...script.segments.flatMap((segment) => [
      `### ${segment.index}. ${segment.section}（${segment.start}–${segment.end}）`,
      "",
      segment.line,
      "",
    ]),
    "## 封面文案",
    "",
    script.coverText,
    "",
    "## 话题标签",
    "",
    script.hashtags.length > 0
      ? script.hashtags.map((tag) => `#${tag}`).join(" ")
      : "（无）",
    "",
    "## 字幕",
    "",
    ...script.subtitles.map(
      (line) => `${line.index}. ${line.start}–${line.end} ${line.text}`,
    ),
    "",
  ];
  return lines.join("\n");
}

function subtitlesSrt(script: { subtitles: VideoSubtitleLine[] }): string {
  return `${script.subtitles
    .map(
      (line) =>
        `${line.index}\n${srtTime(line.startSec)} --> ${srtTime(line.endSec)}\n${line.text}`,
    )
    .join("\n\n")}\n`;
}

function storyboardMarkdown(job: VideoJobView): string {
  const storyboard = job.storyboard!;
  const lines: string[] = [
    `# 分镜表 · ${job.title}`,
    "",
    `- 平台：${VIDEO_PLATFORM_LABEL[job.platform]}`,
    `- 镜头数：${storyboard.shots.length}`,
    "",
    "| 镜号 | 时长 | 画面 | 素材 |",
    "| --- | --- | --- | --- |",
    ...storyboard.shots.map(
      (shot) =>
        `| ${shot.shot} | ${shot.durationSec}s | ${escapeTable(shot.visual)} | ${escapeTable(shot.material)} |`,
    ),
    "",
    "## 素材清单",
    "",
    ...storyboard.materials.map(
      (material) =>
        `- ${material.id} · ${material.kind} · ${material.label} → ${material.path}${
          material.note ? `（${material.note}）` : ""
        }`,
    ),
    "",
    "> 素材路径当前只是占位，文件需要人工补进导出目录后再剪。",
    "",
  ];
  return lines.join("\n");
}

function materialsJson(job: VideoJobView, exportedAt: string): string {
  const storyboard = job.storyboard!;
  return `${JSON.stringify(
    {
      videoId: job.id,
      title: job.title,
      platform: job.platform,
      exportedAt,
      note: "path 为素材包内相对路径占位；当前没有生成实际图片、视频或配音文件。",
      items: storyboard.materials,
    },
    null,
    2,
  )}\n`;
}

/**
 * 剪映 11.6 的草稿 JSON 是加密的，不能伪造一个能打开的工程；这里给三步
 * 人工导入说明，配合同目录的 srt、分镜与素材清单，几十秒能进剪映。
 */
function importStepsMarkdown(job: VideoJobView): string {
  return `${[
    `# 导入剪映 · ${job.title}`,
    "",
    "剪映 11.6 的草稿文件是加密的，本工具不生成、也不修改已有工程。",
    "按下面三步人工导入，不会动到原有草稿：",
    "",
    "1. 打开剪映 → 开始创作：先导入成片 / 出镜素材，按 `storyboard.md` 的镜号与时长排到时间线。",
    "2. 按 `materials.json` 补齐素材：图片、录屏、B-roll、TTS 和 BGM；路径只是占位名，文件需要自己放进去。",
    "3. 文本 → 智能字幕 → 导入字幕：选 `subtitles.srt`，核对时间码后微调，再导出 mp4。",
    "",
    "导出的 mp4 回到「视频工位 → 成片与草稿箱」登记，才能传到平台草稿箱。",
    "",
  ].join("\n")}\n`;
}

function assertExportable(job: VideoJobView): void {
  if (job.status !== "reviewed" && job.status !== "exported") {
    throw new DomainError("INVALID_TRANSITION", "只有已审的视频才能导出素材包", {
      from: job.status,
      to: "exported",
    });
  }
  if (!job.script || !job.storyboard) {
    throw new DomainError("INVALID_TRANSITION", "没有完整的脚本与分镜，不能导出", {
      from: job.status,
      to: "exported",
    });
  }
}

export function exportVideoMaterials(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  options: ExportVideoOptions = {},
): ExportVideoResult {
  const job = getVideoJob(db, actor.sub, id);
  assertExportable(job);

  const relativePath = path.posix.join("data", "exports", `video-${job.id}`);
  const rootDir = options.rootDir ?? process.cwd();
  const targetDir = path.join(rootDir, "data", "exports", `video-${job.id}`);
  const exportedAt = (options.now ?? new Date()).toISOString();

  mkdirSync(targetDir, { recursive: true });
  writeFileSync(path.join(targetDir, "script.md"), scriptMarkdown(job), "utf8");
  writeFileSync(path.join(targetDir, "subtitles.srt"), subtitlesSrt(job.script!), "utf8");
  writeFileSync(path.join(targetDir, "storyboard.md"), storyboardMarkdown(job), "utf8");
  writeFileSync(
    path.join(targetDir, "materials.json"),
    materialsJson(job, exportedAt),
    "utf8",
  );
  writeFileSync(
    path.join(targetDir, "import-steps.md"),
    importStepsMarkdown(job),
    "utf8",
  );

  const reexported = job.status === "exported";
  if (!reexported) {
    markVideoJobExported(db, actor, id, relativePath, options.now ?? new Date());
  }

  return {
    id: job.id,
    exportPath: relativePath,
    files: [...VIDEO_EXPORT_FILES],
    status: "exported",
    reexported,
  };
}

/** 只用于测试与页面预览的时间码格式。 */
export function segmentTimecode(segment: VideoScriptSegment): string {
  return `${segment.start}–${segment.end}`;
}
