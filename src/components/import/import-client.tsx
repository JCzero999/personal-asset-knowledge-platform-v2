"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "@/components/icon";
import { IMPORT_MAX_FILES } from "@/lib/import-formats";
import {
  createImportJob,
  estimateModelCalls,
  extractBatchKey,
  extractImportAll,
  extractImportBatch,
  getImportBudget,
  isLiveJobStatus,
  listImportJobs,
  unrefinedCount,
  uploadImportItem,
  type BulkExtractResult,
  type ImportBudget,
  type ImportJob,
} from "./import-api";
import { CategoryPicker } from "@/components/category-picker";
import type { VocabularyCategory } from "@/domain/vocabulary";
import { ImportDropzone, validateImportFiles, type ImportFileEntry } from "./import-dropzone";
import { ImportExtractView } from "./import-extract-view";
import type { ImportPhase } from "./import-shared";
import { parseImportTab, type ImportTab } from "./import-tabs";

/**
 * 批量导入总控（ADR-032 / ADR-040 / ADR-041 / ADR-046）。
 *
 * 导入分区只做上传：本地文件队列（校验 → 逐份上传）、作业列表的刷新与提炼预算读写。
 * 作业状态、逐条进度与失败计数只在提炼分区读（ADR-046），这里不再维护第二份详情。
 */

/**
 * 提炼分区的列表刷新间隔。
 *
 * 提炼区的主视图是「这一批还剩多少篇」，所以跟着作业推进的节奏走；
 * 刷新的是列表，不是某一单的详情。
 */
const LIST_POLL_INTERVAL = 3000;

/**
 * 一次「一键提炼」之后继续盯列表的时长。
 * 作业状态要等 worker 取到任务才会变成推进中，这段时间靠这个窗口保证计数会自己变。
 */
const BULK_WATCH_MS = 3 * 60 * 1000;

/** 空集合的稳定引用：状态没变时不触发重渲染。 */
const EMPTY_BATCH_KEYS: ReadonlySet<string> = new Set();

/** 左侧目录的两栏（ADR-041）。角标分别是作业数与未提炼篇数。 */
const navItems: Array<{ id: ImportTab; label: string; icon: "upload" | "sparkles" }> = [
  { id: "import", label: "批量导入", icon: "upload" },
  { id: "extract", label: "批量提炼", icon: "sparkles" },
];

