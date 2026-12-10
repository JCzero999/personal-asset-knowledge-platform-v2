import { AdminForbidden, AdminPageShell } from "@/components/admin-shell";
import type { AdminTocItem } from "@/components/admin-toc";
import { MediaTabs } from "@/components/media-tabs";
import {
  MediaAssetPublishSection,
  MediaDataSection,
  MediaEpisodesSection,
  MediaFeedbackSection,
  MediaHealthSection,
  MediaLeadsSection,
  MediaLoginStatusSection,
  MediaOverviewSection,
  MediaPlatformsSection,
  MediaRulesSection,
  MediaStructuresSection,
  MediaVideoSection,
} from "@/components/media-sections";
import { MEDIA_GROUPS } from "@/lib/media-groups";
import { buildMediaPanelData } from "@/server/services/media-panel-service";
import { hasPermission } from "@/server/authz";
import { getDb } from "@/server/db/client";
import { requireSession } from "@/server/session";
import { listVocabulary } from "@/server/services/vocabulary-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOC: readonly AdminTocItem[] = [
  { id: "media-structures", label: "结构模板", group: "生产" },
  { id: "media-video", label: "视频工位", group: "生产" },
  { id: "media-episodes", label: "内容与发布", group: "生产" },
  { id: "media-leads", label: "线索与需求", group: "生产" },
  { id: "media-login-status", label: "登录状态", group: "发布" },
  { id: "media-asset-publish", label: "发布记录与选资产", group: "发布" },
  { id: "media-health", label: "运行状态", group: "发布" },
  { id: "media-rules", label: "运营规则", group: "发布" },
  { id: "media-platforms", label: "平台", group: "发布" },
  { id: "media-overview", label: "今日概览", group: "数据" },
  { id: "media-data", label: "作品数据", group: "数据" },
  { id: "media-feedback", label: "数据反馈", group: "数据" },
];

const SECTION_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  TOC.map((item) => [item.id, item.label]),
);

export default async function MediaPage() {
  const session = await requireSession();
  if (!hasPermission(session, "system:read")) {
    return <AdminForbidden session={session} area="自媒体运营" permission="system:read" active="/admin/media" />;
  }

  const db = getDb();
  const data = await buildMediaPanelData(db, session.sub);
  const { overview, ops, reminder, pendingPublish, loginStatuses } = data;
  const canWrite = hasPermission(session, "settings:write");
  const vocabulary = listVocabulary(db);

  const queuedCopies = overview.episodes.reduce(
    (total, episode) =>
      total + episode.copies.filter((copy) => copy.status === "queued").length,
    0,
  );
  const missingLogins = loginStatuses.filter(
    (item) => item.kind === "account" && item.status === "missing",
  ).length;
  const quickline = {
    todo: reminder.pendingCount + overview.leadCounts.pending,
    toPublish: queuedCopies + pendingPublish.length,
    alerts:
      (ops?.activeFaults.length ?? 0) +
      missingLogins +
      (ops?.heartbeatStale ? 1 : 0),
  };

  return (
    <AdminPageShell
      session={session}
      active="/admin/media"
      kicker="系统 · 运营"
      title="自媒体运营"
      description="从资产起一期，改写成小红书、公众号、抖音图文；到点交给本机桥接发布，评论里的问题只记题目、转回需求。平台不存账号密码，也不抓页面。"
      taxonomyCounts={{
        categories: vocabulary.categories.filter((item) => item.state === "active").length,
        tags: vocabulary.tags.length,
      }}
      toc={TOC}
      layoutClassName="media-dashboard"
    >
      <p className="media-quickline" aria-label="运营概况">
        <a href="#media-data">
          <span className="media-kpi-label">待办</span>
          <strong>{quickline.todo}</strong>
          <span className="media-kpi-hint">作品数据</span>
        </a>
        <span className="media-quickline-sep" aria-hidden="true">
          ·
        </span>
        <a href="#media-episodes">
          <span className="media-kpi-label">待发</span>
          <strong>{quickline.toPublish}</strong>
          <span className="media-kpi-hint">内容与发布</span>
        </a>
        <span className="media-quickline-sep" aria-hidden="true">
          ·
        </span>
        <a
          href={missingLogins > 0 ? "#media-login-status" : "#media-health"}
          className={quickline.alerts > 0 ? "media-quickline-alert" : undefined}
        >
          <span className="media-kpi-label">异常</span>
          <strong>{quickline.alerts}</strong>
          <span className="media-kpi-hint">{missingLogins > 0 ? "登录状态" : "运行状态"}</span>
        </a>
      </p>

      <MediaTabs groups={MEDIA_GROUPS} labels={SECTION_LABELS}>
        <MediaStructuresSection data={data} canWrite={canWrite} />
        <MediaVideoSection data={data} canWrite={canWrite} />
        <MediaEpisodesSection data={data} canWrite={canWrite} />
        <MediaLeadsSection data={data} canWrite={canWrite} />
        <MediaLoginStatusSection data={data} canWrite={canWrite} />
        <MediaAssetPublishSection data={data} canWrite={canWrite} />
        <MediaHealthSection data={data} />
        <MediaRulesSection data={data} canWrite={canWrite} />
        <MediaPlatformsSection data={data} />
        <MediaOverviewSection data={data} />
        <MediaDataSection data={data} canWrite={canWrite} />
        <MediaFeedbackSection data={data} canWrite={canWrite} />
      </MediaTabs>
    </AdminPageShell>
  );
}
