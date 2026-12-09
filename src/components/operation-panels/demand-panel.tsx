"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import { callJson } from "@/lib/api-fetch";
import { formatDateTime } from "@/lib/content-format";
import {
  DEMAND_CHANNEL_LABEL,
  DEMAND_STATUS_LABEL,
} from "@/lib/demand-topic";
import { KEYWORD_CLOUD_REFRESH_COOLDOWN_MS } from "@/lib/keyword-cloud";
import type { DemandPanelData } from "@/lib/operation-panel-data";
import { RADAR_PLATFORM_LABEL } from "@/lib/radar";

import { DemandCollectButton, DemandReviewButtons, DemandTopicForm } from "../demand-topic-controls";
import { KeywordCloud } from "../keyword-cloud";
import { RadarCandidateActions, RadarSettingsControls } from "../radar-controls";

interface RuleProps {
  data: DemandPanelData;
  canWrite: boolean;
  onChanged: () => void;
}

function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="og-drawer-desc">{children}</p>;
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="empty-state">
      <div className="empty-copy">
        <strong>{title}</strong>
        <p>{hint}</p>
      </div>
    </div>
  );
}

/** 待审核：完整列出全部待审题目，通过 / 拒绝后就地刷新。 */
export function DemandPendingSection({ data, canWrite, onChanged }: RuleProps) {
  const rows = data.queue.items.filter((item) => item.status === "pending");
  return (
    <div className="og-panel-table">
      <PanelNote>
        共 {rows.length} 条待审核。通过或拒绝都会写入审核人与时间；没审之前不当成确定需求。
      </PanelNote>
      {rows.length === 0 ? (
        <Empty
          title="没有待审核的题目"
          hint="自己补一条，或等每天的收集任务；新题目都会先出现在这里。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">题目</th>
                <th scope="col">来源</th>
                <th scope="col">收集时间</th>
                <th scope="col">状态</th>
                {canWrite ? <th scope="col">操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.topicText}
                    {item.sourceUrl ? (
                      <>
                        {" "}
                        <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                          公开链接
                        </a>
                      </>
                    ) : null}
                  </td>
                  <td>{DEMAND_CHANNEL_LABEL[item.channel]}</td>
                  <td>
                    <time dateTime={item.collectedAt}>{formatDateTime(item.collectedAt)}</time>
                  </td>
                  <td>{DEMAND_STATUS_LABEL[item.status]}</td>
                  {canWrite ? (
                    <td>
                      <DemandReviewButtons id={item.id} onChanged={onChanged} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!canWrite ? (
        <p className="og-drawer-empty">
          当前账号只能看，不能审核；需要「修改系统设置」权限。
        </p>
      ) : null}
    </div>
  );
}

/** 审核记录：已通过 / 已拒绝的题目与时间、操作人；没有记录时给明确引导。 */
export function DemandHistorySection({ data, canWrite, onChanged }: RuleProps) {
  const [filter, setFilter] = useState<"all" | "approved" | "rejected">("all");
  const rows = data.queue.items.filter(
    (item) =>
      item.status !== "pending" &&
      (filter === "all" || item.status === filter),
  );
  const counts = data.queue.counts;

  return (
    <div className="og-panel-table">
      <PanelNote>
        已通过 {counts.approved} 条、已拒绝 {counts.rejected} 条。审核人和时间来自需求主题库；
        这里的记录只读，改状态仍回待审核处理。
      </PanelNote>
      <div className="og-panel-toolbar" role="group" aria-label="审核记录筛选">
        {(
          [
            ["all", `全部（${counts.approved + counts.rejected}）`],
            ["approved", `已通过（${counts.approved}）`],
            ["rejected", `已拒绝（${counts.rejected}）`],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`og-panel-filter${filter === value ? " is-active" : ""}`}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {counts.approved + counts.rejected === 0 ? (
        <Empty
          title="还没有审核记录"
          hint="到「待审核」里通过或拒绝一条，这里会留下状态、审核人和时间。"
        />
      ) : rows.length === 0 ? (
        <Empty title="当前筛选下没有记录" hint="切换上面的筛选项查看其它状态。" />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">题目</th>
                <th scope="col">来源</th>
                <th scope="col">结果</th>
                <th scope="col">审核时间</th>
                <th scope="col">审核人</th>
                <th scope="col">去向</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td>{item.topicText}</td>
                  <td>{DEMAND_CHANNEL_LABEL[item.channel]}</td>
                  <td>{DEMAND_STATUS_LABEL[item.status]}</td>
                  <td>
                    {item.reviewedAt ? (
                      <time dateTime={item.reviewedAt}>{formatDateTime(item.reviewedAt)}</time>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>{item.reviewedBy ?? "—"}</td>
                  <td>
                    {item.status === "approved" ? (
                      canWrite ? (
                        <Link className="text-button" href="/admin/generated-packs#pack-approved">
                          去生成知识包
                        </Link>
                      ) : (
                        "已通过"
                      )
                    ) : (
                      "已拒绝"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button type="button" className="og-panel-refresh" onClick={onChanged}>
        刷新记录
      </button>
    </div>
  );
}

/** 待审候选：完整候选列表 + 通过生成待审核需求 / 忽略。 */
export function RadarCandidatesSection({ data, canWrite, onChanged }: RuleProps) {
  const rows = data.radar.candidates;
  return (
    <div className="og-panel-table">
      <PanelNote>
        待审核候选 {data.radar.counts.pending} 条，已进需求 {data.radar.counts.promoted} 条。
        通过只生成一条待审核需求，不自动通过、不自动装配。
      </PanelNote>
      {rows.length === 0 ? (
        <Empty
          title="没有待审核的选题候选"
          hint="打开雷达后等每日采集，或在「关键词设置」里调整关键词后立即采集。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">候选</th>
                <th scope="col">来源</th>
                <th scope="col">列表信号</th>
                <th scope="col">首见时间</th>
                {canWrite ? <th scope="col">操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const signalText = Object.entries(item.signals)
                  .map(([key, value]) => `${key} ${value}`)
                  .join(" · ");
                return (
                  <tr key={item.id}>
                    <td>
                      <a href={item.url} target="_blank" rel="noreferrer">
                        {item.title}
                      </a>
                      {item.summary && item.summary !== item.title ? (
                        <p className="admin-action-note">{item.summary}</p>
                      ) : null}
                    </td>
                    <td>{RADAR_PLATFORM_LABEL[item.platform]}</td>
                    <td>{signalText || "—"}</td>
                    <td>
                      <time dateTime={item.firstSeenAt}>{formatDateTime(item.firstSeenAt)}</time>
                    </td>
                    {canWrite ? (
                      <td>
                        <RadarCandidateActions id={item.id} onChanged={onChanged} />
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** 关键词设置：可视化增删，复用词云同一个关键词接口。 */
export function RadarKeywordsSection({ data, canWrite, onChanged }: RuleProps) {
  const settings = data.radar.settings;
  const keywords = settings.keywords;
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function mutate(action: "add" | "remove", keyword: string) {
    if (!canWrite || busy) return;
    const text = keyword.trim();
    if (!text) return;
    setBusy(text);
    setMessage(null);
    setError(null);
    const call = await callJson<{ keywords: string[]; changed: boolean; reason: string | null }>(
      "/api/admin/radar/keywords",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, keyword: text }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      call.data.changed
        ? action === "add"
          ? `已加入「${text}」，下一轮抓取会用到。`
          : `已移除「${text}」。`
        : call.data.reason,
    );
    if (action === "add") setInput("");
    onChanged();
  }

  return (
    <div className="og-panel-fill">
      <PanelNote>
        当前 {keywords.length} 个词。加词后下一轮选题雷达会按顺序轮换搜索；移除立即生效。
        开关与来源仍在下方，保存后同样即时生效。
      </PanelNote>

      <div className="og-keyword-chips" aria-label="当前雷达关键词">
        {keywords.length === 0 ? (
          <span className="og-drawer-empty">还没有关键词，雷达会退回公开首页 / 热点 feed。</span>
        ) : (
          keywords.map((word) => (
            <span className="og-keyword-chip" key={word}>
              {word}
              {canWrite ? (
                <button
                  type="button"
                  className="og-keyword-remove"
                  aria-label={`移除关键词 ${word}`}
                  disabled={busy !== null}
                  onClick={() => void mutate("remove", word)}
                >
                  ×
                </button>
              ) : null}
            </span>
          ))
        )}
      </div>

      {canWrite ? (
        <form
          className="og-keyword-form"
          onSubmit={(event) => {
            event.preventDefault();
            void mutate("add", input);
          }}
        >
          <input
            className="text-input"
            value={input}
            maxLength={40}
            placeholder="加一个关键词，例如：简历"
            onChange={(event) => setInput(event.target.value)}
          />
          <button className="btn btn-primary" type="submit" disabled={busy !== null || !input.trim()}>
            {busy === input.trim() && input.trim() ? "处理中…" : "加入关键词"}
          </button>
        </form>
      ) : (
        <p className="og-drawer-empty">当前账号只能看，不能改关键词。</p>
      )}

      {message ? <p className="og-drawer-notice">{message}</p> : null}
      {error ? (
        <p className="og-drawer-empty is-error" role="alert">
          {error}
        </p>
      ) : null}

      <RadarSettingsControls settings={settings} onChanged={onChanged} />
    </div>
  );
}

/** 领域词云：复用列表页的同一个词云组件，点词加 / 取消关键词。 */
export function KeywordCloudSection({ data, canWrite, onChanged }: RuleProps) {
  return (
    <div className="og-panel-fill">
      <KeywordCloud view={data.keywordCloud} canWrite={canWrite} onChanged={onChanged} />
    </div>
  );
}

interface KeywordRefreshResult {
  status: "ok" | "skipped" | "stale" | "failed";
  reason: string | null;
  wordCount: number;
}

/** 刷新快照：显示上一份快照与手动刷新结果，刷新后即时更新。 */
export function KeywordRefreshSection({ data, canWrite, onChanged }: RuleProps) {
  const view = data.keywordCloud;
  const snapshot = view.snapshot;
  const [cooldownMs, setCooldownMs] = useState(view.cooldownRemainingMs);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownMs <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownMs((current) => Math.max(0, current - 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownMs]);

  async function refresh() {
    if (!canWrite || busy || cooldownMs > 0) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    const call = await callJson<KeywordRefreshResult>("/api/admin/keyword-cloud", {
      method: "POST",
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setCooldownMs(KEYWORD_CLOUD_REFRESH_COOLDOWN_MS);
    setMessage(
      call.data.status === "ok"
        ? `词云已更新：${call.data.wordCount} 个词。`
        : call.data.reason ?? "这次没有生成新的词云。",
    );
    onChanged();
  }

  return (
    <div className="og-panel-table">
      <PanelNote>
        词云每天自动生成一次；手动刷新只读本地已采集的数据，不访问外部页面。
        5 分钟内只能刷新一次，失败不会写假快照。
      </PanelNote>

      <section className="og-stat-grid" aria-label="词云快照状态">
        <div className="og-stat">
          <strong>{snapshot ? snapshot.date : "—"}</strong>
          <span>快照日期</span>
        </div>
        <div className="og-stat">
          <strong>{snapshot ? snapshot.words.length : 0}</strong>
          <span>词数</span>
        </div>
        <div className="og-stat">
          <strong>{snapshot ? (snapshot.stale ? "沿用上一份" : snapshot.trigger === "manual" ? "手动" : "自动") : "还没有"}</strong>
          <span>来源 / 状态</span>
        </div>
        <div className="og-stat">
          <strong>{snapshot ? formatDateTime(snapshot.generatedAt) : "—"}</strong>
          <span>生成时间</span>
        </div>
      </section>

      {snapshot ? (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">词</th>
                <th scope="col">分类</th>
                <th scope="col">权重</th>
                <th scope="col">来源条数</th>
                <th scope="col">最近出现</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.words.slice(0, 20).map((word) => (
                <tr key={word.normalized}>
                  <td>{word.word}</td>
                  <td>{word.categoryLabel}</td>
                  <td>{word.weight.toFixed(2)}</td>
                  <td>{word.sourceCount}</td>
                  <td>{word.lastSeenAt ? formatDateTime(word.lastSeenAt) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty
          title="还没有词云快照"
          hint="等运营循环采集 AIHOT / 雷达 / 需求后自动生成；也可以现在手动刷新一次。"
        />
      )}

      <div className="og-panel-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!canWrite || busy || cooldownMs > 0}
          onClick={() => void refresh()}
        >
          {busy ? "生成中…" : "立即刷新快照"}
        </button>
        <span className="field-note">
          {cooldownMs > 0
            ? `刷新冷却 ${Math.ceil(cooldownMs / 1000)} 秒`
            : canWrite
              ? "现在可以刷新"
              : "当前账号只能看"}
        </span>
      </div>
      {message ? <p className="og-drawer-notice">{message}</p> : null}
      {error ? (
        <p className="og-drawer-empty is-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** 每日收集：显示自动收集时间、上次结果，并可立即收集。 */
export function DemandCollectSection({ data, canWrite, onChanged }: RuleProps) {
  const collect = data.collect;
  return (
    <div className="og-panel-table">
      <PanelNote>
        {collect.autoOn
          ? `每天 ${collect.trigger} 之后自动收一次。`
          : "自动收集已关闭。"}
        上次：{collect.lastRun ?? "还没有"}。
        {collect.reportText ? ` 最近结果：${collect.reportText}` : ""}
      </PanelNote>
      <details className="admin-details">
        <summary>来源与密钥说明</summary>
        <p>
          密钥是开放平台发给应用的，不是你的抖音或 X 登录密码，也不会用你的个人账号去抓。
          快手、小红书、B 站、混帝网这一轮没有合规入口，先不收。
        </p>
      </details>
      <section className="og-stat-grid" aria-label="收集状态">
        <div className="og-stat">
          <strong>{collect.autoOn ? "开启" : "关闭"}</strong>
          <span>自动收集</span>
        </div>
        <div className="og-stat">
          <strong>{collect.trigger}</strong>
          <span>每日触发时间</span>
        </div>
        <div className="og-stat">
          <strong>{collect.lastRun ?? "还没有"}</strong>
          <span>上次运行</span>
        </div>
        <div className="og-stat">
          <strong>{data.queue.counts.pending}</strong>
          <span>当前待审核</span>
        </div>
      </section>
      {canWrite ? (
        <DemandCollectButton onChanged={onChanged} />
      ) : (
        <p className="og-drawer-empty">当前账号只能看，不能收集或审核。</p>
      )}
    </div>
  );
}

/** 自己补一条：复用列表页同一个表单，提交后待审核列表即时更新。 */
export function DemandManualSection({ data, canWrite, onChanged }: RuleProps) {
  if (!canWrite) {
    return (
      <div className="og-panel-table">
        <PanelNote>当前账号只能看。自己补一条需要「修改系统设置」权限。</PanelNote>
        <Empty
          title="没有补录权限"
          hint="请联系管理员授予修改系统设置权限后，再来补一条题目。"
        />
      </div>
    );
  }
  return (
    <div className="og-panel-fill">
      <PanelNote>
        只写题目和可选的公开链接。不要写评论者姓名、账号或头像，系统会拒绝。
        提交后进入待审核，当前待审核 {data.queue.counts.pending} 条。
      </PanelNote>
      <DemandTopicForm onChanged={onChanged} />
    </div>
  );
}