export function ImportClient({
  canManageVocabulary,
  categories,
  canReadSettings,
  canWriteSettings,
  initialTab,
}: {
  canManageVocabulary: boolean;
  categories: VocabularyCategory[];
  /** `settings:read`：没有就连提炼预算小卡一起隐藏。 */
  canReadSettings: boolean;
  /** `settings:write`：只有这些人能调预算、绑大模型。 */
  canWriteSettings: boolean;
  /** 服务端解析出的分区；客户端随后以 URL 为准（ADR-041）。 */
  initialTab: ImportTab;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // 地址栏是唯一真相：前进 / 后退、刷新、分享链接都回到同一屏。
  const tab = parseImportTab(searchParams.get("tab") ?? initialTab);

  const [phase, setPhase] = useState<ImportPhase>("loading");
  const [phaseMessage, setPhaseMessage] = useState<string | null>(null);

  const [jobs, setJobs] = useState<ImportJob[]>([]);

  const [entries, setEntries] = useState<ImportFileEntry[]>([]);
  const [autoExtract, setAutoExtract] = useState(true);
  /** 指定大类（ADR-036）：空串表示交给 AI 判断。 */
  const [category, setCategory] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadIndex, setUploadIndex] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);

  /**
   * 「提炼这批」的飞行状态与 409 文案（ADR-040）。
   * 都按作业 id 记账：切单 / 换分区之后，结果只会落在它自己那一单上。
   */
  const [extractingJobId, setExtractingJobId] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<{ jobId: string; message: string } | null>(
    null,
  );

  /** 「一键提炼全部」的飞行状态与结果（ADR-041）；结果按次呈现，不跨分区保留。 */
  const [extractingAll, setExtractingAll] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkExtractResult | null>(null);
  const [bulkWatchUntil, setBulkWatchUntil] = useState(0);

  /**
   * 本页见过「在跑或没跑完」的批次（`批次id:入队时刻`）。
   *
   * 提炼进度面板只认这份集合：跑满 100% 的那一刻批次会被移出「在跑」，
   * 但用户正是要看这个 100%，所以见过就留着；没见过的旧批次不占版面。
   * 记账放在 `loadJobs` 里（数据落地处），不在渲染里推算。
   */
  const [visibleBatchKeys, setVisibleBatchKeys] = useState<ReadonlySet<string>>(EMPTY_BATCH_KEYS);

  /** 提炼预算（ADR-040）：没 `settings:read` 时为 null，界面不显示上限。 */
  const [budget, setBudget] = useState<ImportBudget | null>(null);
  const [budgetError, setBudgetError] = useState<string | null>(null);

  const aliveRef = useRef(true);
  /**
   * 本次页面上刚创建的作业：上传失败的文件重试时直接补传到同一单，
   * 不必为了「重试」再建一个只有一份文件的作业。
   */
  const lastJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  /** 提炼预算只读一次就够：保存后由小卡把新值回传。 */
  const loadBudget = useCallback(async () => {
    if (!canReadSettings) return;

    const result = await getImportBudget();
    if (!aliveRef.current) return;

    if (!result.ok) {
      setBudgetError(result.message);
      return;
    }

    setBudgetError(null);
    setBudget(result.data);
  }, [canReadSettings]);

  useEffect(() => {
    void (async () => {
      await loadBudget();
    })();
  }, [loadBudget]);

  /** 「重新读取」：先清掉旧错误，再取一次。 */
  function reloadBudget() {
    setBudgetError(null);
    void loadBudget();
  }

  const mergeJob = useCallback((job: ImportJob) => {
    // 列表里已有的作业原位更新：轮询每 3 秒一次，不能让标签顺序跳动。
    setJobs((previous) => {
      const index = previous.findIndex((entry) => entry.id === job.id);
      if (index === -1) return [job, ...previous];

      const next = [...previous];
      next[index] = job;
      return next;
    });
  }, []);

  const loadJobs = useCallback(async () => {
    const result = await listImportJobs();
    if (!aliveRef.current) return;

    if (!result.ok) {
      if (result.status === 401 || result.status === 403) {
        setPhase("forbidden");
        return;
      }
      setPhase(result.unavailable ? "unavailable" : "error");
      setPhaseMessage(result.message);
      return;
    }

    setPhase("ready");
    setJobs(result.data.jobs);

    // 记账：在跑、或停下但没跑完的批次，本页都继续显示它的进度。
    setVisibleBatchKeys((previous) => {
      const active = result.data.jobs
        .filter(
          (job) =>
            job.extractBatch &&
            (isLiveJobStatus(job.status) || job.extractBatch.remaining > 0),
        )
        .map((job) => extractBatchKey(job))
        .filter((key): key is string => key !== null);

      if (active.every((key) => previous.has(key))) return previous;

      const next = new Set(previous);
      for (const key of active) next.add(key);
      return next;
    });
  }, []);

  useEffect(() => {
    void (async () => {
      await loadJobs();
    })();
  }, [loadJobs]);

  /** 「重新加载」：先回到加载态，再重新取一次列表。 */
  function reloadJobs() {
    setPhase("loading");
    setPhaseMessage(null);
    void loadJobs();
  }

  /**
   * 提炼分区的列表轮询（ADR-041 第 6 条）。
   *
   * 提炼区看的是「这一批还剩多少篇」，列表才是主视图，所以这里单独刷列表：
   * 有作业在推进时一直刷；刚点过一键提炼的头三分钟也刷（worker 取到任务前，
   * 作业状态可能还停在「部分完成」）。顺手带上预算，「今日已用」才会跟着走。
   * 进度条的数据也来自这里，所以没有第二个定时器。
   */
  const anyLiveJob = jobs.some((job) => isLiveJobStatus(job.status));

  useEffect(() => {
    if (tab !== "extract") return;

    const windowLeft = bulkWatchUntil - Date.now();
    if (!anyLiveJob && windowLeft <= 0) return;

    let stopped = false;
    const timer = window.setInterval(() => {
      if (stopped || document.visibilityState !== "visible") return;
      void loadJobs();
      void loadBudget();
    }, LIST_POLL_INTERVAL);

    // 盯梢窗口到点就把时间戳清掉：那时若没有作业在推进，本 effect 重跑后直接退出，
    // 不会在页面上留下一串永远空转的请求。
    const expiry =
      !anyLiveJob && windowLeft > 0
        ? window.setTimeout(() => setBulkWatchUntil(0), windowLeft + 50)
        : 0;

    const onVisibility = () => {
      if (stopped || document.visibilityState !== "visible") return;
      void loadJobs();
      void loadBudget();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearTimeout(expiry);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [tab, anyLiveJob, bulkWatchUntil, loadJobs, loadBudget]);

  /** 换分区：把地址栏改成新的 `?tab=`，其余参数原样保留（ADR-041 第 1 条）。 */
  function switchTab(next: ImportTab) {
    const params = new URLSearchParams(searchParams.toString());
    // 始终显式写入：这样两个分区各有一个可以分享、可以前进后退的地址。
    params.set("tab", next);
    router.push(`/import?${params.toString()}`, { scroll: false });
  }

  const usableCount = entries.filter((entry) => entry.issue === null).length;
  const pendingCount = entries.filter(
    (entry) =>
      entry.issue === null && entry.status !== "uploaded" && entry.status !== "duplicate",
  ).length;
  const estimate = useMemo(
    () => estimateModelCalls(usableCount, autoExtract),
    [usableCount, autoExtract],
  );
  /** 本批上限由服务端按「提炼预算」下发；0 表示不限，null 表示拿不到。 */
  const batchLimit = budget?.batchLimit ?? null;
  const overBatchLimit = batchLimit !== null && batchLimit > 0 && estimate >= batchLimit;

  function updateEntry(key: string, patch: Partial<ImportFileEntry>) {
    setEntries((previous) =>
      previous.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );
  }

  function handleFiles(files: File[]) {
    setFormError(null);

    const { entries: added, ignored } = validateImportFiles(files, entries);
    const invalid = added.filter((entry) => entry.issue).length;

    if (ignored > 0) {
      setNotice(`已忽略 ${ignored} 份重复选择的文件`);
    } else if (invalid > 0) {
      setNotice(`有 ${invalid} 份文件不合规，已在清单里标红`);
    }

    if (added.length > 0) {
      setEntries((previous) => [...previous, ...added]);
    }
  }

  function removeEntry(key: string) {
    setEntries((previous) => previous.filter((entry) => entry.key !== key));
  }

  function clearEntries() {
    setEntries([]);
    setNotice(null);
  }

  async function uploadOne(jobId: string, entry: ImportFileEntry): Promise<boolean> {
    updateEntry(entry.key, { status: "uploading", error: null });

    const result = await uploadImportItem(jobId, entry.file);
    if (!aliveRef.current) return false;

    if (!result.ok) {
      if (result.status === 401 || result.status === 403) setPhase("forbidden");
      updateEntry(entry.key, { status: "error", error: result.message });
      return false;
    }

    const item = result.data.item;
    updateEntry(entry.key, {
      status: item.stage === "skipped" ? "duplicate" : "uploaded",
      itemId: item.id,
      objectId: item.objectId ?? item.duplicateOf,
      error:
        item.stage === "skipped"
          ? "与已有内容重复，已跳过；草稿没有重复创建。"
          : null,
    });
    return true;
  }

  async function startImport() {
    if (uploading) return;

    const queue = entries.filter(
      (entry) =>
        entry.issue === null && entry.status !== "uploaded" && entry.status !== "duplicate",
    );

    if (queue.length === 0) {
      setFormError("先选择要导入的文件（不合规的文件不会上传）。");
      return;
    }

    setFormError(null);
    setUploading(true);
    setUploadTotal(queue.length);
    setUploadIndex(0);

    const created = await createImportJob({ name, autoExtract, category });
    if (!aliveRef.current) return;

    if (!created.ok) {
      setUploading(false);
      if (created.status === 401 || created.status === 403) {
        setPhase("forbidden");
        return;
      }
      setFormError(created.message);
      return;
    }

    const job = created.data;
    mergeJob(job);
    // 记住这一单：上传失败的条目点「重试」时直接补传到同一作业。
    lastJobIdRef.current = job.id;

    let done = 0;
    for (const entry of queue) {
      await uploadOne(job.id, entry);
      done += 1;
      if (aliveRef.current) setUploadIndex(done);
    }

    if (aliveRef.current) {
      setUploading(false);
      // 目录角标与提炼分区的作业列表读的是这份列表，提交后刷一次。
      await loadJobs();
      if (aliveRef.current) {
        setNotice(`已提交 ${done} 份文件，后台继续解析与分类；进度可在「批量提炼」查看。`);
      }
    }
  }

  async function retryEntry(key: string) {
    const entry = entries.find((item) => item.key === key);
    if (!entry || uploading) return;

    const jobId = lastJobIdRef.current;
    if (!jobId) {
      updateEntry(key, { status: "queued", error: null });
      return;
    }

    setRetryingKey(key);
    await uploadOne(jobId, entry);
    if (aliveRef.current) setRetryingKey(null);
  }

  /** 行内「提炼这批」（ADR-040）：只处理这一单，语义与单作业接口完全一致。 */
  async function extractOne(jobId: string) {
    if (extractingJobId) return;

    setExtractingJobId(jobId);
    setExtractError(null);

    const result = await extractImportBatch(jobId);
    if (!aliveRef.current) return;

    setExtractingJobId(null);

    if (!result.ok) {
      // 409 的三种说法（作业正在推进 / 已取消 / 没有待提炼的草稿）原样提示。
      setExtractError({ jobId, message: result.message });
      return;
    }

    mergeJob(result.data.job);
    setNotice(
      result.data.queued > 0
        ? `已重新入队 ${result.data.queued} 篇，后台会继续提炼。`
        : "没有需要重新入队的草稿。",
    );
    await loadJobs();
  }

  /**
   * 一键提炼（ADR-041）：`null` 表示全部，由服务端取「本人全部有未提炼的作业」。
   *
   * 部分成功是正常结果——被拒的作业进 `blocked`，其余照常入队，所以这里只把
   * 汇总原样交给提炼区，不把某一单的失败说成整次失败。
   */
  async function extractAll(jobIds: string[] | null) {
    if (extractingAll) return;

    setExtractingAll(true);
    setBulkError(null);
    setBulkResult(null);

    const result = await extractImportAll(jobIds ? { jobIds } : {});
    if (!aliveRef.current) return;

    setExtractingAll(false);

    if (!result.ok) {
      setBulkError(result.message);
      return;
    }

    setBulkResult(result.data);
    // 入队后 worker 还要取任务，先用一个窗口把列表刷起来，别让人以为没反应。
    setBulkWatchUntil(Date.now() + BULK_WATCH_MS);
    await Promise.all([loadJobs(), loadBudget()]);
  }

  /**
   * 目录角标：全部作业里还剩多少篇未提炼（ADR-041）。
   * 批次进行中 `pendingExtract` 会暂时归零，所以按 `unrefinedCount` 把在跑的也算上，
   * 否则刚点完一键提炼，角标就掉到 0、看起来像没有待办了。
   */
  const pendingExtractTotal = jobs.reduce((sum, job) => sum + unrefinedCount(job), 0);

  const submitLabel = uploading
    ? `正在上传 ${Math.min(uploadIndex + 1, uploadTotal)} / ${uploadTotal}`
    : `开始导入${pendingCount > 0 ? ` ${pendingCount} 份` : ""}`;

  return (
    <div className="import-layout">
      {/*
        左侧窄目录（ADR-041）：两栏 + 角标。窄屏由 CSS 降级成两枚分段按钮，
        标记结构不变，因此键盘顺序与读屏文案在两种形态下完全一致。
      */}
      <nav className="import-nav" aria-label="批量导入分区">
        {navItems.map((item) => {
          const active = tab === item.id;
          const count = item.id === "import" ? jobs.length : pendingExtractTotal;
          const countLabel = item.id === "import" ? "个作业" : "篇未提炼";

          return (
            <button
              key={item.id}
              className={`import-nav-item${active ? " is-active" : ""}`}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (!active) switchTab(item.id);
              }}
            >
              <Icon name={item.icon} size={16} />
              <span className="import-nav-text">{item.label}</span>
              <span
                className={`import-nav-count${item.id === "extract" && count > 0 ? " is-warn" : ""}`}
                aria-hidden="true"
              >
                {count.toLocaleString("zh-CN")}
              </span>
              <span className="sr-only">{`，${count.toLocaleString("zh-CN")} ${countLabel}`}</span>
            </button>
          );
        })}
      </nav>

      <div className="import-main">
        {tab === "extract" ? (
          <ImportExtractView
            phase={phase}
            phaseMessage={phaseMessage}
            onReload={reloadJobs}
            jobs={jobs}
            budget={budget}
            budgetError={budgetError}
            onReloadBudget={reloadBudget}
            canReadSettings={canReadSettings}
            canWriteSettings={canWriteSettings}
            onBudgetSaved={setBudget}
            extracting={extractingAll}
            bulkError={bulkError}
            bulkResult={bulkResult}
            visibleBatchKeys={visibleBatchKeys}
            onExtractAll={(jobIds) => void extractAll(jobIds)}
            extractingJobId={extractingJobId}
            jobError={extractError}
            onExtractJob={(jobId) => void extractOne(jobId)}
            onGoImport={() => switchTab("import")}
          />
        ) : (
          <div className="import-form">
            <section className="panel import-panel" aria-labelledby="import-upload-heading">
                <div className="panel-heading">
                  <div>
                    <h2 id="import-upload-heading">选择文件</h2>
                    <p>逐份上传，每份单独显示进度，失败只影响它自己。</p>
                  </div>
                  <span className="meta-chip">
                    {usableCount} / {IMPORT_MAX_FILES}
                  </span>
                </div>

                <div className="import-panel-body">
                  <ImportDropzone
                    entries={entries}
                    disabled={uploading}
                    retryingKey={retryingKey}
                    onFiles={handleFiles}
                    onRemove={removeEntry}
                    onRetry={(key) => void retryEntry(key)}
                    onClear={clearEntries}
                  />

                {notice ? (
                  <p className="import-notice" role="status">
                    <Icon name="alert" size={14} />
                    {notice}
                  </p>
                ) : null}
              </div>
            </section>

            <section className="panel import-panel" aria-labelledby="import-options-heading">
              <div className="panel-heading">
                <div>
                  <h2 id="import-options-heading">导入选项</h2>
                  <p>这些设置只对这一次作业生效。</p>
                </div>
              </div>

              <div className="import-panel-body">
                <CategoryPicker
                  value={category}
                  onChange={setCategory}
                  categories={categories}
                  allowEmpty
                  disabled={uploading}
                  canManageVocabulary={canManageVocabulary}
                />
                <p className="import-hint">
                  选定后本次导入的所有草稿都落在这个大类，AI 只判断小类（标签）；不选则由 AI 判断分类。
                </p>

                <label className="import-switch">
                  <input
                    className="sr-only"
                    type="checkbox"
                    role="switch"
                    checked={autoExtract}
                    onChange={(event) => setAutoExtract(event.target.checked)}
                    disabled={uploading}
                  />
                  <span className="import-switch-track" aria-hidden="true">
                    <span className="import-switch-thumb" />
                  </span>
                  <span className="import-switch-copy">
                    <strong>导入后自动 AI 提炼</strong>
                    <small>
                      每份约 1 次分类 + 1 次提炼，另加每条候选 1 次评分；提炼用量受「提炼预算」约束
                      {batchLimit !== null && batchLimit > 0
                        ? `（本批上限 ${batchLimit.toLocaleString("zh-CN")} 次）`
                        : ""}
                      ，超出的草稿会停在「未提炼」，可稍后在「批量提炼」里继续。
                    </small>
                  </span>
                </label>

                <p className="import-estimate">
                  <Icon name="sparkles" size={14} />
                  {usableCount > 0 ? (
                    <span>
                      预计约 <strong>{estimate}</strong> 次模型调用
                      {overBatchLimit ? (
                        <span className="import-estimate-cap">
                          （预估 ≥ 本批上限 {batchLimit?.toLocaleString("zh-CN")} 次，超出部分会停在未提炼）
                        </span>
                      ) : null}
                    </span>
                  ) : (
                    <span>选好文件后，这里给出模型调用的预估</span>
                  )}
                </p>

                <div className="field">
                  <label className="field-label" htmlFor="import-job-name">
                    作业名称 <span className="field-note">选填</span>
                  </label>
                  <input
                    id="import-job-name"
                    className="text-input"
                    type="text"
                    value={name}
                    maxLength={80}
                    placeholder="例如：11 月课程资料"
                    onChange={(event) => setName(event.target.value)}
                    disabled={uploading}
                  />
                </div>

                {formError ? (
                  <p className="import-form-error" role="alert">
                    <Icon name="alert" size={14} />
                    {formError}
                  </p>
                ) : null}

                <button
                  className="btn btn-primary import-submit"
                  type="button"
                  onClick={() => void startImport()}
                  disabled={uploading || pendingCount === 0}
                >
                  {uploading ? <span className="spinner" aria-hidden="true" /> : <Icon name="upload" size={16} />}
                  {submitLabel}
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
