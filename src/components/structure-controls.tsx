"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  STRUCTURE_PLATFORM_LABEL,
  STRUCTURE_SAMPLE_STATUS_LABEL,
  STRUCTURE_SECTION_ROLE_LABEL,
  STRUCTURE_TEMPLATE_ORIGIN_LABEL,
  STRUCTURE_TEMPLATE_STATUS_LABEL,
  STRUCTURE_TEXT_TYPE_LABEL,
  type StructurePlatformId,
} from "@/lib/structures";
import type {
  StructureCollectReport,
  StructureRunPlatformResult,
  StructureRunView,
  StructureSampleView,
  StructureSettingsView,
  StructureTemplateView,
} from "@/modules/structure";

/**
 * 结构模板库的客户端控件（ADR-091）。
 *
 * 只调本项目 JSON 接口；采集走本机桥接，页面不碰平台账号。
 */

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function featureSummary(sample: StructureSampleView): string {
  const features = sample.structure;
  if (!features) return "结构统计不可用";
  const path = `${STRUCTURE_TEXT_TYPE_LABEL[features.openingType]} → ${STRUCTURE_TEXT_TYPE_LABEL[features.endingType]}`;
  return `${path} · ${features.paragraphCount} 段 / 均 ${features.avgParagraphChars} 字 · ${features.imageCount} 图 · ${features.listItemCount} 个清单项`;
}

function skeletonSummary(template: StructureTemplateView): string {
  const skeleton = template.skeleton;
  if (!skeleton) return "骨架不可用";
  const roles = skeleton.sections
    .map((section) => STRUCTURE_SECTION_ROLE_LABEL[section.role])
    .join(" → ");
  return `${STRUCTURE_TEXT_TYPE_LABEL[skeleton.hook.type]} → ${roles} → ${STRUCTURE_TEXT_TYPE_LABEL[skeleton.ending.type]}`;
}

function platformResultsSummary(results: StructureRunPlatformResult[]): string {
  if (results.length === 0) return "没有来源记录";
  return results
    .map((result) => {
      const label = STRUCTURE_PLATFORM_LABEL[result.platform];
      if (result.status === "ok") {
        return `${label} 新增 ${result.inserted} / 读到 ${result.found}`;
      }
      return `${label} ${result.status === "skipped" ? "跳过" : "失败"}${result.rateLimited ? "（限速）" : ""}`;
    })
    .join("；");
}

function runSummary(run: StructureRunView): string {
  return platformResultsSummary(run.results);
}

