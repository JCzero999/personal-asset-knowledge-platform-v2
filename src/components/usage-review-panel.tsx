"use client";

import { useState } from "react";

import { callJson } from "@/lib/api-fetch";
import type { UsageReviewResponse } from "@/lib/usage-review";
import { Icon } from "./icon";

/**
 * 系统页的「资产复核」面板（v2.1 §2）。
 *
 * 规则每天自动跑一次；这里给管理员一个「立即补跑」的入口，并把结果写清楚：
 * 扫了多少、调了几条（升级 / 降级分开）、锁定跳过几条、失败几条，
 * 以及逐条「标题：B → C（原因）」。
 *
 * 按钮只在 `canRun`（settings:write）时为 true，权限判定在服务端，
 * 这里只是不渲染点下去必然 403 的按钮。
 */

const MAX_LISTED = 8;

export interface UsageReviewPanelProps {
  canRun: boolean;
  /** 上次自动复核的本地日期 `YYYY-MM-DD`；null 表示还没有记录。 */
  lastRun: string | null;
  autoEnabled: boolean;
  /** 触发时刻，例如 `03:10`。 */
  triggerLabel: string;
}

export function UsageReviewPanel({
  canRun,
  lastRun,
  autoEnabled,
  triggerLabel,
}: UsageReviewPanelProps) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UsageReviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (busy) return;

    setBusy(true);
    setResult(null);
    setError(null);

    const call = await callJson<UsageReviewResponse>("/api/admin/usage-review", {
      method: "POST",
    });

    if (call.ok) {
      setResult(call.data);
    } else {
      setError(call.message);
    }

    setBusy(false);
  }

  const autoCopy = autoEnabled
    ? `每天 ${triggerLabel} 之后自动复核一次。`
    : "自动复核已关闭（USAGE_REVIEW_ENABLED=false）。";

  return (
    <section
      className="panel"
      id="admin-usage-review"
      aria-labelledby="admin-usage-review-heading"
    >
      <div className="panel-heading">
        <div>
          <h2 id="admin-usage-review-heading">资产复核</h2>
          <p>
            {autoCopy} 上次自动复核：{lastRun ?? "还没有记录"}。
          </p>
        </div>
      </div>

      <dl className="admin-kv">
        <div>
          <dt>等级与底线</dt>
          <dd>C / B / A / S 四级，自动降级最低到 C。</dd>
        </div>
        <div>
          <dt>降级条件</dt>
          <dd>超过 90 天未使用，或近 30 天零调用且超过 60 天未使用；一次只降一级。</dd>
        </div>
        <div>
          <dt>节流与锁定</dt>
          <dd>同一资产 24 小时内最多调整一次；手动锁定等级的资产直接跳过。</dd>
        </div>
      </dl>

      {canRun ? (
        <div className="panel-actions">
          <div className="admin-actions">
            <div className="admin-action-buttons">
              <button
                className="btn btn-primary"
                type="button"
                disabled={busy}
                onClick={() => void run()}
              >
                {busy ? (
                  <span className="spinner" aria-hidden="true" />
                ) : (
                  <Icon name="refresh" size={15} />
                )}
                {busy ? "复核中…" : "立即复核"}
              </button>
            </div>

            {error ? (
              <p className="admin-action-note is-error" role="alert">
                <Icon name="alert" size={14} />
                {error}
              </p>
            ) : null}
            {result ? (
              <p className="admin-action-note" role="status">
                <Icon name="check" size={14} />
                已跑完一轮复核。
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {result ? (
        <>
          <dl className="admin-kv">
            <div>
              <dt>扫描</dt>
              <dd>{result.scanned} 条</dd>
            </div>
            <div>
              <dt>调整</dt>
              <dd>
                {result.adjusted} 条（升级 {result.upgraded} / 降级 {result.downgraded}）
              </dd>
            </div>
            <div>
              <dt>锁定跳过</dt>
              <dd>{result.skippedLocked} 条</dd>
            </div>
            <div>
              <dt>失败</dt>
              <dd>{result.failed.length} 条</dd>
            </div>
          </dl>

          {result.items.length > 0 ? (
            <ul className="admin-failure-list">
              {result.items.slice(0, MAX_LISTED).map((item) => (
                <li className="admin-failure" key={item.id}>
                  <span
                    className={`admin-badge is-${item.trigger === "auto_upgrade" ? "ok" : "warn"}`}
                  >
                    {item.trigger === "auto_upgrade" ? "升级" : "降级"}
                  </span>
                  <div>
                    <strong>
                      {item.title}：{item.from} → {item.to}
                    </strong>
                    <p>{item.reason}</p>
                  </div>
                </li>
              ))}
              {result.items.length > MAX_LISTED ? (
                <li className="admin-failure">
                  <span className="admin-badge is-muted">还有</span>
                  <div>
                    <p>另有 {result.items.length - MAX_LISTED} 条调整未列出。</p>
                  </div>
                </li>
              ) : null}
            </ul>
          ) : null}

          {result.failed.length > 0 ? (
            <ul className="admin-failure-list">
              {result.failed.slice(0, MAX_LISTED).map((failure) => (
                <li className="admin-failure" key={failure.id}>
                  <span className="admin-badge is-error">失败</span>
                  <div>
                    <strong>{failure.title}</strong>
                    <p>{failure.message}</p>
                  </div>
                </li>
              ))}
              {result.failed.length > MAX_LISTED ? (
                <li className="admin-failure">
                  <span className="admin-badge is-muted">还有</span>
                  <div>
                    <p>另有 {result.failed.length - MAX_LISTED} 条失败未列出。</p>
                  </div>
                </li>
              ) : null}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
