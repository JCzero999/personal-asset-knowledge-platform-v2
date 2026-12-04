"use client";

import { useState } from "react";

import { Icon } from "@/components/icon";
import {
  IMPORT_BUDGET_MAX,
  IMPORT_BUDGET_MIN,
  isValidBudgetValue,
  updateImportBudget,
  type ImportBudget,
} from "./import-api";

/**
 * 提炼预算小卡（ADR-040）。
 *
 * 挂在 `/import` 顶部而不是 `/admin/system`：调预算的人就是正在导入的人。
 * 读状态只显示「本批上限 / 今日已用」；有 `settings:write` 才出现「调整」。
 */

/** 0 表示不限，其余直接显示数字并带千分位。 */
export function formatBudgetValue(value: number): string {
  if (value === 0) return "不限";
  return value.toLocaleString("zh-CN");
}

function parseField(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

function fieldError(value: number | null): string | null {
  if (value === null) return "填整数；0 表示不限。";
  if (!isValidBudgetValue(value)) {
    return `合法值是 0（不限）或 ${IMPORT_BUDGET_MIN}–${IMPORT_BUDGET_MAX}。`;
  }
  return null;
}

export function ImportBudgetCard({
  budget,
  canWrite,
  onSaved,
}: {
  budget: ImportBudget;
  canWrite: boolean;
  onSaved: (budget: ImportBudget) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [batch, setBatch] = useState(String(budget.batchLimit));
  const [daily, setDaily] = useState(String(budget.dailyLimit));
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  function openEditor() {
    setBatch(String(budget.batchLimit));
    setDaily(String(budget.dailyLimit));
    setFieldErrors({});
    setFormError(null);
    setEditing(true);
  }

  function closeEditor() {
    if (pending) return;
    setEditing(false);
    setFieldErrors({});
    setFormError(null);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;

    const batchValue = parseField(batch);
    const dailyValue = parseField(daily);
    const errors: Record<string, string> = {};
    const batchMessage = fieldError(batchValue);
    const dailyMessage = fieldError(dailyValue);
    if (batchMessage) errors.batchLimit = batchMessage;
    if (dailyMessage) errors.dailyLimit = dailyMessage;

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError(null);
      return;
    }

    const changed =
      batchValue !== budget.batchLimit || dailyValue !== budget.dailyLimit;
    if (!changed) {
      setEditing(false);
      return;
    }

    setPending(true);
    setFieldErrors({});
    setFormError(null);

    // 两个值一起提交：服务端只在两项都保存过时把 source 标成 saved，
    // 只写一项会让卡片一直挂着「含默认值」。两项都已通过本地校验。
    const result = await updateImportBudget({
      batchLimit: batchValue as number,
      dailyLimit: dailyValue as number,
    });
    setPending(false);

    if (!result.ok) {
      // 服务端 400 在 `details.field` 指名是哪一项：就地标到那个输入框。
      const field = typeof result.details?.field === "string" ? result.details.field : null;
      if (result.status === 400 && field) {
        setFieldErrors({ [field]: result.message });
      } else {
        setFormError(result.message);
      }
      return;
    }

    onSaved(result.data);
    setEditing(false);
  }

  return (
    <section className="panel import-budget" aria-label="提炼预算">
      <div className="import-budget-row">
        <span className="import-budget-icon" aria-hidden="true">
          <Icon name="settings" size={15} />
        </span>
        <div className="import-budget-copy">
          <strong>提炼预算</strong>
          <p>
            本批上限 <b>{formatBudgetValue(budget.batchLimit)}</b> 次调用
            <span className="import-budget-sep" aria-hidden="true">·</span>
            今日已用 <b>{budget.dailyUsed.toLocaleString("zh-CN")}</b> /{" "}
            <b>{formatBudgetValue(budget.dailyLimit)}</b>
            {budget.source === "default" ? (
              <span className="import-budget-source">（含默认值）</span>
            ) : null}
          </p>
        </div>
        {canWrite && !editing ? (
          <button className="text-button import-budget-edit" type="button" onClick={openEditor}>
            <Icon name="edit" size={13} />
            调整
          </button>
        ) : null}
      </div>

      {editing ? (
        <form className="import-budget-form" onSubmit={(event) => void save(event)}>
          <div className="import-budget-fields">
            <label className="field import-budget-field" htmlFor="import-budget-batch">
              <span className="field-label">本批提炼上限</span>
              <input
                id="import-budget-batch"
                className="text-input"
                type="number"
                inputMode="numeric"
                min={0}
                max={IMPORT_BUDGET_MAX}
                step={1}
                value={batch}
                onChange={(event) => setBatch(event.target.value)}
                aria-invalid={Boolean(fieldErrors.batchLimit)}
                disabled={pending}
              />
              <span className={fieldErrors.batchLimit ? "field-error" : "field-note"}>
                {fieldErrors.batchLimit ?? "0 表示不限；其余取 20–20000。"}
              </span>
            </label>

            <label className="field import-budget-field" htmlFor="import-budget-daily">
              <span className="field-label">每日提炼上限</span>
              <input
                id="import-budget-daily"
                className="text-input"
                type="number"
                inputMode="numeric"
                min={0}
                max={IMPORT_BUDGET_MAX}
                step={1}
                value={daily}
                onChange={(event) => setDaily(event.target.value)}
                aria-invalid={Boolean(fieldErrors.dailyLimit)}
                disabled={pending}
              />
              <span className={fieldErrors.dailyLimit ? "field-error" : "field-note"}>
                {fieldErrors.dailyLimit ?? "全部导入作业当天合计；0 表示不限。"}
              </span>
            </label>
          </div>

          <div className="import-budget-actions">
            {formError ? (
              <p className="import-form-error" role="alert">
                <Icon name="alert" size={14} />
                {formError}
              </p>
            ) : (
              <p className="import-budget-hint">保存后对下一次「提炼这批」生效，不影响已经跑完的批次。</p>
            )}
            <div className="import-budget-buttons">
              <button
                className="btn btn-ghost import-cancel"
                type="button"
                onClick={closeEditor}
                disabled={pending}
              >
                取消
              </button>
              <button className="btn btn-primary import-cancel" type="submit" disabled={pending}>
                {pending ? <span className="spinner" aria-hidden="true" /> : null}
                {pending ? "保存中…" : "保存预算"}
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </section>
  );
}
