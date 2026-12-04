"use client";

import { useId, useRef, useState, type ChangeEvent, type DragEvent } from "react";

import { Icon } from "@/components/icon";
import { formatFileSize, MAX_UPLOAD_BYTES } from "@/lib/content-format";
import {
  IMPORT_ACCEPT,
  IMPORT_MAX_FILES,
  importExtension,
  isImportableFilename,
} from "@/lib/import-formats";

/**
 * 批量导入的文件选择区（ADR-032）。
 *
 * 校验在进入上传队列之前做：数量、单份大小、扩展名白名单三条规则
 * 与 `/api/import/...` 服务端一致，不合规的文件仍然列出来并写明原因，
 * 而不是悄悄丢掉——使用者需要知道哪一份没进来。
 */

export type ImportFileState = "queued" | "uploading" | "uploaded" | "duplicate" | "error";

export interface ImportFileEntry {
  key: string;
  file: File;
  /** 本地阻塞原因；有值就不能上传。 */
  issue: string | null;
  status: ImportFileState;
  error: string | null;
  /** 上传成功后服务端返回的条目 id。 */
  itemId: string | null;
  /** 草稿或重复指向的已有草稿。 */
  objectId: string | null;
}

let keySeed = 0;

function entryKey(file: File): string {
  keySeed += 1;
  return `${file.name}-${file.size}-${file.lastModified}-${keySeed}`;
}

