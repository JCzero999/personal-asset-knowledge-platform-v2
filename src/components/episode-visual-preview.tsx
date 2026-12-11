"use client";

import { useEffect, useState } from "react";

/**
 * 一期配图的缩略图预览与第三者盲评结论。
 *
 * 数据来自 `/api/admin/media/episodes/<id>/visuals`：只读当前账号自己的期，
 * 缩略图走同目录的图片路由。没有预览记录或盲评没通过时，这里直接说明原因，
 * 发布流程也会被服务端拦住（不能只凭页面显示放行）。
 */

interface PreviewCard {
  kind: string;
  title: string;
  lines: string[];
  closing: string;
  lineCount: number;
  textChars: number;
  width: number;
  height: number;
}

interface PreviewAsset {
  kind: string;
  name: string;
  url: string;
  width: number;
  height: number;
}

interface PreviewReview {
  status: string;
  score: number;
  reviewer: string;
  reason: string;
  gains: string[];
  missing: string[];
}

interface PreviewData {
  episodeId: string;
  status: "ready" | "needs-review" | "needs-source" | "none";
  reason: string | null;
  cards: PreviewCard[];
  review: PreviewReview | null;
  assets: PreviewAsset[];
}

const KIND_LABEL: Record<string, string> = {
  cover: "封面",
  "cover-wechat": "公众号封面",
  viewpoint: "观点卡",
  evidence: "论据卡",
  application: "应用卡",
  summary: "总结卡",
  flow: "流程图（旧）",
  data: "数据卡（旧）",
  quote: "金句卡（旧）",
};

const STATUS_LABEL: Record<PreviewData["status"], string> = {
  ready: "可预览",
  "needs-review": "待复核",
  "needs-source": "缺素材",
  none: "无预览",
};

export function EpisodeVisualPreview({ episodeId }: { episodeId: string }) {
  const [data, setData] = useState<PreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/media/episodes/${encodeURIComponent(episodeId)}/visuals`, {
      headers: { accept: "application/json" },
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as PreviewData;
      })
      .then((payload) => {
        if (!cancelled) setData(payload);
      })
      .catch(() => {
        if (!cancelled) setError("预览读取失败，刷新页面再试。");
      });
    return () => {
      cancelled = true;
    };
  }, [episodeId]);

  if (error) return <p className="form-error">{error}</p>;
  if (!data) return <p className="form-hint">正在读取配图预览…</p>;

  return (
    <section className="episode-visual-preview" aria-label="配图预览">
      <div className="episode-visual-head">
        <h3>配图预览</h3>
        <span className={`visual-status visual-status--${data.status}`}>
          {STATUS_LABEL[data.status]}
        </span>
      </div>
      {data.reason ? <p className="form-hint">{data.reason}</p> : null}
      {data.review ? (
        <div className="visual-review">
          <p>
            第三者盲评 {data.review.score}/100 ·{" "}
            {data.review.status === "passed" ? "通过" : "未通过"} ·{" "}
            {data.review.reviewer === "llm" ? "模型复核" : "规则复核"}
          </p>
          {data.review.gains.length > 0 ? (
            <p className="form-hint">读完能得到：{data.review.gains.join("；")}</p>
          ) : null}
          {data.review.missing.length > 0 ? (
            <p className="form-error">缺什么：{data.review.missing.join("；")}</p>
          ) : null}
        </div>
      ) : null}
      {data.assets.length > 0 ? (
        <div className="visual-card-grid">
          {data.assets.map((asset) => {
            const card = data.cards.find((item) => item.kind === asset.kind);
            return (
              <figure className="visual-card" key={asset.name}>
                {/* 配图是本地生成的固定尺寸 PNG，不走 next/image 的动态优化。 */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={asset.url}
                  alt={card ? `${KIND_LABEL[asset.kind] ?? asset.kind}：${card.title}` : asset.name}
                  width={asset.width}
                  height={asset.height}
                  loading="lazy"
                />
                <figcaption>
                  <strong>
                    {KIND_LABEL[asset.kind] ?? asset.kind}
                    {card ? ` · ${card.title}` : ""}
                  </strong>
                  {card ? (
                    <ul>
                      {card.lines.map((line, index) => (
                        <li key={`${asset.name}-${index}`}>{line}</li>
                      ))}
                      <li className="visual-card-closing">{card.closing}</li>
                    </ul>
                  ) : null}
                  <span className="form-hint">
                    {asset.width}×{asset.height}
                    {card ? ` · ${card.textChars} 字` : ""}
                  </span>
                </figcaption>
              </figure>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
