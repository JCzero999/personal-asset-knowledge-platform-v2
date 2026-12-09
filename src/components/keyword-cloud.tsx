"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import { formatDateTime } from "@/lib/content-format";
import {
  describeKeywordSources,
  keywordCloudFontSize,
  KEYWORD_CLOUD_CATEGORY_LABEL,
  KEYWORD_CLOUD_CATEGORY_ORDER,
  KEYWORD_CLOUD_REFRESH_COOLDOWN_MS,
  type KeywordCloudView,
  type KeywordCloudWordView,
} from "@/lib/keyword-cloud";

/** 词云点选接口的返回形状。 */
interface KeywordMutationResult {
  keywords: string[];
  changed: boolean;
  reason: string | null;
}

/** 手动刷新的返回形状；页面只用到这三项。 */
interface KeywordCloudRefreshResult {
  status: "ok" | "skipped" | "stale" | "failed";
  reason: string | null;
  wordCount: number;
}

function wordTooltip(word: KeywordCloudWordView): string {
  return [
    word.categoryLabel,
    `来源 ${word.sourceCount} 条（${describeKeywordSources(word.sourceStats)}）`,
    `最近 ${formatDateTime(word.lastSeenAt)}`,
  ].join(" · ");
}

/**
 * 需求主题页顶部的领域关键词词云（ADR-106）。
 *
 * 字号随权重、颜色分五类；hover 显示来源条数与最近出现时间；点击加入 /
 * 取消雷达关键词。移动端自动降为两列标签列表。
 */
export function KeywordCloud({
  view,
  canWrite,
  onChanged,
}: {
  view: KeywordCloudView;
  canWrite: boolean;
  /** 抽屉里传入：写操作成功后重读面板数据；列表页不传，仍整页刷新。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [keywords, setKeywords] = useState(view.keywords);
  const [busyWord, setBusyWord] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [cooldownMs, setCooldownMs] = useState(view.cooldownRemainingMs);
  const [hovered, setHovered] = useState<KeywordCloudWordView | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownMs <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownMs((current) => Math.max(0, current - 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownMs]);

  const words = view.snapshot?.words ?? [];
  const addedKeys = useMemo(
    () => new Set(keywords.map((item) => item.normalize("NFKC").toLowerCase())),
    [keywords],
  );
  const isAdded = (word: KeywordCloudWordView) =>
    addedKeys.has(word.word.normalize("NFKC").toLowerCase()) ||
    addedKeys.has(word.normalized);

  async function toggleWord(word: KeywordCloudWordView) {
    if (!canWrite || busyWord) return;
    const added = isAdded(word);
    setBusyWord(word.normalized);
    setMessage(null);
    setError(null);
    const call = await callJson<KeywordMutationResult>("/api/admin/radar/keywords", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: added ? "remove" : "add", keyword: word.word }),
    });
    setBusyWord(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setKeywords(call.data.keywords);
    setMessage(
      call.data.changed
        ? `${added ? "已取消" : "已加入"}「${word.word}」，下一轮抓取会用到`
        : call.data.reason,
    );
    if (onChanged) onChanged();
    else router.refresh();
  }

  async function refreshCloud() {
    if (!canWrite || refreshing || cooldownMs > 0) return;
    setRefreshing(true);
    setMessage(null);
    setError(null);
    const call = await callJson<KeywordCloudRefreshResult>("/api/admin/keyword-cloud", {
      method: "POST",
    });
    setRefreshing(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setCooldownMs(KEYWORD_CLOUD_REFRESH_COOLDOWN_MS);
    if (call.data.status === "ok") {
      setMessage(`词云已更新：${call.data.wordCount} 个词`);
    } else {
      setMessage(call.data.reason ?? "这次没有生成新的词云");
    }
    if (onChanged) onChanged();
    else router.refresh();
  }

  const refreshNote =
    cooldownMs > 0 ? `刷新冷却 ${Math.ceil(cooldownMs / 1000)} 秒` : "5 分钟内只能刷新一次";

  return (
    <div className="keyword-cloud">
      <div className="keyword-cloud-meta">
        <span>
          {view.snapshot
            ? `快照 ${view.snapshot.date} · 生成于 ${formatDateTime(view.snapshot.generatedAt)}`
            : "还没有词云快照"}
        </span>
        <span className="keyword-cloud-legend" aria-label="分类图例">
          {KEYWORD_CLOUD_CATEGORY_ORDER.map((category) => (
            <span className={`keyword-cloud-legend-item kc-cat-${category}`} key={category}>
              {KEYWORD_CLOUD_CATEGORY_LABEL[category]}
            </span>
          ))}
        </span>
      </div>

      {view.snapshot?.stale ? (
        <p className="admin-action-note">
          没有新数据，沿用 {view.snapshot.date} 的词云；等下一次 AIHOT / 雷达采集后可刷新。
        </p>
      ) : null}

      {words.length === 0 ? (
        <div className="empty-state keyword-cloud-empty">
          <div className="empty-copy">
            <strong>还没有词云</strong>
            <p>
              等运营循环每天采集 AIHOT 与雷达后自动生成，也可以点「刷新词云」。
              生成只读本地已采集的数据，不会再访问外部页面。
            </p>
          </div>
        </div>
      ) : (
        <>
          <div
            className="keyword-cloud-words"
            onMouseLeave={() => setHovered(null)}
            aria-label="领域关键词词云"
          >
            {words.map((word) => {
              const added = isAdded(word);
              const style = {
                "--kc-size": keywordCloudFontSize(word.weight),
              } as CSSProperties;
              return (
                <button
                  key={word.normalized}
                  type="button"
                  className={`keyword-cloud-word kc-cat-${word.category}${added ? " is-added" : ""}`}
                  style={style}
                  disabled={!canWrite || busyWord === word.normalized}
                  aria-pressed={added}
                  title={wordTooltip(word)}
                  onMouseEnter={() => setHovered(word)}
                  onFocus={() => setHovered(word)}
                  onBlur={() => setHovered(null)}
                  onClick={() => void toggleWord(word)}
                >
                  {word.word}
                </button>
              );
            })}
          </div>
          <p className="keyword-cloud-hover" aria-live="polite">
            {hovered
              ? `${hovered.word} · ${wordTooltip(hovered)}`
              : "悬停看来源条数与最近出现时间；点击加入雷达关键词，再点取消。"}
          </p>
        </>
      )}

      <div className="panel-actions keyword-cloud-actions">
        <button
          className="btn btn-secondary"
          type="button"
          disabled={!canWrite || refreshing || cooldownMs > 0}
          onClick={() => void refreshCloud()}
        >
          {refreshing ? "生成中…" : "刷新词云"}
        </button>
        <span className="field-note">{refreshNote}</span>
        {message ? <span className="admin-action-note">{message}</span> : null}
        {error ? (
          <span className="admin-action-note is-error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </div>
  );
}
