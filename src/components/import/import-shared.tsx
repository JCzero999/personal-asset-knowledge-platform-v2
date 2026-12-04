"use client";

import Link from "next/link";

import { Icon } from "@/components/icon";
import type { ImportJobStatus } from "./import-api";

/**
 * 导入页两个分区共用的状态说明与配色档。
 *
 * 原先挂在作业详情组件上；ADR-046 把作业详情从导入分区移走后，只剩提炼分区在用，
 * 于是单独成文件，两个分区读到的「加载 / 无权限 / 服务不可用」文案与作业状态配色仍是一份。
 */

export type ImportPhase = "loading" | "ready" | "forbidden" | "unavailable" | "error";

/** 作业状态的配色档：列表、行内徽标与提炼区共用同一份映射。 */
export const jobTones: Record<ImportJobStatus, string> = {
  queued: "is-info",
  running: "is-active",
  paused: "is-warn",
  done: "is-ok",
  partial: "is-warn",
  failed: "is-danger",
  cancelled: "is-muted",
};

export function ImportStateNote({
  phase,
  message,
  onReload,
}: {
  phase: ImportPhase;
  message: string | null;
  onReload: () => void;
}) {
  if (phase === "loading") {
    return (
      <section className="panel import-state" aria-busy="true" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>正在读取导入记录…</p>
      </section>
    );
  }

  if (phase === "forbidden") {
    return (
      <section className="panel empty-state import-state" role="alert">
        <span className="empty-icon"><Icon name="lock" size={24} /></span>
        <div className="empty-copy">
          <strong>当前账号没有导入权限</strong>
          <p>批量导入需要「新建与编辑内容」权限。需要时请联系项目所有者在「系统 · 用户」里调整角色。</p>
          <Link className="btn btn-secondary" href="/workspace">回到工作台</Link>
        </div>
      </section>
    );
  }

  const unavailable = phase === "unavailable";

  return (
    <section className="panel empty-state import-state" role="alert">
      <span className="empty-icon"><Icon name="alert" size={24} /></span>
      <div className="empty-copy">
        <strong>{unavailable ? "导入服务还没准备好" : "读取导入记录失败"}</strong>
        <p>
          {message ??
            (unavailable
              ? "后端的导入接口尚未就绪。稍后点「重新加载」再试。"
              : "网络或服务暂时没有响应，可以直接重试。")}
        </p>
        <button className="btn btn-secondary" type="button" onClick={onReload}>
          <Icon name="refresh" size={15} />
          重新加载
        </button>
      </div>
    </section>
  );
}
