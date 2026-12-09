"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { callJson } from "@/lib/api-fetch";
import { formatFen, yuanToFen } from "@/lib/commerce";
import { COST_CATEGORY_LABELS } from "@/lib/delivery";
import type { OperatingCostView } from "@/modules/delivery";

const CATEGORY_OPTIONS = [
  { value: "ai", label: "模型调用" },
  { value: "storage", label: "网盘与存储" },
  { value: "tool", label: "工具订阅" },
  { value: "other", label: "其他" },
];

/**
 * 记一笔经营开支。只写 operating_costs；收入看板不动。
 */
export function DeliveryCostForm({
  today,
  costs,
  onChanged,
}: {
  today: string;
  costs: readonly OperatingCostView[];
  /** 抽屉里传入：记账 / 删除成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [spentAt, setSpentAt] = useState(today);
  const [category, setCategory] = useState("ai");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit() {
    if (busy) return;
    const amountFen = yuanToFen(amount);
    if (amountFen === null || amountFen < 1) {
      setError("金额写成 0.5 或 3 这样的数字。");
      return;
    }
    if (!label.trim()) {
      setError("写一句这笔钱花在什么上。");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const call = await callJson<OperatingCostView>("/api/admin/delivery/costs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        spentAt,
        category,
        label: label.trim(),
        amountFen,
        note: note.trim() || undefined,
      }),
    });
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    setMessage("已记一笔开支。");
    setLabel("");
    setAmount("");
    setNote("");
    if (onChanged) onChanged();
    else router.refresh();
  }

  async function remove(id: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const call = await callJson<{ deleted: boolean }>(
      `/api/admin/delivery/costs/${encodeURIComponent(id)}`,
      { method: "DELETE" },
    );
    setBusy(false);
    if (!call.ok) {
      setError(call.message);
      return;
    }
    if (onChanged) onChanged();
    else router.refresh();
  }

  return (
    <>
      <form
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="panel-heading">
          <div>
            <h2>记一笔开支</h2>
            <p>只记为了卖东西实际花出去的钱。收入看板口径不变，这里不动它。</p>
          </div>
        </div>
        <div className="llm-fields">
          <label className="field">
            <span className="field-label">日期</span>
            <input
              className="text-input"
              type="date"
              value={spentAt}
              onChange={(event) => setSpentAt(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">分类</span>
            <select
              className="text-input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {CATEGORY_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">金额（元）</span>
            <input
              className="text-input"
              inputMode="decimal"
              value={amount}
              placeholder="0.50"
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">花在什么上</span>
            <input
              className="text-input"
              value={label}
              maxLength={40}
              placeholder="DeepSeek 用量"
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">备注（选填）</span>
            <input
              className="text-input"
              value={note}
              maxLength={200}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        <div className="llm-actions">
          <button className="primary-button" type="submit" disabled={busy}>
            {busy ? "记账中…" : "记一笔"}
          </button>
          {error ? <p className="form-error">{error}</p> : null}
          {message ? <p className="form-hint">{message}</p> : null}
        </div>
      </form>

      <section className="panel admin-table-panel" aria-label="开支记录">
        <div className="panel-heading">
          <div>
            <h2>开支记录</h2>
            <p>共 {costs.length} 笔。记错了可以直接删。</p>
          </div>
        </div>
        {costs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-copy">
              <strong>还没有开支记录</strong>
              <p>模型调用、网盘、工具订阅都可以在这里记一笔。</p>
            </div>
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">日期</th>
                  <th scope="col">分类</th>
                  <th scope="col">说明</th>
                  <th scope="col">金额</th>
                  <th scope="col">备注</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {costs.map((item) => (
                  <tr key={item.id}>
                    <td>{item.spentAt}</td>
                    <td>{COST_CATEGORY_LABELS[item.category] ?? item.category}</td>
                    <td>{item.label}</td>
                    <td>{formatFen(item.amountFen)}</td>
                    <td>{item.note ?? "—"}</td>
                    <td>
                      <button
                        className="text-button"
                        type="button"
                        disabled={busy}
                        onClick={() => void remove(item.id)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
