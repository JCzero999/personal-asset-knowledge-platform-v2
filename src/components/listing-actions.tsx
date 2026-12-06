"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import {
  LISTING_STATE_LABEL,
  formatFen,
  yuanToFen,
  type CommerceListingView,
} from "@/lib/commerce";

/**
 * 生成知识包详情页的闲鱼上架区。
 *
 * 上架只走闲管家官方接口；没配全时后端记 skipped 并回传缺哪几项。
 * 已上架时给出稳定的交付链接，由管家侧的自动发货消息发送。
 */
export function ListingActions({
  packId,
  listings,
}: {
  packId: string;
  listings: CommerceListingView[];
}) {
  const router = useRouter();
  const [price, setPrice] = useState("8.00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function submit() {
    if (busy) return;
    const priceFen = yuanToFen(price);
    if (priceFen === null) {
      setError("价格写成 8 或 8.00 这样的数字，最多两位小数。");
      return;
    }
    setBusy(true);
    setError(null);
    const call = await callJson<CommerceListingView>(`/api/admin/generated-packs/${packId}/list`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ priceFen }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    router.refresh();
  }

  async function copy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("复制失败，请手动选中链接复制。");
    }
  }

  const active = listings.find((item) => item.state === "listed");
  const canList = !active && !listings.some((item) => item.state === "creating");

  return (
    <section className="panel" aria-labelledby="xianyu-listing-heading">
      <div className="panel-heading">
        <div>
          <h2 id="xianyu-listing-heading">上架到闲鱼</h2>
          <p>
            只调用闲管家开放平台的官方接口，不抓网页、不用个人 Cookie。
            官方没有无物流的自动发货接口，所以发货由管家侧的自动发货消息发送下面的下载链接。
          </p>
        </div>
      </div>

      {canList ? (
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">价格（元）</span>
            <input
              className="text-input"
              inputMode="decimal"
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              placeholder="8.00"
            />
          </label>
          <div className="panel-actions">
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void submit()}>
              {busy ? "上架中…" : "上架到闲鱼"}
            </button>
          </div>
        </div>
      ) : (
        <p>这份知识包已经在上架或已上架。要再开一条，请先处理已有记录。</p>
      )}

      {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}

      {listings.length > 0 ? (
        <ul>
          {listings.map((item) => (
            <li key={item.id}>
              <strong>{LISTING_STATE_LABEL[item.state]}</strong> · {formatFen(item.priceFen)}
              {item.externalProductId ? <> · 商品编号 <code className="admin-sub">{item.externalProductId}</code></> : null}
              {item.lastError ? <> · {item.lastError}</> : null}
              {item.state === "listed" || item.state === "delisted" ? (
                <>
                  {" "}
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => void copy(item.deliveryUrl, item.id)}
                  >
                    {copied === item.id ? "已复制" : "复制交付链接"}
                  </button>
                  <br />
                  <code className="admin-sub">{item.deliveryUrl}</code>
                  <br />
                  <span className="admin-action-note">
                    把这条链接填进闲管家的自动发货消息。买家付款后拿到链接即可下载，正文带「生成内容」标记。
                    买家必须能打开这个地址；本机 localhost 只适合自己测试，正式卖需要公网地址或本机桥接。
                  </span>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
