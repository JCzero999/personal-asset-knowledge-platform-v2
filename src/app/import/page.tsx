import type { Metadata } from "next";
import Link from "next/link";

import { Icon } from "@/components/icon";
import { ImportClient } from "@/components/import/import-client";
import { parseImportTab } from "@/components/import/import-tabs";
import { NavRail } from "@/components/nav-rail";
import { hasPermission, requirePermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { listCategories } from "@/server/services/vocabulary-service";
import { requireSession, resolveAuthMode } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "批量导入 · 知产工作台",
  description: "一次导入多个文件：自动转成 Markdown、补分类与标签，并可按需自动提炼资产。",
};

interface ImportPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 批量导入（ADR-032 / ADR-041）。
 *
 * 服务端只做三件事：判定 `object:write` 权限、解析分区（`?tab=import|extract`）、
 * 渲染导航与页头。作业与条目全部由客户端拉取——导入 worker 同时在写库，
 * 服务端渲染一份快照只会让页面看起来「一进来就是旧的」。
 */
export default async function ImportPage({ searchParams }: ImportPageProps) {
  const session = await requireSession();
  const params = await searchParams;
  // 分区是 URL 状态：首屏就按地址渲染，刷新与分享链接不会跳回另一个分区。
  const initialTab = parseImportTab(params.tab);
  const signOutHref = resolveAuthMode() === "logto" ? "/api/logto/sign-out" : null;
  // 与接口同一道强制层；这里只借用判定结果，拒绝记录仍然照常落审计。
  const denied = requirePermission(session, "object:write");

  if (denied) {
    return (
      <div className="app-frame">
        <NavRail session={session} active="workspace" signOutHref={signOutHref} />
        <main className="record-detail">
          <div className="detail-scroll">
            <div className="workspace import-workspace">
              <header className="workspace-header">
                <div className="workspace-greeting">
                  <p className="workspace-date">工作台 · 批量导入</p>
                  <h1>批量导入</h1>
                  <p className="workspace-subtitle">
                    一次导入多个文件，自动转成 Markdown 草稿，再交给 AI 分类与提炼。
                  </p>
                </div>
              </header>
              <section className="panel empty-state" role="alert">
                <span className="empty-icon"><Icon name="lock" size={24} /></span>
                <div className="empty-copy">
                  <strong>当前账号没有导入权限</strong>
                  <p>
                    批量导入需要「新建与编辑内容」（object:write）权限。
                    需要开通时联系项目所有者，在「系统 · 用户」里调整角色。
                  </p>
                  <Link className="btn btn-secondary" href="/workspace">回到工作台</Link>
                </div>
              </section>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // 只为「指定大类」下拉取一份词表（ADR-036）；其余数据仍由客户端拉。
  const categories = listCategories(getDb());

  return (
    <div className="app-frame">
      <NavRail session={session} active="workspace" signOutHref={signOutHref} />
      <main className="record-detail">
        <div className="detail-scroll">
          <div className="workspace import-workspace">
            <header className="workspace-header import-head">
              <div className="workspace-greeting">
                <p className="workspace-date">工作台 · 批量导入</p>
                <h1>批量导入</h1>
                <p className="workspace-subtitle">
                  每份文件都会转成 Markdown 落成外库草稿，再由 AI 补分类与标签；开启自动提炼时，
                  打分达标的资产会直接沉淀。原始文件始终保留。
                </p>
              </div>
              <div className="header-actions">
                <Link className="btn btn-ghost" href="/workspace">
                  <Icon name="arrow-left" size={15} />
                  返回工作台
                </Link>
              </div>
            </header>

            <ImportClient
              canManageVocabulary={session.isAdmin}
              categories={categories}
              canReadSettings={hasPermission(session, "settings:read")}
              canWriteSettings={hasPermission(session, "settings:write")}
              initialTab={initialTab}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
