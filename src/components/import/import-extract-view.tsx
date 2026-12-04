"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "@/components/icon";
import { formatDateTime } from "@/lib/content-format";
import {
  canExtractBatch,
  extractBatchKey,
  getImportJob,
  importJobStatusLabels,
  importStageLabels,
  isActiveStage,
  isBatchVisible,
  isLiveJobStatus,
  unrefinedCount,
  type BulkExtractResult,
  type ImportBudget,
  type ImportItem,
  type ImportJob,
  type ImportJobDetail,
  type ImportItemStage,
  type ImportStopCode,
} from "./import-api";
import { formatBudgetValue, ImportBudgetCard } from "./import-budget-card";
import { ImportStateNote, jobTones, type ImportPhase } from "./import-shared";

/**
 * 批量提炼分区（ADR-041）。
 *
 * 提炼区的主视图是「作业」而不是某一张详情：默认全选所有还有未提炼的作业，
 * 一次点击把全部入队；取消勾选后才收窄成「提炼选中 N 篇」。行内的「提炼这批」
 * 保留为个体例外，语义与 ADR-040 的单作业接口完全一致。
 *
 * 入队之后这里变成「进度台」：面板与每行的进度全部读服务端算好的
 * `job.extractBatch`（本批入队条数 / 已完成 / 失败 / 剩余），所以切分区、
 * 刷新页面都还在；额度用完停下时百分比停在真实位置，不会假装跑完。
 */

/** 每篇草稿的提炼开销按 4 次调用估算（1 次提炼 + 平均 2 条候选各 1 次评分 + 余量）。 */
const CALLS_PER_ITEM = 4;

const EMPTY_SELECTION: ReadonlySet<string> = new Set();

function jobTitle(job: ImportJob): string {
  return job.name.trim() || "未命名作业";
}

