"use client";

import {
  CAPTURE_PLATFORMS,
  contentItemExcerpt,
  type CapturePlatform,
} from "@/lib/content-capture";
import { formatDateTime } from "@/lib/content-format";
import type { CapturePanelData } from "@/lib/operation-panel-data";

import {
  CaptureConvertButton,
  CaptureFetchForm,
  CaptureWechatForm,
} from "../capture-controls";

function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="og-drawer-desc">{children}</p>;
}

function Empty({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="empty-state">
      <div className="empty-copy">
        <strong>{title}</strong>
        <p>{hint}</p>
      </div>
    </div>
  );
}

export function CaptureItemsSection({
  data,
  canWrite,
  onChanged,
}: {
  data: CapturePanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  return (
    <div className="og-panel-table">
      <PanelNote>
        素材 {data.summary.total} 条，今天新增 {data.summary.todayFetched} 条。
        标题在新窗口打开原文；「转为草稿」会生成知识包与外库草稿，不会自动发布。
        {data.runs[0]?.reason ? ` 最近一次：${data.runs[0].reason}` : ""}
      </PanelNote>

      {data.items.length === 0 ? (
        <Empty
          title="还没有抓取到内容"
          hint="到「抓取记录」粘贴一条公众号链接或按关键词抓一次；平台不可用时会写明原因。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">平台</th>
                <th scope="col">标题</th>
                <th scope="col">来源</th>
                <th scope="col">时间</th>
                <th scope="col">状态</th>
                {canWrite ? <th scope="col">操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.platformLabel}</td>
                  <td>
                    <a href={item.url} target="_blank" rel="noreferrer">
                      {item.title}
                    </a>
                    <span className="field-note">
                      {item.author ? `${item.author} · ` : ""}
                      {item.via === "ego" ? "via ego · " : ""}
                      {contentItemExcerpt(item) || "（没有摘要）"}
                    </span>
                  </td>
                  <td>{item.sourceLabel}</td>
                  <td>
                    <time dateTime={item.fetchedAt}>{formatDateTime(item.fetchedAt)}</time>
                  </td>
                  <td>
                    {item.statusLabel}
                    {item.failReason ? <span className="field-note">{item.failReason}</span> : null}
                  </td>
                  {canWrite ? (
                    <td>
                      <CaptureConvertButton
                        id={item.id}
                        disabled={item.status === "draft"}
                        onChanged={onChanged}
                      />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <details className="admin-details admin-details-table">
        <summary>平台能力与边界（合并自原「边界说明」卫星）</summary>
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">平台</th>
                <th scope="col">按关键词</th>
                <th scope="col">粘贴链接</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {CAPTURE_PLATFORMS.map((platform: CapturePlatform) => {
                const policy = data.platforms[platform];
                return (
                  <tr key={platform}>
                    <td>{policy.label}</td>
                    <td>{policy.search ? "可用" : "不支持"}</td>
                    <td>
                      {policy.url ? (platform === "wechat_mp" ? "ego 浏览器" : "可用") : "不支持"}
                    </td>
                    <td>{policy.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function CaptureWechatSection({
  canWrite,
  onChanged,
}: {
  canWrite: boolean;
  onChanged: () => void;
}) {
  if (!canWrite) {
    return (
      <div className="og-panel-table">
        <PanelNote>当前账号只能看，不能粘贴链接抓取。</PanelNote>
        <Empty
          title="没有抓取权限"
          hint="需要「修改系统设置」权限才能用本机 ego 浏览器读取文章。"
        />
      </div>
    );
  }
  return (
    <div className="og-panel-fill">
      <PanelNote>
        只读你主动粘贴的单篇公开文章：由本机 ego 浏览器在真实登录态下正常打开。
        不做自动搜索、不每日抓取、不绕验证码。
      </PanelNote>
      <CaptureWechatForm onChanged={onChanged} />
    </div>
  );
}

export function CaptureRunsSection({
  data,
  canWrite,
  onChanged,
}: {
  data: CapturePanelData;
  canWrite: boolean;
  onChanged: () => void;
}) {
  return (
    <div className="og-panel-table">
      <PanelNote>
        成功、部分成功、跳过和失败都留原因；公众号每天会有一条跳过记录。
        按关键词只对 B站开放；链接接受公众号单篇与 B站视频 / 专栏。
      </PanelNote>

      {canWrite ? <CaptureFetchForm onChanged={onChanged} /> : null}

      {data.runs.length === 0 ? (
        <Empty
          title="还没有抓取记录"
          hint="手动抓一次或等到每日调度时间后，这里会出现记录。"
        />
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">时间</th>
                <th scope="col">平台</th>
                <th scope="col">方式</th>
                <th scope="col">结果</th>
                <th scope="col">条数</th>
                <th scope="col">原因</th>
              </tr>
            </thead>
            <tbody>
              {data.runs.map((run) => (
                <tr key={run.id}>
                  <td>
                    <time dateTime={run.startedAt}>{formatDateTime(run.startedAt)}</time>
                  </td>
                  <td>{run.platformLabel}</td>
                  <td>{run.mode === "keyword" ? run.keyword ?? "关键词" : "链接"}</td>
                  <td>{run.statusLabel}</td>
                  <td>
                    抓 {run.fetched} / 新增 {run.inserted} / 重复 {run.duplicates}
                  </td>
                  <td>{run.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
