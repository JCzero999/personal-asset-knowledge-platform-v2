"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import type { AssetPublishResult, PublishableAsset } from "@/modules/media";

/**
 * 选资产发布：多选资产、选平台、立即或排期。
 *
 * 立即发仍按运营规则执行：`auto` 才交给桥接，`manual` 停在发布前；
 * 排期只写现有 `publishAt`，到点由运营循环按同一套规则发。
 */

const ASSET_LIBRARY_LABEL: Record<PublishableAsset["library"], string> = {
  internal: "内库",
  external: "外库",
};

export function MediaAssetPublishForm({
  initialAssets,
  platforms,
  publishMode,
  onChanged,
}: {
  initialAssets: PublishableAsset[];
  platforms: { id: string; name: string }[];
  publishMode: "manual" | "auto";
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [assets, setAssets] = useState(initialAssets);
  const [search, setSearch] = useState("");
  const [library, setLibrary] = useState<"" | "internal" | "external">("");
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(
    platforms.map((item) => item.id),
  );
  const [timing, setTiming] = useState<"now" | "schedule">("now");
  const [publishAt, setPublishAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function toggleAsset(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  function togglePlatform(id: string) {
    setSelectedPlatforms((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function searchAssets(nextLibrary: "" | "internal" | "external" = library) {
    if (searching) return;
    setSearching(true);
    setError(null);
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (nextLibrary) params.set("library", nextLibrary);
    const call = await callJson<{ assets: PublishableAsset[] }>(
      `/api/admin/media/asset-publish?${params.toString()}`,
    );
    setSearching(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setAssets(call.data.assets);
  }

  async function submit() {
    if (busy) return;
    if (selected.length === 0) {
      setError("至少选择一条资产");
      return;
    }
    if (selectedPlatforms.length === 0) {
      setError("至少选择一个目标平台");
      return;
    }
    if (timing === "schedule" && !publishAt) {
      setError("排期发布要填发布时间");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<AssetPublishResult>("/api/admin/media/asset-publish", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        assetIds: selected,
        platforms: selectedPlatforms,
        timing,
        publishAt:
          timing === "schedule" ? new Date(publishAt).toISOString() : undefined,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    const result = call.data;
    if (result.timing === "schedule") {
      setMessage(
        `已提交 ${result.total} 条资产，各建一期并排期。到点按运营规则发布；同一平台仍受每日上限约束。`,
      );
    } else {
      setMessage(
        `已提交 ${result.total} 条资产：发布成功 ${result.published}，等你点 ${result.manual}，失败 ${result.failed}。`,
      );
    }
    const problems = result.items.filter(
      (item) => item.status === "failed" && item.reason,
    );
    if (problems.length > 0) {
      setError(
        problems
          .slice(0, 3)
          .map((item) => `${item.assetTitle}：${item.reason}`)
          .join("；"),
      );
    }
    setSelected([]);
    router.refresh();
    onChanged?.();
  }

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="panel-heading">
        <div>
          <h2>选资产发布</h2>
          <p>
            勾选一条或多条资产，选择平台与时机。每条资产各出一期、各发一篇，
            不合并；多选几条就是批量各自发布。
            {publishMode === "manual"
              ? "当前是「平台准备，你点发布」：立即发也只准备文案，最后一下仍由你点。"
              : "当前是自动发布：立即发会交给本机桥接，失败或没图会退回等你点。"}
          </p>
        </div>
      </div>

      <div className="llm-fields">
        <label className="field">
          <span className="field-label">搜索资产</span>
          <input
            className="text-input"
            value={search}
            maxLength={100}
            placeholder="标题或描述关键字"
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void searchAssets();
              }
            }}
          />
        </label>
        <label className="field">
          <span className="field-label">库别</span>
          <select
            className="text-input"
            value={library}
            onChange={(event) => {
              const next = event.target.value as "" | "internal" | "external";
              setLibrary(next);
              void searchAssets(next);
            }}
          >
            <option value="">内外库都看</option>
            <option value="external">只看外库</option>
            <option value="internal">只看内库</option>
          </select>
        </label>
        <div className="llm-actions">
          <button
            className="text-button"
            type="button"
            disabled={searching}
            onClick={() => void searchAssets()}
          >
            {searching ? "查找中…" : "查找"}
          </button>
          <span className="form-hint">当前显示 {assets.length} 条</span>
        </div>
      </div>

      {assets.length === 0 ? (
        <p className="form-hint">没有匹配的资产。换个关键字，或先去资产工作台建一条。</p>
      ) : (
        <ul className="form-hint" aria-label="可发布资产">
          {assets.map((asset) => (
            <li key={asset.id}>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={selected.includes(asset.id)}
                  onChange={() => toggleAsset(asset.id)}
                />
                <span>
                  {asset.title} · {ASSET_LIBRARY_LABEL[asset.library]}
                  {asset.description ? ` · ${asset.description.slice(0, 40)}` : ""}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      <div className="llm-fields">
        <span className="field-label">目标平台（每个平台各生成一份文案）</span>
        {platforms.map((platform) => (
          <label className="check-row" key={platform.id}>
            <input
              type="checkbox"
              checked={selectedPlatforms.includes(platform.id)}
              onChange={() => togglePlatform(platform.id)}
            />
            <span>{platform.name}</span>
          </label>
        ))}
      </div>

      <div className="llm-fields">
        <label className="check-row">
          <input
            type="radio"
            name="asset-publish-timing"
            checked={timing === "now"}
            onChange={() => setTiming("now")}
          />
          <span>立即发（按运营规则）</span>
        </label>
        <label className="check-row">
          <input
            type="radio"
            name="asset-publish-timing"
            checked={timing === "schedule"}
            onChange={() => setTiming("schedule")}
          />
          <span>排期</span>
        </label>
        {timing === "schedule" ? (
          <label className="field">
            <span className="field-label">发布时间</span>
            <input
              className="text-input"
              type="datetime-local"
              value={publishAt}
              onChange={(event) => setPublishAt(event.target.value)}
            />
          </label>
        ) : null}
      </div>

      <div className="llm-actions">
        <button className="primary-button" type="submit" disabled={busy}>
          {busy ? "提交中…" : `提交 ${selected.length} 条资产`}
        </button>
        {error ? <p className="form-error">{error}</p> : null}
        {message ? <p className="form-hint">{message}</p> : null}
      </div>
    </form>
  );
}