/** 进度条本体：沿用作业详情那套分段条，绿色已完成、红色失败、空槽是剩余。 */
function BatchBar({
  total,
  done,
  failed,
  thin = false,
}: {
  total: number;
  done: number;
  failed: number;
  thin?: boolean;
}) {
  const processed = done + failed;
  const doneWidth = total > 0 ? (done / total) * 100 : 0;
  const failedWidth = total > 0 ? (failed / total) * 100 : 0;

  return (
    <div
      className={`import-progress-track${thin ? " is-thin" : ""}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={processed}
      aria-valuetext={`已完成 ${done} 篇，失败 ${failed} 篇，共 ${total} 篇`}
    >
      <span className="import-progress-seg is-done" style={{ width: `${doneWidth}%` }} />
      {failed > 0 ? (
        <span className="import-progress-seg is-failed" style={{ width: `${failedWidth}%` }} />
      ) : null}
    </div>
  );
}

/** 逐条阶段分四组：进行中 / 未提炼 / 失败 / 已完成，其余归「其它」。 */
function itemGroup(stage: ImportItemStage): "active" | "waiting" | "failed" | "done" {
  if (stage === "pending_extract") return "waiting";
  if (stage === "failed") return "failed";
  if (stage === "done" || stage === "skipped") return "done";
  return "active";
}

const itemTones: Record<ImportItemStage, string> = {
  pending: "is-muted",
  uploaded: "is-info",
  parsing: "is-active",
  converting: "is-active",
  classifying: "is-active",
  ready: "is-info",
  extracting: "is-active",
  done: "is-ok",
  pending_extract: "is-warn",
  failed: "is-danger",
  skipped: "is-muted",
};

const ITEM_POLL_MS = 4000;
const ITEM_LIST_LIMIT = 200;

type ItemFilter = "active" | "waiting" | "failed" | "all";

/**
 * 一个作业的逐条进度（ADR-047）。
 *
 * ADR-046 把常驻的作业详情整列删掉后，提炼页只剩「本批 X / Y」一个总数，
 * 用户看不到具体哪一篇在跑、哪一篇失败。这里按需展开：只在点了「看逐条」时
 * 拉一次详情，作业还在推进或有条目处于进行中时每 4 秒刷新一次，收起即停。
 */
function ExtractItemsPanel({ jobId, live }: { jobId: string; live: boolean }) {
  const [detail, setDetail] = useState<ImportJobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 默认「全部」：刚展开时最需要看到的是这一单到底卡在哪一篇，而不是一个空的筛选档。
  const [filter, setFilter] = useState<ItemFilter>("all");
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (silent = false) => {
      const result = await getImportJob(jobId);
      if (!aliveRef.current) return;
      if (!result.ok) {
        if (!silent) setError(result.message);
        return;
      }
      setError(null);
      setDetail(result.data);
    },
    [jobId],
  );

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  const hasActiveItem = detail?.items.some((item) => isActiveStage(item.stage)) ?? false;
  const polling = live || hasActiveItem;

  useEffect(() => {
    if (!polling) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, ITEM_POLL_MS);

    return () => window.clearInterval(timer);
  }, [polling, load]);

  const stats = useMemo(() => {
    const empty = { active: 0, waiting: 0, failed: 0, done: 0, total: 0 };
    if (!detail) return empty;

    for (const item of detail.items) {
      empty[itemGroup(item.stage)] += 1;
      empty.total += 1;
    }
    return empty;
  }, [detail]);

  const visible = useMemo(() => {
    const items = detail?.items ?? [];
    if (filter === "all") return items;
    return items.filter((item) => itemGroup(item.stage) === filter);
  }, [detail, filter]);

  const shown = visible.slice(0, ITEM_LIST_LIMIT);

  const filters: Array<{ key: ItemFilter; label: string; count: number }> = [
    { key: "active", label: "进行中", count: stats.active },
    { key: "waiting", label: "未提炼", count: stats.waiting },
    { key: "failed", label: "失败", count: stats.failed },
    { key: "all", label: "全部", count: stats.total },
  ];

  return (
    <div className="import-extract-items">
      <div className="import-extract-items-head">
        <p className="import-extract-items-title">
          <Icon name="file" size={13} />
          逐条进度
          {detail ? (
            <span className="import-extract-items-summary">
              进行中 {stats.active} · 已完成 {stats.done} · 未提炼 {stats.waiting} · 失败{" "}
              {stats.failed}
            </span>
          ) : null}
        </p>
        <button
          className="text-button"
          type="button"
          onClick={() => void load()}
          disabled={!detail && !error}
        >
          <Icon name="refresh" size={12} />
          刷新
        </button>
      </div>

      {error ? (
        <p className="import-extract-items-note is-error" role="alert">
          <Icon name="alert" size={13} />
          逐条状态读取失败：{error}
        </p>
      ) : null}

      {!detail && !error ? (
        <p className="import-extract-items-note">正在读取逐条状态…</p>
      ) : null}

      {detail ? (
        <>
          <div className="import-extract-items-filters" role="group" aria-label="按状态筛选">
            {filters.map((entry) => (
              <button
                key={entry.key}
                className={`import-extract-items-filter${filter === entry.key ? " is-on" : ""}`}
                type="button"
                onClick={() => setFilter(entry.key)}
                aria-pressed={filter === entry.key}
              >
                {entry.label}
                <span>{entry.count}</span>
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <p className="import-extract-items-note">
              {filter === "active"
                ? "现在没有正在处理的条目。后台每 5 秒取一篇，稍等一下或点「刷新」；也可以切到「未提炼」看看还停着哪些。"
                : filter === "failed"
                  ? "没有失败的条目。"
                  : "这一类现在没有条目。"}
            </p>
          ) : (
            <ul className="import-extract-items-list">
              {shown.map((item) => (
                <ItemRow key={item.id} item={item} />
              ))}
            </ul>
          )}

          {visible.length > shown.length ? (
            <p className="import-extract-items-note">
              只列出前 {ITEM_LIST_LIMIT} 条，共 {visible.length} 条；用上面的筛选缩小范围。
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function ItemRow({ item }: { item: ImportItem }) {
  const title = item.filename || "未命名文件";
  const meta = [
    formatDateTime(item.updatedAt),
    item.assetsCreated > 0 ? `产出 ${item.assetsCreated} 条资产` : null,
    item.attempts > 0 ? `尝试 ${item.attempts} 次` : null,
  ].filter((entry): entry is string => Boolean(entry));

  return (
    <li className="import-extract-item">
      <span className={`badge import-item-stage ${itemTones[item.stage]}`}>
        {importStageLabels[item.stage]}
      </span>
      <div className="import-extract-item-main">
        {item.objectId ? (
          <Link className="import-extract-item-name" href={`/workspace/${item.objectId}`}>
            {title}
          </Link>
        ) : (
          <span className="import-extract-item-name">{title}</span>
        )}
        <p className="import-extract-item-meta">{meta.join(" · ")}</p>
        {item.error ? <p className="import-extract-item-error">{item.error}</p> : null}
      </div>
    </li>
  );
}

function ExtractRow({
  job,
  checked,
  onToggle,
  onExtract,
  extracting,
  error,
  itemsOpen,
  onToggleItems,
}: {
  job: ImportJob;
  checked: boolean;
  onToggle: (checked: boolean) => void;
  onExtract: () => void;
  extracting: boolean;
  error: string | null;
  itemsOpen: boolean;
  onToggleItems: () => void;
}) {
  const extractable = canExtractBatch(job);
  const stopReason = job.summary?.stopReason ?? null;
  const batch = job.extractBatch;
  const autoOff = !job.autoExtract;
  // 本批在跑、没跑完，或刚收尾：这一行显示自己的「已完成 / 本批总数」。
  const showBatch = isBatchVisible(job);
  // 有未提炼、但一次都没入队（或这一批一条都没排上）：如实说「等待入队」。
  const waiting = batch === null && job.pendingExtract > 0;

  return (
    <li className={`import-extract-row${checked ? " is-checked" : " is-excluded"}`}>
      <label className="import-extract-check">
        <input
          type="checkbox"
          checked={checked}
          disabled={!extractable}
          onChange={(event) => onToggle(event.target.checked)}
        />
        <span className="sr-only">选择「{jobTitle(job)}」</span>
      </label>

      <div className="import-extract-row-main">
        <p className="import-extract-row-title">
          <span className="import-extract-row-name" title={jobTitle(job)}>
            {jobTitle(job)}
          </span>
          {job.pendingExtract > 0 ? (
            <span className="import-extract-row-pending">未提炼 {job.pendingExtract} 篇</span>
          ) : null}
          {autoOff && job.pendingExtract > 0 ? (
            <span className="import-extract-row-flag">导入时关了自动提炼</span>
          ) : null}
        </p>

        {showBatch && batch ? (
          <div className="import-extract-row-progress">
            <BatchBar total={batch.total} done={batch.done} failed={batch.failed} thin />
            <span className="import-extract-row-progress-copy">
              已完成 <strong>{batch.done}</strong> / 共 {batch.total} 篇
              {batch.failed > 0 ? ` · 失败 ${batch.failed}` : ""}
              {batch.remaining > 0 ? ` · 剩 ${batch.remaining}` : ""}
            </span>
          </div>
        ) : null}

        <p className="import-extract-row-meta">
          <span>创建于 {formatDateTime(job.createdAt)}</span>
          {job.extractCallsUsed > 0 ? <span>本批已用提炼 {job.extractCallsUsed} 次</span> : null}
          {waiting ? <span>等待入队</span> : null}
        </p>

        {stopReason && !showBatch ? (
          <p className="import-extract-row-stop">
            <Icon name="alert" size={13} />
            {stopReason}
          </p>
        ) : null}

        {!extractable && !showBatch ? (
          <p className="import-extract-row-hint">
            这一单还在推进或已取消，暂时不能重新入队；等它停下来再回来。
          </p>
        ) : null}

        {autoOff && extractable ? (
          <p className="import-extract-row-hint">
            导入时关闭了「自动 AI 提炼」，所以后台不会自己提炼。点「开启提炼并入队」会为这个作业打开开关，并把
            {" "}{job.pendingExtract} 篇重新排进队列。
          </p>
        ) : null}

        {error ? (
          <p className="import-form-error" role="alert">
            <Icon name="alert" size={13} />
            {error}
          </p>
        ) : null}
      </div>

      <div className="import-extract-row-side">
        <span className={`badge import-job-status ${jobTones[job.status]}`}>
          {importJobStatusLabels[job.status]}
        </span>
        <div className="import-extract-row-actions">
          {extractable ? (
            <button
              className="text-button"
              type="button"
              onClick={onExtract}
              disabled={extracting}
              title={
                autoOff
                  ? `「${jobTitle(job)}」导入时关掉了自动提炼，点击会打开并重新入队 ${job.pendingExtract} 篇`
                  : `只把「${jobTitle(job)}」的 ${job.pendingExtract} 篇重新入队`
              }
            >
              {extracting ? "入队中…" : autoOff ? "开启提炼并入队" : "提炼这批"}
            </button>
          ) : null}
          <button
            className="text-button"
            type="button"
            onClick={onToggleItems}
            aria-expanded={itemsOpen}
          >
            {itemsOpen ? "收起逐条" : "看逐条"}
          </button>
        </div>
      </div>

      {itemsOpen ? (
        <ExtractItemsPanel jobId={job.id} live={isLiveJobStatus(job.status)} />
      ) : null}
    </li>
  );
}

export interface ImportExtractViewProps {
  phase: ImportPhase;
  phaseMessage: string | null;
  onReload: () => void;

  jobs: readonly ImportJob[];

  budget: ImportBudget | null;
  budgetError: string | null;
  onReloadBudget: () => void;
  canReadSettings: boolean;
  canWriteSettings: boolean;
  onBudgetSaved: (budget: ImportBudget) => void;

  /** 「一键提炼全部 / 提炼选中」的飞行状态。 */
  extracting: boolean;
  bulkError: string | null;
  bulkResult: BulkExtractResult | null;
  /**
   * 页面记下的「本页见过在跑或没跑完」的批次键（`批次id:入队时刻`）。
   * 进度面板只显示这些批次，跑完的那一批也能停在 100% 一屏。
   */
  visibleBatchKeys: ReadonlySet<string>;
  /** `null` = 全部可提炼的作业，由服务端取「本人全部未提炼」的作业。 */
  onExtractAll: (jobIds: string[] | null) => void;

  /** 行内「提炼这批」的飞行状态与 409 文案（按作业 id 记账）。 */
  extractingJobId: string | null;
  jobError: { jobId: string; message: string } | null;
  onExtractJob: (jobId: string) => void;

  /** 跳到「批量导入」分区；作业详情已不在导入分区，这里只负责带人回去加文件。 */
  onGoImport: () => void;
}

export function ImportExtractView({
  phase,
  phaseMessage,
  onReload,
  jobs,
  budget,
  budgetError,
  onReloadBudget,
  canReadSettings,
  canWriteSettings,
  onBudgetSaved,
  extracting,
  bulkError,
  bulkResult,
  visibleBatchKeys,
  onExtractAll,
  extractingJobId,
  jobError,
  onExtractJob,
  onGoImport,
}: ImportExtractViewProps) {
  /** 只记「被取消勾选的作业」：作业列表刷新后，新出现的作业自然落在默认选中状态。 */
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(EMPTY_SELECTION);
  /** 同一时间只展开一个作业的逐条进度，避免整页同时轮询多份详情。 */
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);

  const candidates = useMemo(() => jobs.filter((job) => unrefinedCount(job) > 0), [jobs]);
  const extractable = useMemo(() => candidates.filter(canExtractBatch), [candidates]);

  const selected = extractable.filter((job) => !excluded.has(job.id));
  const selectedItems = selected.reduce((sum, job) => sum + job.pendingExtract, 0);
  const pendingTotal = candidates.reduce((sum, job) => sum + unrefinedCount(job), 0);
  const allSelected = extractable.length > 0 && selected.length === extractable.length;
  const blockedJobs = candidates.length - extractable.length;

  const dailyLimit = budget?.dailyLimit ?? null;
  const dailyUsed = budget?.dailyUsed ?? null;
  /** 今日还能提炼的篇数；`null` 表示不限量或拿不到设置。 */
  const capacity =
    dailyLimit === null || dailyUsed === null || dailyLimit === 0
      ? null
      : Math.max(0, Math.floor((dailyLimit - dailyUsed) / CALLS_PER_ITEM));
  const estimate = selectedItems * CALLS_PER_ITEM;

  /**
   * 进度面板统计的批次：服务端说该显示的都算（在跑 / 没跑完 / 刚收尾），
   * 再加上本页见过它在跑的（长批次收尾时面板不会突然消失）。
   *
   * 计数一律取自服务端字段，所以刷新、切分区回来都还在。
   */
  const batchJobs = useMemo(() => {
    const visible = jobs.filter((job) => {
      const key = extractBatchKey(job);
      return key !== null && (isBatchVisible(job) || visibleBatchKeys.has(key));
    });
    // 还有一批没跑完时，只算没跑完的：别把上一批已经 100% 的篇数并进这一批的分母。
    const unfinished = visible.filter(
      (job) => isLiveJobStatus(job.status) || (job.extractBatch?.remaining ?? 0) > 0,
    );
    return unfinished.length > 0 ? unfinished : visible;
  }, [jobs, visibleBatchKeys]);

  /** 收尾后已经没有可提炼的作业：列表改为展示这一批的收尾行，别让进度面板孤零零挂着。 */
  const listJobs = candidates.length > 0 ? candidates : batchJobs;

  const batchStats = useMemo(() => {
    let total = 0;
    let done = 0;
    let failed = 0;
    let remaining = 0;
    let startedAt = "";

    for (const job of batchJobs) {
      const batch = job.extractBatch;
      if (!batch) continue;
      total += batch.total;
      done += batch.done;
      failed += batch.failed;
      remaining += batch.remaining;
      // 面板上的时刻取最近一次入队：点一次「一键提炼全部」所有作业同时开跑。
      if (batch.startedAt > startedAt) startedAt = batch.startedAt;
    }

    const processed = done + failed;

    return {
      total,
      done,
      failed,
      remaining,
      processed,
      startedAt,
      percent: total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0,
      live: batchJobs.some((job) => isLiveJobStatus(job.status)),
    };
  }, [batchJobs]);

  /** 这一批为什么停下（ADR-047）：按停因数数，取最常见的那一个给下一步。 */
  const batchStops = useMemo(() => {
    const counts = new Map<ImportStopCode, number>();
    for (const job of batchJobs) {
      const code = job.summary?.stopCode;
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }

    let dominant: ImportStopCode | null = null;
    for (const [code, count] of counts) {
      if (dominant === null || count > (counts.get(dominant) ?? 0)) dominant = code;
    }

    // 旧作业的 summary 里没有 stopCode：直接看「自动提炼关着 + 还有未提炼」补判 auto_off，
    // 这样上线前就已经停住的那批也能读到同一句解释（ADR-047）。
    const autoOffJobs = batchJobs.filter(
      (job) => !job.autoExtract && job.pendingExtract > 0,
    ).length;
    if (dominant === null && autoOffJobs > 0) dominant = "auto_off";

    return {
      counts,
      dominant,
      autoOffJobs,
      rawReason: batchJobs.find((job) => job.summary?.stopReason)?.summary?.stopReason ?? null,
    };
  }, [batchJobs]);

  const autoOffSelected = selected.filter((job) => !job.autoExtract).length;
  const continueJobs = batchJobs.filter(canExtractBatch).map((job) => job.id);

  function toggle(jobId: string, checked: boolean) {
    setExcluded((previous) => {
      const next = new Set(previous);
      if (checked) next.delete(jobId);
      else next.add(jobId);
      return next;
    });
  }

  if (phase !== "ready") {
    return <ImportStateNote phase={phase} message={phaseMessage} onReload={onReload} />;
  }

  if (candidates.length === 0 && batchJobs.length === 0) {
    return (
      <section className="panel empty-state import-state">
        <span className="empty-icon">
          <Icon name="check" size={24} />
        </span>
        <div className="empty-copy">
          <strong>没有停在「未提炼」的草稿</strong>
          <p>
            所有已导入的草稿都已经提炼过。新导入的文件如果额度不够而停下来，会出现在这里，
            一键就能把它们全部重新入队。
          </p>
          <button className="btn btn-secondary" type="button" onClick={onGoImport}>
            <Icon name="upload" size={15} />
            去批量导入
          </button>
        </div>
      </section>
    );
  }

  const quota = (() => {
    // 这一批已经收尾：不要再说「正在推进中」，也别再报 0 篇的预估。
    if (candidates.length === 0) {
      return "这一批已经全部收尾，没有停在「未提炼」的草稿；有新导入的草稿停下来时会重新出现在这里。";
    }
    // 这一批正在推进：没有可以「重新入队」的东西，就不要在这里报 0 篇的预估。
    if (extractable.length === 0) {
      return "这批正在推进中，暂时没有可以入队的作业；停下来后如果还有没提炼的，这里会重新给出可入队的篇数。";
    }
    // 一单都没勾：不要报「选中的 0 篇预计约 0 次」。
    if (selected.length === 0) {
      return "还没勾选作业：勾上要提炼的作业，或点上面的「全选」，这里会算出预计的调用次数。";
    }
    if (capacity === null) {
      return `按每篇约 ${CALLS_PER_ITEM} 次调用，选中的 ${selectedItems} 篇预计约 ${estimate} 次；当前每日不限量。`;
    }
    if (capacity === 0) {
      return "今日提炼额度已经用完：现在入队不会立刻推进，要等明天额度重置后才继续；草稿会一直停在未提炼，不会丢。";
    }
    if (capacity >= selectedItems) {
      return `按每篇约 ${CALLS_PER_ITEM} 次调用，选中的 ${selectedItems} 篇预计约 ${estimate} 次，在今日剩余额度（约 ${capacity} 篇）之内。`;
    }
    return `今日预计可提炼约 ${capacity} 篇，其余 ${selectedItems - capacity} 篇会停在未提炼，明天额度重置后再点一次这里即可。`;
  })();

  /**
   * 进度面板的状态文案：进行中 / 全部跑完 / 额度用尽停下 / 其它原因停下。
   * 停下时带一句「为什么」与一个下一步（ADR-047），不再只有「点上面的按钮」。
   */
  const batchState: {
    tone: string;
    icon: "sparkles" | "check" | "alert";
    text: string;
    action: "continue" | "llm" | null;
  } = (() => {
    if (batchStats.live) {
      return {
        tone: "is-live",
        icon: "sparkles",
        text: "后台正在按额度逐条提炼，这里的数字会自动刷新；入队不等于已经提炼完。",
        action: null,
      };
    }
    if (batchStats.remaining === 0) {
      return {
        tone: "is-ok",
        icon: "check",
        text:
          batchStats.failed > 0
            ? `这一批已经跑完，其中 ${batchStats.failed} 篇失败；失败的篇目可以重新拖进「批量导入」再处理一次。`
            : "这一批已经全部提炼完成。",
        action: null,
      };
    }

    const remaining = batchStats.remaining.toLocaleString("zh-CN");

    if (batchStops.dominant === "auto_off") {
      return {
        tone: "is-warn",
        icon: "alert",
        text: `这 ${batchStops.autoOffJobs} 个作业导入时关闭了「自动 AI 提炼」，后台因此没有开始——不是失败，${remaining} 篇草稿都还在。点「继续提炼」会为它们打开这个开关，并把剩下的篇目重新入队。`,
        action: "continue",
      };
    }
    if (batchStops.dominant === "no_model") {
      return {
        tone: "is-warn",
        icon: "alert",
        text: `还没有绑定大模型，提炼不会开始；${remaining} 篇草稿都还在。先去「设置 → 大模型」绑定一个模型，再回来继续。`,
        action: "llm",
      };
    }
    if (batchStops.dominant === "per_batch") {
      return {
        tone: "is-warn",
        icon: "alert",
        text: `这批用完了「本批提炼上限」，剩 ${remaining} 篇停在未提炼。可以直接点「继续提炼」再跑一批，也可以先在「提炼预算」里把本批上限调高。`,
        action: "continue",
      };
    }
    if (batchStops.dominant === "daily" || capacity === 0) {
      return {
        tone: "is-warn",
        icon: "alert",
        text: `今日提炼额度已用完，剩 ${remaining} 篇停在未提炼；草稿不会丢，明天额度重置后点「继续提炼」接着跑。`,
        action: null,
      };
    }

    return {
      tone: "is-warn",
      icon: "alert",
      text: `这一批已停下：剩 ${remaining} 篇停在未提炼。${batchStops.rawReason ?? ""}`,
      action: "continue",
    };
  })();

  /** 主按钮读什么：没有可入队的作业、或一单都没勾时，都不能读成「提炼选中 0 篇」。 */
  const runLabel = extracting
    ? "正在入队…"
    : extractable.length === 0
      ? "暂无可入队的作业"
      : selected.length === 0
        ? "先勾选要提炼的作业"
        : allSelected
          ? `一键提炼全部（${selectedItems.toLocaleString("zh-CN")} 篇）`
          : `提炼选中 ${selectedItems.toLocaleString("zh-CN")} 篇`;

  return (
    <div className="import-extract-view">
      <section className="panel import-extract-hero" aria-labelledby="import-extract-heading">
        <div className="import-extract-hero-head">
          <div>
            <h2 id="import-extract-heading">批量提炼</h2>
            <p>
              把停在「未提炼」的草稿一次全部入队，后台按今日额度逐条推进，无需一单一单点。
            </p>
            <ol className="import-extract-steps">
              <li>
                <strong>1 · 入队</strong>
                选中的作业里所有「未提炼」草稿排进队列，只入队、不在这里跑模型。
              </li>
              <li>
                <strong>2 · 后台逐篇处理</strong>
                每 5 秒取一篇：解析原文 → 转 Markdown → AI 分类 → 提炼并打分，每篇约 4 次模型调用。
              </li>
              <li>
                <strong>3 · 逐篇落地</strong>
                每完成一篇，草稿保留、提炼出的资产进外库；任何一篇的进度都能点「看逐条」查到。
              </li>
              <li>
                <strong>4 · 停下与继续</strong>
                本批 / 每日额度用完会停在「未提炼」，按页面提示点「继续提炼」或明天再来。
              </li>
            </ol>
          </div>
        </div>

        <div className="import-summary-stats import-extract-stats">
          <div className="import-summary-stat is-warn">
            <strong>{pendingTotal.toLocaleString("zh-CN")}</strong>
            <span>待提炼（篇）</span>
          </div>
          <div className="import-summary-stat is-muted">
            <strong>{extractable.length}</strong>
            <span>可提炼作业</span>
          </div>
          <div className="import-summary-stat is-muted">
            <strong>{dailyUsed === null ? "—" : dailyUsed.toLocaleString("zh-CN")}</strong>
            <span>
              今日已用
              {dailyLimit === null ? "" : ` / 上限 ${formatBudgetValue(dailyLimit)}`}
            </span>
          </div>
          <div className="import-summary-stat">
            <strong>{capacity === null ? "不限" : `约 ${capacity}`}</strong>
            <span>今日可提炼（篇）</span>
          </div>
        </div>

        <p className="import-extract-quota">
          <Icon name="sparkles" size={14} />
          <span>{quota}</span>
        </p>

        <div className="import-extract-action">
          {extractable.length === 0 ? (
            <p className="import-extract-selection">
              现在 <strong>0</strong> 个作业可以入队
              {blockedJobs > 0 ? (
                <span className="import-extract-selection-note">
                  其余 {blockedJobs} 个作业还在推进或已取消，停下来后可以继续
                </span>
              ) : null}
            </p>
          ) : selected.length === 0 ? (
            <p className="import-extract-selection">
              还没有勾选作业：在下面勾上要提炼的作业，或点上面的「全选」
            </p>
          ) : (
            <p className="import-extract-selection">
              已选 <strong>{selected.length}</strong> 个作业 ·{" "}
              <strong>{selectedItems.toLocaleString("zh-CN")}</strong> 篇
              {autoOffSelected > 0 ? (
                <span className="import-extract-selection-note">
                  {autoOffSelected} 个作业导入时关了自动提炼，点提炼会一并为它们打开
                </span>
              ) : null}
              {blockedJobs > 0 ? (
                <span className="import-extract-selection-note">
                  另有 {blockedJobs} 个作业还在推进或已取消，暂不能入队
                </span>
              ) : null}
            </p>
          )}
          <button
            className="btn btn-primary import-extract-run"
            type="button"
            onClick={() => onExtractAll(allSelected ? null : selected.map((job) => job.id))}
            disabled={extracting || selected.length === 0}
          >
            {extracting ? (
              <span className="spinner" aria-hidden="true" />
            ) : (
              <Icon name="sparkles" size={16} />
            )}
            {runLabel}
          </button>
        </div>

        <p className="import-extract-footnote">
          入队只表示排上队：worker 按「本批上限 / 每日上限」逐条提炼，超出额度的会停在未提炼，
          草稿不会丢；每篇约 4 次调用，完成后才会转成资产。
        </p>

        {bulkError ? (
          <div className="import-alert" role="alert">
            <Icon name="alert" size={16} />
            <p>{bulkError}</p>
          </div>
        ) : null}

        {bulkResult ? (
          <div className="import-extract-result" role="status">
            <Icon name={bulkResult.queued > 0 ? "check" : "alert"} size={16} />
            <div className="import-extract-result-copy">
              <p>
                {bulkResult.queued > 0 ? (
                  <>
                    已入队 <strong>{bulkResult.queued.toLocaleString("zh-CN")}</strong> 篇（
                    {bulkResult.jobs.filter((entry) => entry.queued > 0).length} 个作业
                    {bulkResult.skipped > 0
                      ? `，跳过 ${bulkResult.skipped.toLocaleString("zh-CN")} 个作业`
                      : ""}
                    ）；后台会按额度推进，这里的计数会自动刷新。
                  </>
                ) : (
                  <>这次没有可以入队的草稿，停下来的作业会在下面逐条说明原因。</>
                )}
              </p>

              {bulkResult.blocked.length > 0 ? (
                <ul className="import-extract-blocked">
                  {bulkResult.blocked.map((entry) => {
                    const job = jobs.find((item) => item.id === entry.id);
                    return (
                      <li key={entry.id}>
                        <strong>{job ? jobTitle(job) : entry.id}</strong>
                        <span>{entry.reason}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {batchJobs.length > 0 && batchStats.total > 0 ? (
        <section className="panel import-batch" aria-labelledby="import-batch-heading">
          <div className="panel-heading">
            <div>
              <h2 id="import-batch-heading">本次提炼进度</h2>
              <p>
                {batchJobs.length} 个作业
                {batchStats.startedAt ? ` · 开始于 ${formatDateTime(batchStats.startedAt)}` : ""}
                {" · "}按本次入队的 {batchStats.total.toLocaleString("zh-CN")} 篇计
              </p>
            </div>
            <span className="import-batch-percent">{batchStats.percent}%</span>
          </div>

          <div className="import-batch-body">
            <p className="import-batch-count">
              已完成 <strong>{batchStats.done.toLocaleString("zh-CN")}</strong> / 共{" "}
              {batchStats.total.toLocaleString("zh-CN")} 篇
            </p>

            <BatchBar
              total={batchStats.total}
              done={batchStats.done}
              failed={batchStats.failed}
            />

            <p className="import-batch-meta">
              <span>
                失败{" "}
                <strong>{batchStats.failed.toLocaleString("zh-CN")}</strong> 篇
              </span>
              <span>
                剩余{" "}
                <strong>{batchStats.remaining.toLocaleString("zh-CN")}</strong> 篇
              </span>
              <span>百分比按「已完成 + 失败 / 本次入队」计算</span>
            </p>

            <p className={`import-batch-state ${batchState.tone}`}>
              <Icon name={batchState.icon} size={14} />
              <span>{batchState.text}</span>
            </p>

            {batchState.action === "continue" && continueJobs.length > 0 ? (
              <div className="import-batch-next">
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => onExtractAll(continueJobs)}
                  disabled={extracting}
                >
                  {extracting ? (
                    <span className="spinner" aria-hidden="true" />
                  ) : (
                    <Icon name="refresh" size={15} />
                  )}
                  继续提炼 {batchStats.remaining.toLocaleString("zh-CN")} 篇
                </button>
                <span>只把还没提炼的篇目重新排进队列，已经完成的不会重跑。</span>
              </div>
            ) : batchState.action === "llm" ? (
              <div className="import-batch-next">
                <Link className="btn btn-secondary" href="/admin/llm">
                  <Icon name="settings" size={15} />
                  去设置 → 大模型
                </Link>
                <span>绑定模型后回到这里点「继续提炼」即可。</span>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {canReadSettings && budget ? (
        <ImportBudgetCard budget={budget} canWrite={canWriteSettings} onSaved={onBudgetSaved} />
      ) : canReadSettings && budgetError ? (
        <div className="import-budget is-error" role="status">
          <Icon name="alert" size={15} />
          <p>提炼预算读取失败：{budgetError}</p>
          <button className="text-button" type="button" onClick={onReloadBudget}>
            <Icon name="refresh" size={13} />
            重新读取
          </button>
        </div>
      ) : null}

      <section className="panel import-extract-list" aria-labelledby="import-extract-jobs-heading">
        <div className="panel-heading">
          <div>
            <h2 id="import-extract-jobs-heading">作业</h2>
            <p>
              {candidates.length > 0
                ? "默认全选所有还有未提炼的作业；取消勾选可以只提炼其中几单。"
                : "这一批已经收尾，没有再停在未提炼的作业；失败的篇目可以重新拖进「批量导入」再处理一次。"}
            </p>
          </div>
          {candidates.length > 0 ? (
            <button
              className="text-button"
              type="button"
              onClick={() => setExcluded(allSelected ? new Set(extractable.map((job) => job.id)) : EMPTY_SELECTION)}
              disabled={extractable.length === 0}
            >
              {allSelected ? "全不选" : "全选"}
            </button>
          ) : null}
        </div>

        <ul className="import-extract-rows" aria-label="待提炼作业">
          {listJobs.map((job) => (
            <ExtractRow
              key={job.id}
              job={job}
              checked={!excluded.has(job.id) && canExtractBatch(job)}
              onToggle={(checked) => toggle(job.id, checked)}
              onExtract={() => onExtractJob(job.id)}
              extracting={extractingJobId === job.id}
              error={jobError && jobError.jobId === job.id ? jobError.message : null}
              itemsOpen={expandedJobId === job.id}
              onToggleItems={() =>
                setExpandedJobId((previous) => (previous === job.id ? null : job.id))
              }
            />
          ))}
        </ul>

        <div className="import-extract-list-foot">
          <span>
            共 {listJobs.length} 个作业 · {pendingTotal.toLocaleString("zh-CN")} 篇未提炼
          </span>
          <button
            className="text-button"
            type="button"
            onClick={onGoImport}
          >
            导入新文件
            <Icon name="arrow-right" size={12} />
          </button>
        </div>
      </section>
    </div>
  );
}
