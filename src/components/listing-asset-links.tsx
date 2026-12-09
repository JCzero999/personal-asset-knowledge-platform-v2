"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import { formatFen } from "@/lib/commerce";
import type { ListingAssetRow } from "@/modules/delivery";

interface AssetOption {
  id: string;
  title: string;
  category: string | null;
  library: string;
  valueLevel: string | null;
}

/**
 * 商品 ↔ 资产关联（ADR-097）。
 *
 * 只调两条 admin 接口：搜资产复用现有 `/api/objects`，关联写
 * `/api/admin/listing-assets`。不新建商品表单，不改订单与收入。
 */
export function ListingAssetLinks({
  rows,
  canWrite,
  onSaleReason,
  orderWindow,
  onChanged,
}: {
  rows: readonly ListingAssetRow[];
  canWrite: boolean;
  onSaleReason: string | null;
  orderWindow: string;
  /** 抽屉里传入：关联 / 解除 / 登记成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [linkingItemId, setLinkingItemId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [assets, setAssets] = useState<AssetOption[]>([]);
  const [selected, setSelected] = useState<AssetOption | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [newItemId, setNewItemId] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [registerMessage, setRegisterMessage] = useState<string | null>(null);

  async function register() {
    if (registering) return;
    if (!newItemId.trim() || !newTitle.trim()) {
      setRegisterError("商品 ID 和标题都要填；ID 在闲鱼商品链接里。");
      return;
    }
    setRegistering(true);
    setRegisterError(null);
    setRegisterMessage(null);
    const call = await callJson<{ itemId: string; title: string }>(
      "/api/admin/listing-assets",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "register",
          itemId: newItemId.trim(),
          title: newTitle.trim(),
        }),
      },
    );
    setRegistering(false);
    if (!call.ok) {
      setRegisterError(call.message);
      return;
    }
    setRegisterMessage(`已登记「${call.data.title}」，现在可以关联资产。`);
    setNewItemId("");
    setNewTitle("");
    if (onChanged) onChanged();
    else router.refresh();
  }

  async function searchAssets(raw: string) {
    const text = raw.trim();
    if (!text) {
      setAssets([]);
      return;
    }
    setSearching(true);
    setError(null);
    const call = await callJson<AssetOption[]>(
      `/api/objects?type=asset&q=${encodeURIComponent(text)}&limit=20&sort=updated`,
    );
    setSearching(false);
    if (!call.ok) {
      setAssets([]);
      setError(call.message);
      return;
    }
    setAssets(call.data);
  }

  function openLink(row: ListingAssetRow) {
    setLinkingItemId(row.xianyuItemId);
    setSelected(null);
    setQuery(row.title);
    setError(null);
    setMessage(null);
    void searchAssets(row.title);
  }

  function closeLink() {
    setLinkingItemId(null);
    setSelected(null);
    setQuery("");
    setAssets([]);
    setError(null);
  }

  async function link(row: ListingAssetRow) {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<{ linked: boolean }>("/api/admin/listing-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "link",
        itemId: row.xianyuItemId,
        title: row.title,
        assetId: selected.id,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(`已把「${row.title}」关联到「${selected.title}」。`);
    closeLink();
    if (onChanged) onChanged();
    else router.refresh();
  }

  async function unlink(row: ListingAssetRow) {
    if (busy) return;
    if (
      !window.confirm(
        `解除「${row.title}」与「${row.assetTitle ?? "当前资产"}」的关联？只清空关联，不删除商品记录。`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<{ unlinked: boolean }>("/api/admin/listing-assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "unlink", itemId: row.xianyuItemId }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage(`已解除「${row.title}」的资产关联。`);
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <>
      <p className="form-hint">
        商品就是资产的延伸，卖的就是资产。这里只记「闲鱼商品 → 资产」一条映射；
        {onSaleReason
          ? `本机工具在售列表暂时读不到（${onSaleReason}），当前只显示订单里出现过的商品和已关联记录。`
          : "在售商品、订单里出现过的商品和已关联记录合并展示。"}
        订单统计口径为{orderWindow}。
      </p>

      {canWrite ? (
        <form
          className="llm-fields"
          onSubmit={(event) => {
            event.preventDefault();
            void register();
          }}
        >
          <label className="field">
            <span className="field-label">商品 ID</span>
            <input
              className="text-input"
              value={newItemId}
              maxLength={80}
              placeholder="闲鱼商品链接里的 id"
              onChange={(event) => setNewItemId(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">商品标题</span>
            <input
              className="text-input"
              value={newTitle}
              maxLength={200}
              placeholder="例如：简历模板"
              onChange={(event) => setNewTitle(event.target.value)}
            />
          </label>
          <div className="llm-actions">
            <button className="text-button" type="submit" disabled={registering}>
              {registering ? "登记中…" : "手动登记商品"}
            </button>
          </div>
          {registerError ? <p className="form-error">{registerError}</p> : null}
          {registerMessage ? <p className="form-hint">{registerMessage}</p> : null}
        </form>
      ) : null}

      {rows.length === 0 ? (
        <div className="empty-state">
          <div className="empty-copy">
            <strong>还没有可关联的商品</strong>
            <p>
              本机工具同步成交订单后，商品会自动出现在这里；在售列表能读到时也会一并列出。
            </p>
          </div>
        </div>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">商品标题</th>
                <th scope="col">关联资产</th>
                <th scope="col">订单数</th>
                <th scope="col">成交额</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <ProductRow
                  key={row.xianyuItemId}
                  row={row}
                  canWrite={canWrite}
                  busy={busy}
                  linking={linkingItemId === row.xianyuItemId}
                  onOpen={() => openLink(row)}
                  onClose={closeLink}
                  onUnlink={() => void unlink(row)}
                  query={query}
                  onQueryChange={setQuery}
                  onSearch={() => void searchAssets(query)}
                  searching={searching}
                  assets={assets}
                  selected={selected}
                  onSelect={setSelected}
                  onConfirm={() => void link(row)}
                  error={error}
                  message={message}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function ProductRow({
  row,
  canWrite,
  busy,
  linking,
  onOpen,
  onClose,
  onUnlink,
  query,
  onQueryChange,
  onSearch,
  searching,
  assets,
  selected,
  onSelect,
  onConfirm,
  error,
  message,
}: {
  row: ListingAssetRow;
  canWrite: boolean;
  busy: boolean;
  linking: boolean;
  onOpen: () => void;
  onClose: () => void;
  onUnlink: () => void;
  query: string;
  onQueryChange: (value: string) => void;
  onSearch: () => void;
  searching: boolean;
  assets: AssetOption[];
  selected: AssetOption | null;
  onSelect: (asset: AssetOption) => void;
  onConfirm: () => void;
  error: string | null;
  message: string | null;
}) {
  return (
    <>
      <tr>
        <td>
          {row.title}
          <span className="form-hint">
            {row.onSale ? " · 在售" : ""}
            {row.seenInOrders ? " · 订单出现过" : ""}
            {row.linked ? "" : " · 未关联"}
          </span>
        </td>
        <td>
          {row.assetObjectId ? (
            <>
              {row.assetTitle ?? "资产已删除或不可见"}
              {row.assetCategory ? <span className="form-hint"> · {row.assetCategory}</span> : null}
            </>
          ) : (
            "—"
          )}
        </td>
        <td>{row.orderCount}</td>
        <td>{row.amountFen > 0 ? formatFen(row.amountFen) : "—"}</td>
        <td>
          {canWrite ? (
            row.linked ? (
              <button className="text-button" type="button" disabled={busy} onClick={onUnlink}>
                解除关联
              </button>
            ) : (
              <button className="text-button" type="button" disabled={busy} onClick={onOpen}>
                关联资产
              </button>
            )
          ) : (
            "—"
          )}
        </td>
      </tr>
      {linking ? (
        <tr>
          <td colSpan={5}>
            <form
              className="llm-fields"
              onSubmit={(event) => {
                event.preventDefault();
                onSearch();
              }}
            >
              <label className="field">
                <span className="field-label">搜资产标题</span>
                <input
                  className="text-input"
                  value={query}
                  maxLength={100}
                  placeholder="输入资产标题关键字"
                  onChange={(event) => onQueryChange(event.target.value)}
                />
              </label>
              <div className="llm-actions">
                <button className="text-button" type="submit" disabled={searching}>
                  {searching ? "搜索中…" : "搜索"}
                </button>
                <button className="text-button" type="button" onClick={onClose}>
                  取消
                </button>
              </div>
            </form>

            {assets.length === 0 ? (
              <p className="form-hint">
                {searching ? "正在搜索资产…" : "没有搜到资产，换个标题关键字再试。"}
              </p>
            ) : (
              <div className="llm-fields">
                {assets.map((asset) => (
                  <button
                    key={asset.id}
                    className={selected?.id === asset.id ? "primary-button" : "text-button"}
                    type="button"
                    onClick={() => onSelect(asset)}
                  >
                    {asset.title}
                    {asset.category ? ` · ${asset.category}` : ""}
                    {asset.valueLevel ? ` · ${asset.valueLevel}` : ""}
                  </button>
                ))}
              </div>
            )}

            <div className="llm-actions">
              <button
                className="primary-button"
                type="button"
                disabled={busy || !selected}
                onClick={onConfirm}
              >
                {busy ? "关联中…" : selected ? `关联到「${selected.title}」` : "先选一个资产"}
              </button>
            </div>
            {error ? <p className="form-error">{error}</p> : null}
            {message ? <p className="form-hint">{message}</p> : null}
          </td>
        </tr>
      ) : null}
    </>
  );
}