export function StructureTemplatePanel({
  settings,
  samples,
  templates,
  runs,
  canWrite,
}: {
  settings: StructureSettingsView;
  samples: StructureSampleView[];
  templates: StructureTemplateView[];
  runs: StructureRunView[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [minLikes, setMinLikes] = useState(String(settings.minLikes));
  const [minPlays, setMinPlays] = useState(String(settings.minPlays));
  const [articleUrl, setArticleUrl] = useState("");
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const pendingByPlatform = samples.reduce<Record<string, number>>((acc, sample) => {
    if (sample.status === "pending") acc[sample.platform] = (acc[sample.platform] ?? 0) + 1;
    return acc;
  }, {});

  async function saveSettings() {
    if (!canWrite || busy) return;
    setBusy("settings");
    setError(null);
    setMessage(null);
    const call = await callJson<StructureSettingsView>("/api/admin/structures", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        enabled,
        minLikes: Number(minLikes || 0),
        minPlays: Number(minPlays || 0),
      }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已保存。开关与阈值只影响之后生成的文案，不改已有草稿。");
    router.refresh();
  }

  async function collect() {
    if (!canWrite || busy) return;
    setBusy("collect");
    setError(null);
    setMessage(null);
    const call = await callJson<StructureCollectReport>("/api/admin/structures/collect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(
      `采集完成：新增 ${call.data.inserted} 条，重复 ${call.data.duplicates} 条，过滤 ${call.data.filtered} 条。${platformResultsSummary(call.data.platforms)}`,
    );
    router.refresh();
  }

  async function scrapeArticle() {
    if (!canWrite || busy) return;
    const url = articleUrl.trim();
    if (!url) {
      setError("先粘贴一篇公开公众号文章链接");
      return;
    }
    setBusy("article");
    setError(null);
    setMessage(null);
    const call = await callJson<{
      ok: boolean;
      skipped: boolean;
      reason: string | null;
      sample: StructureSampleView | null;
    }>("/api/admin/structures/article", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (!call.data.ok) {
      setMessage(call.data.reason ?? "这篇没有读到可用结构");
    } else {
      setMessage(
        call.data.sample
          ? `已拆解：${call.data.sample.title}（${featureSummary(call.data.sample)}）`
          : "已拆解这篇公开文章",
      );
      setArticleUrl("");
    }
    router.refresh();
  }

  async function generate(platform: StructurePlatformId) {
    if (!canWrite || busy) return;
    setBusy(`generate:${platform}`);
    setError(null);
    setMessage(null);
    const call = await callJson<{
      status: "ok" | "skipped" | "failed";
      reason: string | null;
      templates: StructureTemplateView[];
      usedSamples: number;
    }>("/api/admin/structures/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ platform }),
    });
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (call.data.status !== "ok") {
      setMessage(call.data.reason ?? "这次没有生成模板");
      return;
    }
    setMessage(
      `已生成 ${call.data.templates.length} 条草稿，使用 ${call.data.usedSamples} 条样本。启用后才会注入文案生成。`,
    );
    router.refresh();
  }

  async function saveName(template: StructureTemplateView) {
    if (!canWrite || busy) return;
    const name = (names[template.id] ?? template.name).trim();
    if (name.length < 2) {
      setError("模板名称至少 2 个字");
      return;
    }
    setBusy(`name:${template.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<StructureTemplateView>(
      `/api/admin/structures/templates/${template.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("模板名称已保存。");
    router.refresh();
  }

  async function setStatus(template: StructureTemplateView, status: "active" | "archived") {
    if (!canWrite || busy) return;
    setBusy(`status:${template.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<StructureTemplateView>(
      `/api/admin/structures/templates/${template.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(status === "active" ? "已启用，之后生成的文案会按它组织结构。" : "已停用。");
    router.refresh();
  }

  async function dismissSample(sample: StructureSampleView) {
    if (!canWrite || busy) return;
    setBusy(`sample:${sample.id}`);
    setError(null);
    setMessage(null);
    const call = await callJson<StructureSampleView>(
      `/api/admin/structures/samples/${sample.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "dismissed" }),
      },
    );
    setBusy(null);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已忽略这条样本，数据保留。");
    router.refresh();
  }

  return (
    <div className="structure-panel">
      <section className="panel" aria-label="结构模板开关">
        <div className="panel-heading">
          <div>
            <h2>开关与信号阈值</h2>
            <p>
              默认开启，但没有启用中的模板时等于不启用。阈值只用于采集时筛选「数据好的」样本；
              留 0 表示取各源列表里信号最高的一批。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">结构模板</span>
            <label className="check-row">
              <input
                type="checkbox"
                checked={enabled}
                disabled={!canWrite}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <span>生成文案时按平台注入 active 模板</span>
            </label>
          </label>
          <label className="field">
            <span className="field-label">最低点赞</span>
            <input
              className="text-input"
              type="number"
              min={0}
              step={1}
              value={minLikes}
              disabled={!canWrite}
              onChange={(event) => setMinLikes(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">最低播放</span>
            <input
              className="text-input"
              type="number"
              min={0}
              step={1}
              value={minPlays}
              disabled={!canWrite}
              onChange={(event) => setMinPlays(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void saveSettings()}
          >
            {busy === "settings" ? "保存中…" : "保存开关与阈值"}
          </button>
        </div>
      </section>

      <section className="panel" aria-label="采集结构样本">
        <div className="panel-heading">
          <div>
            <h2>采集公开样本</h2>
            <p>
              小红书 / 抖音 / B站走公开搜索页，公众号走公开搜索引擎与粘贴公开文章链接。
              每源每轮最多 3 条，同源 60 秒内只跑一次、每天最多 3 轮；读不到就记跳过，不伪造。
            </p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">粘贴公众号文章链接</span>
            <input
              className="text-input"
              placeholder="https://mp.weixin.qq.com/s/..."
              value={articleUrl}
              disabled={!canWrite}
              onChange={(event) => setArticleUrl(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button
            className="primary-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void collect()}
          >
            {busy === "collect" ? "采集中…" : "立即采集公开样本"}
          </button>
          <button
            className="text-button"
            type="button"
            disabled={!canWrite || busy !== null}
            onClick={() => void scrapeArticle()}
          >
            {busy === "article" ? "拆解中…" : "拆解这篇公众号文章"}
          </button>
        </div>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </section>

      <section className="panel admin-table-panel" aria-label="最近采集记录">
        <div className="panel-heading">
          <div>
            <h2>最近采集记录</h2>
            <p>每轮各来源的结果、新增条数与限速情况；跳过与失败都写原因。</p>
          </div>
        </div>
        {runs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有采集记录</strong>
              <p>先点「立即采集公开样本」，或粘贴一篇公开公众号文章。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">状态</th>
                  <th scope="col">各来源</th>
                  <th scope="col">限速</th>
                  <th scope="col">原因</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>{formatTime(run.startedAt)}</td>
                    <td>{run.status}</td>
                    <td>{runSummary(run)}</td>
                    <td>{run.rateLimited}</td>
                    <td>{run.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel admin-table-panel" aria-label="结构样本">
        <div className="panel-heading">
          <div>
            <h2>结构样本</h2>
            <p>
              只存标题、公开链接、列表信号与结构统计，不存正文、不下载图片、不存作者。
              待归纳的样本会被「生成模板」使用一次。
            </p>
          </div>
        </div>
        {samples.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有样本</strong>
              <p>先采一轮，或粘贴一篇公开公众号文章。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">平台</th>
                  <th scope="col">标题</th>
                  <th scope="col">结构</th>
                  <th scope="col">信号</th>
                  <th scope="col">状态</th>
                  <th scope="col">采集时间</th>
                  {canWrite ? <th scope="col">操作</th> : null}
                </tr>
              </thead>
              <tbody>
                {samples.map((sample) => (
                  <tr key={sample.id}>
                    <td>{STRUCTURE_PLATFORM_LABEL[sample.platform]}</td>
                    <td>
                      <a href={sample.url} target="_blank" rel="noreferrer">
                        {sample.title}
                      </a>
                    </td>
                    <td>{featureSummary(sample)}</td>
                    <td>
                      {Object.entries(sample.signals)
                        .map(([key, value]) => `${key}:${value}`)
                        .join(" / ") || "—"}
                    </td>
                    <td>{STRUCTURE_SAMPLE_STATUS_LABEL[sample.status]}</td>
                    <td>{formatTime(sample.collectedAt)}</td>
                    {canWrite ? (
                      <td>
                        {sample.status === "pending" ? (
                          <button
                            className="text-button"
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void dismissSample(sample)}
                          >
                            忽略
                          </button>
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel admin-table-panel" aria-label="结构模板">
        <div className="panel-heading">
          <div>
            <h2>结构模板</h2>
            <p>
              由模型把待归纳样本总结成平台模板，先进草稿。启用后只作为「组织要求」注入生成，
              不改字数、话题与发布边界。
            </p>
          </div>
        </div>
        <div className="llm-actions structure-generate-row">
          {(Object.keys(STRUCTURE_PLATFORM_LABEL) as StructurePlatformId[]).map((platform) => (
            <button
              className="text-button"
              key={platform}
              type="button"
              disabled={!canWrite || busy !== null || (pendingByPlatform[platform] ?? 0) === 0}
              onClick={() => void generate(platform)}
            >
              {busy === `generate:${platform}` ? "归纳中…" : `用待归纳样本生成${STRUCTURE_PLATFORM_LABEL[platform]}模板`}
              （{pendingByPlatform[platform] ?? 0}）
            </button>
          ))}
        </div>
        {templates.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有模板</strong>
              <p>先攒几篇同平台样本，再点上面的「生成模板」。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">平台</th>
                  <th scope="col">名称</th>
                  <th scope="col">骨架</th>
                  <th scope="col">技巧</th>
                  <th scope="col">来源</th>
                  <th scope="col">状态</th>
                  {canWrite ? <th scope="col">操作</th> : null}
                </tr>
              </thead>
              <tbody>
                {templates.map((template) => (
                  <tr key={template.id}>
                    <td>{STRUCTURE_PLATFORM_LABEL[template.platform]}</td>
                    <td>
                      {canWrite ? (
                        <input
                          className="text-input"
                          maxLength={60}
                          value={names[template.id] ?? template.name}
                          onChange={(event) =>
                            setNames((current) => ({
                              ...current,
                              [template.id]: event.target.value,
                            }))
                          }
                        />
                      ) : (
                        template.name
                      )}
                    </td>
                    <td>{skeletonSummary(template)}</td>
                    <td>{template.tricks.join("、") || "—"}</td>
                    <td>
                      {template.sourceSummary ? (
                        <a
                          href={template.sourceSummary.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {template.sourceSummary.sampleTitle || "示例"}
                        </a>
                      ) : (
                        STRUCTURE_TEMPLATE_ORIGIN_LABEL[template.origin]
                      )}
                    </td>
                    <td>{STRUCTURE_TEMPLATE_STATUS_LABEL[template.status]}</td>
                    {canWrite ? (
                      <td>
                        <button
                          className="text-button"
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void saveName(template)}
                        >
                          保存名称
                        </button>{" "}
                        {template.status === "active" ? (
                          <button
                            className="text-button"
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void setStatus(template, "archived")}
                          >
                            停用
                          </button>
                        ) : (
                          <button
                            className="text-button"
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void setStatus(template, "active")}
                          >
                            启用
                          </button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
