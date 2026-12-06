"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import { yuanToFen, type RevenueEntryView } from "@/lib/commerce";

/**
 * 记一笔闲鱼收入。只记收入；AI 成本和其他开支这一期不上看板。
 * 关联知识包选填，填了才能把收入算进那份知识包的销售反馈。
 */
export function RevenueEntryForm({
  today,
  listings,
}: {
  today: string;
  listings: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [entryDate, setEntryDate] = useState(today);
  const [amount, setAmount] = useState("8.00");
  const [listingId, setListingId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit() {
    if (busy) return;
    const amountFen = yuanToFen(amount);
    if (amountFen === null || amountFen < 1) {
      setError("金额写成 8 或 8.00 这样的数字。");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<RevenueEntryView>("/api/admin/revenue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        entryDate,
        amountFen,
        listingId: listingId || undefined,
        externalOrderId: orderId.trim() || undefined,
        note: note.trim() || undefined,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已记一笔。");
    setOrderId("");
    setNote("");
    router.refresh();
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
          <h2>记一笔收入</h2>
          <p>只记闲鱼收入。订单号选填，填了可以防重复入账；关联知识包选填，用于销售反馈。</p>
        </div>
      </div>
      <div className="llm-fields">
        <label className="field">
          <span className="field-label">日期</span>
          <input
            className="text-input"
            type="date"
            value={entryDate}
            onChange={(event) => setEntryDate(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">金额（元）</span>
          <input
            className="text-input"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">关联知识包 <span className="field-note">选填</span></span>
          <select
            className="text-input"
            value={listingId}
            onChange={(event) => setListingId(event.target.value)}
          >
            <option value="">不关联</option>
            {listings.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">订单号 <span className="field-note">选填</span></span>
          <input
            className="text-input"
            value={orderId}
            onChange={(event) => setOrderId(event.target.value)}
            placeholder="闲鱼订单号"
          />
        </label>
        <label className="field">
          <span className="field-label">备注 <span className="field-note">选填</span></span>
          <input
            className="text-input"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={200}
          />
        </label>
      </div>
      <div className="panel-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "保存中…" : "记一笔"}
        </button>
        {error ? <p className="admin-action-note is-error" role="alert">{error}</p> : null}
        {message ? <p className="admin-action-note">{message}</p> : null}
      </div>
    </form>
  );
}