function formatLimit(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * 把一个 File 变成清单条目。`issue` 是给人看的一句话，不是错误码。
 */
function describeIssue(file: File): string | null {
  if (!isImportableFilename(file.name)) {
    const extension = importExtension(file.name);
    return extension
      ? `不支持 ${extension} 格式，只能导入 PDF、Office、TXT、Markdown、图片等`
      : "文件没有扩展名，无法判断格式";
  }

  if (file.size === 0) {
    return "文件是空的";
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return `超过单份上限 ${formatLimit(MAX_UPLOAD_BYTES)}`;
  }

  return null;
}

/**
 * 新选 / 拖入的文件 → 清单条目。
 *
 * - 同名同大小视为重复选择，直接忽略（返回 ignored）；
 * - 可用数量超过 100 时，超出的标成不合规，仍然显示；
 * - 校验不过的也保留，方便使用者看清原因后移除。
 */
export function validateImportFiles(
  files: readonly File[],
  existing: readonly ImportFileEntry[],
): { entries: ImportFileEntry[]; ignored: number } {
  const seen = new Set(
    existing.map((entry) => `${entry.file.name}:${entry.file.size}`),
  );
  // 已有清单里可上传的数量（含已上传，但不再占新额度）。
  let usable = existing.filter((entry) => entry.issue === null).length;
  let ignored = 0;
  const entries: ImportFileEntry[] = [];

  for (const file of files) {
    const signature = `${file.name}:${file.size}`;
    if (seen.has(signature)) {
      ignored += 1;
      continue;
    }
    seen.add(signature);

    let issue = describeIssue(file);
    if (!issue) {
      if (usable >= IMPORT_MAX_FILES) {
        issue = `超出单批上限（最多 ${IMPORT_MAX_FILES} 份）`;
      } else {
        usable += 1;
      }
    }

    entries.push({
      key: entryKey(file),
      file,
      issue,
      status: "queued",
      error: null,
      itemId: null,
      objectId: null,
    });
  }

  return { entries, ignored };
}

const stateLabels: Record<ImportFileState, string> = {
  queued: "待上传",
  uploading: "上传中",
  uploaded: "已上传",
  duplicate: "重复跳过",
  error: "上传失败",
};

function FileMark({ entry }: { entry: ImportFileEntry }) {
  if (entry.issue) return <Icon name="alert" size={15} />;
  if (entry.status === "uploading") return <span className="spinner" aria-hidden="true" />;
  if (entry.status === "uploaded") return <Icon name="check" size={15} />;
  if (entry.status === "duplicate") return <Icon name="arrow-right" size={15} />;
  if (entry.status === "error") return <Icon name="alert" size={15} />;
  return <Icon name="file" size={15} />;
}

export interface ImportDropzoneProps {
  entries: readonly ImportFileEntry[];
  /** 上传进行中：选择与移除都先停住，避免清单和队列错位。 */
  disabled: boolean;
  retryingKey: string | null;
  onFiles: (files: File[]) => void;
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
  onClear: () => void;
}

export function ImportDropzone({
  entries,
  disabled,
  retryingKey,
  onFiles,
  onRemove,
  onRetry,
  onClear,
}: ImportDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const inputId = useId();

  const usable = entries.filter((entry) => entry.issue === null);
  const invalidCount = entries.length - usable.length;
  // 合计按清单里的全部文件算，和「已选 N 份」对得上；不合规的单列在右侧红字里。
  const totalBytes = entries.reduce((sum, entry) => sum + entry.file.size, 0);

  function accept(files: FileList | null) {
    if (!files || disabled) return;
    onFiles(Array.from(files));
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    accept(event.target.files);
    // 允许再次选择同一份文件：清空 value，change 才会重新触发。
    event.target.value = "";
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    event.preventDefault();
    dragDepth.current += 1;
    if (event.dataTransfer.types.includes("Files")) setDragging(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    if (disabled) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    accept(event.dataTransfer.files);
  }

  return (
    <div className="import-picker">
      <div
        className={`import-dropzone${dragging ? " is-drag" : ""}${disabled ? " is-disabled" : ""}`}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-disabled={disabled || undefined}
      >
        <input
          ref={inputRef}
          id={inputId}
          className="sr-only"
          type="file"
          multiple
          accept={IMPORT_ACCEPT}
          disabled={disabled}
          onChange={handleChange}
        />
        <label className="import-dropzone-hit" htmlFor={inputId}>
          <span className="import-drop-icon" aria-hidden="true">
            <Icon name="upload" size={20} />
          </span>
          <strong className="import-drop-title">
            {dragging ? "松开就开始校验" : "拖入文件，或点这里选择"}
          </strong>
          <span className="import-drop-note">
            PDF · Word · PPT · Excel · TXT · Markdown · 图片
          </span>
          <span className="import-drop-limits">
            单份 ≤ {formatLimit(MAX_UPLOAD_BYTES)} · 一次最多 {IMPORT_MAX_FILES} 份
          </span>
        </label>
      </div>

      {entries.length > 0 ? (
        <div className="import-queue">
          <div className="import-queue-head">
            <p className="import-queue-count">
              已选 <strong>{entries.length}</strong> 份
              {entries.length > 0 ? ` · 合计 ${formatFileSize(totalBytes)}` : ""}
              {invalidCount > 0 ? (
                <span className="import-queue-bad"> · {invalidCount} 份不合规</span>
              ) : null}
            </p>
            <button
              className="text-button"
              type="button"
              onClick={onClear}
              disabled={disabled}
            >
              清空
            </button>
          </div>

          <ul className="import-file-list" aria-label="待导入文件">
            {entries.map((entry) => {
              const stateLabel = entry.issue ? "不合规" : stateLabels[entry.status];
              const detail = entry.issue ?? entry.error;

              return (
                <li
                  className={`import-file is-${entry.status}${entry.issue ? " is-invalid" : ""}`}
                  key={entry.key}
                >
                  <span className="import-file-mark" aria-hidden="true">
                    <FileMark entry={entry} />
                  </span>
                  <div className="import-file-main">
                    <p className="import-file-name" title={entry.file.name}>
                      {entry.file.name}
                    </p>
                    <p className="import-file-meta">
                      {formatFileSize(entry.file.size)}
                      {detail ? <span className="import-file-problem"> · {detail}</span> : null}
                    </p>
                  </div>
                  <span className="import-file-state">{stateLabel}</span>
                  {entry.status === "error" && !entry.issue ? (
                    <button
                      className="text-button import-file-retry"
                      type="button"
                      onClick={() => onRetry(entry.key)}
                      disabled={disabled || retryingKey === entry.key}
                    >
                      {retryingKey === entry.key ? "重传中…" : "重传"}
                    </button>
                  ) : (
                    <button
                      className="icon-button import-file-remove"
                      type="button"
                      aria-label={`移除 ${entry.file.name}`}
                      onClick={() => onRemove(entry.key)}
                      disabled={disabled || entry.status === "uploading"}
                    >
                      <Icon name="x" size={14} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
