"use client";

import { useEffect, useState } from "react";

import type { LoginStatusView } from "@/modules/media";

/**
 * 登录状态面板（ADR-109）。
 *
 * 服务端先渲染库里最新的快照；「立即刷新」只调用只读检测接口，不改任何设置。
 * 冷却内按钮禁用并显示剩余秒数；检测失败只显示错误，不伪造状态。
 */
export function LoginStatusRefresh({
  initialItems,
  canWrite,
  onChanged,
}: {
  initialItems: LoginStatusView[];
  canWrite: boolean;
  /** 河系抽屉里使用时，刷新 / 重新登录成功后重读面板数据。 */
  onChanged?: () => void;
}) {
  const [items, setItems] = useState(initialItems);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [xianyuBusy, setXianyuBusy] = useState(false);
  const [xianyuNote, setXianyuNote] = useState<string | null>(null);
  const [xianyuError, setXianyuError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setTimeout(
      () => setCooldownSeconds((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  async function refresh() {
    if (busy || cooldownSeconds > 0) return;
    setBusy(true);
    setError(null);
    setNote("正在检测（会只读打开各平台页面，可能需要一两分钟）…");
    try {
      const response = await fetch("/api/admin/media/login-status", {
        method: "POST",
      });
      const body = (await response.json().catch(() => null)) as
        | {
            items?: LoginStatusView[];
            cooldown?: boolean;
            retryAfterMs?: number;
            error?: { message?: string };
          }
        | null;
      if (!response.ok || !body) {
        throw new Error(body?.error?.message ?? `刷新失败（HTTP ${response.status}）`);
      }
      if (Array.isArray(body.items)) setItems(body.items);
      if (body.cooldown) {
        const seconds = Math.max(1, Math.ceil((body.retryAfterMs ?? 0) / 1000));
        setCooldownSeconds(seconds);
        setNote(`刚刚检测过，${seconds} 秒后才能再刷新。`);
      } else {
        setCooldownSeconds(60);
        setNote("已刷新，结果写进快照。");
      }
      onChanged?.();
    } catch (err) {
      setNote(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function reloginXianyu() {
    if (xianyuBusy) return;
    setXianyuBusy(true);
    setXianyuError(null);
    setXianyuNote("正在走 refresh → 账号密码兜底登录，并同步工具页面…");
    try {
      const response = await fetch("/api/admin/media/login-status/xianyu", {
        method: "POST",
      });
      const body = (await response.json().catch(() => null)) as
        | {
            item?: LoginStatusView;
            outcome?: { ok?: boolean; detail?: string };
            error?: { message?: string };
          }
        | null;
      if (!response.ok || !body) {
        throw new Error(body?.error?.message ?? `重新登录失败（HTTP ${response.status}）`);
      }
      if (body.item) {
        setItems((current) =>
          current.map((entry) =>
            entry.platform === "xianyu" ? body.item! : entry,
          ),
        );
      }
      const detail = body.outcome?.detail ?? "已执行重新登录";
      if (body.outcome?.ok) {
        setXianyuNote(detail);
      } else {
        setXianyuNote(null);
        setXianyuError(detail);
      }
      if (body.outcome?.ok) onChanged?.();
    } catch (err) {
      setXianyuNote(null);
      setXianyuError(err instanceof Error ? err.message : String(err));
    } finally {
      setXianyuBusy(false);
    }
  }

  return (
    <div className="admin-section-stack">
      <div className="login-status-refresh">
        {canWrite ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={refresh}
            disabled={busy || cooldownSeconds > 0}
          >
            {busy
              ? "检测中…"
              : cooldownSeconds > 0
                ? `立即刷新（${cooldownSeconds}s）`
                : "立即刷新"}
          </button>
        ) : (
          <span className="login-status-refresh-note">当前账号只能查看，不能触发检测。</span>
        )}
        {note ? <span className="login-status-refresh-note">{note}</span> : null}
        {error ? <span className="form-error">{error}</span> : null}
      </div>

      <div className="admin-table-scroll">
        <table className="admin-table">
          <thead>
            <tr>
              <th scope="col">平台 / 服务</th>
              <th scope="col">状态</th>
              <th scope="col">上次检测</th>
              <th scope="col">检测方式</th>
              <th scope="col">说明 / 去登录</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.platform}>
                <td>
                  <strong>{item.label}</strong>
                  <div className="login-status-detail">
                    {item.kind === "account" ? "平台账号" : "外部服务"}
                  </div>
                </td>
                <td>
                  <span className={`login-status-chip is-${item.status}`}>
                    {item.statusText}
                  </span>
                </td>
                <td>
                  {item.checkedAt ? (
                    <>
                      {new Date(item.checkedAt).toLocaleString("zh-CN", {
                        hour12: false,
                      })}
                      <div className="login-status-detail">
                        {item.source === "ops-loop"
                          ? "运营循环每日检测"
                          : item.source === "manual"
                            ? "页面立即刷新"
                            : item.source === "pre-publish"
                              ? "发布前预检"
                              : "—"}
                      </div>
                    </>
                  ) : (
                    <span className="login-status-detail">还没有检测过</span>
                  )}
                </td>
                <td>{item.method}</td>
                <td>
                  {item.detail ? (
                    <div className="login-status-detail">{item.detail}</div>
                  ) : null}
                  {item.status === "missing" ? (
                    <div className="login-status-detail">{item.hint}</div>
                  ) : null}
                  {item.platform === "xianyu" ? (
                    <div className="login-status-actions">
                      {canWrite ? (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={reloginXianyu}
                          disabled={xianyuBusy}
                        >
                          {xianyuBusy ? "重新登录中…" : "重新登录"}
                        </button>
                      ) : (
                        <span className="login-status-detail">
                          当前账号只能查看，不能触发重新登录。
                        </span>
                      )}
                      {xianyuNote ? (
                        <div className="login-status-detail">{xianyuNote}</div>
                      ) : null}
                      {xianyuError ? (
                        <div className="form-error">{xianyuError}</div>
                      ) : null}
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
