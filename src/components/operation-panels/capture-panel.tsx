"use client";

import {
  CAPTURE_PLATFORMS,
  type CapturePlatform,
} from "@/lib/content-capture";
import type { CapturePanelData } from "@/lib/operation-panel-data";

import { CaptureFetchForm, CaptureWechatForm } from "../capture-controls";
import { CaptureItemsFilterList, CaptureRunsFilterList } from "../list-views";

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
        <CaptureItemsFilterList
          items={data.items}
          canWrite={canWrite}
          onChanged={onChanged}
        />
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
        <CaptureRunsFilterList runs={data.runs} />
      )}
    </div>
  );
}
