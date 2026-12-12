import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  pickSponsorRepo,
  repairIngestDrafts,
  sponsorOwnerFromUrl,
  type IngestBridgeClient,
} from "../../src/modules/ingest";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import {
  auditEvents,
  ingestItems,
  ingestRuns,
  objects,
  objectTags,
  tags,
} from "../../src/server/db/schema";
import { seedCategory } from "../helpers/seed";
import { eq } from "drizzle-orm";

const actor = {
  sub: "owner-repair",
  userId: "u-repair",
  permissions: ["settings:write", "system:read"],
};

const NOW = new Date("2026-12-13T09:00:00.000Z");
const NOW_ISO = NOW.toISOString();

let toolsCode = "";
let knowledgeCode = "";
let articleCode = "";

function titleHash(seed: string): string {
  return seed.repeat(64).slice(0, 64);
}

function seedRepairTag(id: string, label: string): void {
  handle.sqlite
    .prepare(
      `insert into tags (id, label, normalized, sort_order, created_at, updated_at)
       values (?, ?, ?, 0, ?, ?)
       on conflict(normalized) do nothing`,
    )
    .run(id, label, label.toLowerCase(), NOW_ISO, NOW_ISO);
}

function seedDraftObject(input: {
  id: string;
  title: string;
  categoryCode: string;
  library?: "external" | "internal";
  aiStatus?: string;
  revision?: number;
}): void {
  handle.sqlite
    .prepare(
      `insert into objects (id, type, title, title_norm, description, library, source, origin,
         category_code, priority, owner_sub, revision, created_at, updated_at, source_type, ai_status)
       values (?, 'asset', ?, ?, '', ?, 'imported', 'imported', ?, 'medium', ?, ?, ?, ?, 'external_direct', ?)`,
    )
    .run(
      input.id,
      input.title,
      input.title.toLowerCase(),
      input.library ?? "external",
      input.categoryCode,
      actor.sub,
      input.revision ?? 1,
      NOW_ISO,
      NOW_ISO,
      input.aiStatus ?? "unscored",
    );
}

function seedIngestDraft(input: {
  id: string;
  source: "github_trending" | "hf_papers";
  url: string;
  urlKey: string;
  title: string;
  summary: string;
  categoryCode: string;
  tagsJson: string;
  draftObjectId: string;
  status?: "draft" | "candidate";
}): void {
  handle.sqlite
    .prepare(
      `insert into ingest_items (id, owner_sub, source, url, url_key, title, title_hash,
         summary, body_text, fetched_at, status, destination, ai_status, ai_kind, ai_score,
         ai_reason, ai_key_points, category_code, tags, draft_object_id, converted_at,
         created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 'asset', 'passed', 'evergreen', 71,
         '可复用的方法与工具', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.id,
      actor.sub,
      input.source,
      input.url,
      input.urlKey,
      input.title,
      titleHash(input.id.slice(-1)),
      input.summary,
      NOW_ISO,
      input.status ?? "draft",
      JSON.stringify(["要点一", "要点二", "要点三"]),
      input.categoryCode,
      input.tagsJson,
      input.draftObjectId,
      NOW_ISO,
      NOW_ISO,
      NOW_ISO,
    );
}

function objectTagLabels(objectId: string): string[] {
  return handle.db
    .select({ label: tags.label })
    .from(objectTags)
    .innerJoin(tags, eq(tags.id, objectTags.tagId))
    .where(eq(objectTags.objectId, objectId))
    .all()
    .map((row) => row.label)
    .sort();
}

function objectById(objectId: string) {
  return handle.db.select().from(objects).where(eq(objects.id, objectId)).get();
}

function ingestById(itemId: string) {
  return handle.db.select().from(ingestItems).where(eq(ingestItems.id, itemId)).get();
}

let handle: DatabaseHandle;

class FakeBridge implements IngestBridgeClient {
  async collect() {
    return {
      ok: true,
      items: [
        {
          title: "mksglu/context-mode",
          url: "https://github.com/mksglu/context-mode",
          summary:
            "Free, local plugin that keeps tool output out of your coding agent's context window.",
          author: null,
          publishedAt: null,
          signals: { 语言: "JavaScript", "今日新增 star": 1273 },
        },
      ],
    };
  }
}

function fakeChat() {
  return async ({ user }: { system: string; user: string }) => {
    if (user.includes("Preserving Task Principles")) {
      return JSON.stringify({
        title: "",
        category: "知识库",
        tags: ["模型训练", "自我博弈"],
        confidence: 0.95,
        summary: "RGSP 训练框架。",
      });
    }
    if (user.includes("context-mode")) {
      return JSON.stringify({
        title: "",
        category: "工具",
        tags: ["插件", "本地优先"],
        confidence: 0.95,
        summary: "本地编码代理插件。",
      });
    }
    return JSON.stringify({
      title: "",
      category: "工具",
      tags: ["其他"],
      confidence: 0.9,
      summary: "兜底分类。",
    });
  };
}

describe("内容入库：历史草稿修复", () => {
  beforeEach(() => {
    handle = openDatabase({ file: ":memory:" });
    articleCode = "article";
    seedCategory(handle, "github工具", "github");
    toolsCode = seedCategory(handle, "工具", "c-tools");
    knowledgeCode = seedCategory(handle, "知识库", "c-knowledge");
    seedRepairTag("tag-model-training", "模型训练");
    seedRepairTag("tag-plugin", "插件");

    seedDraftObject({
      id: "obj-sponsor",
      title: "Sponsor",
      categoryCode: "github",
      aiStatus: "low_value",
      revision: 2,
    });
    seedIngestDraft({
      id: "ingest-sponsor",
      source: "github_trending",
      url: "https://github.com/sponsors/mksglu",
      urlKey: "https://github.com/sponsors/mksglu",
      title: "Sponsor",
      summary:
        "Free, local plugin that keeps tool output out of your coding agent's context window.",
      categoryCode: "github",
      tagsJson: JSON.stringify(["编码代理", "上下文优化", "本地插件"]),
      draftObjectId: "obj-sponsor",
    });

    seedDraftObject({
      id: "obj-hf",
      title: "Preserving Task Principles in Recursive Self-Play",
      categoryCode: articleCode,
      aiStatus: "auto_pass",
      revision: 2,
    });
    seedIngestDraft({
      id: "ingest-hf",
      source: "hf_papers",
      url: "https://huggingface.co/papers/2612.14114",
      urlKey: "https://huggingface.co/papers/2612.14114",
      title: "Preserving Task Principles in Recursive Self-Play",
      summary: "Task-generating recursive self-play and constraint fidelity.",
      categoryCode: articleCode,
      tagsJson: "[]",
      draftObjectId: "obj-hf",
    });

    // 非 draft 的入库记录必须完全不动。
    seedDraftObject({
      id: "obj-candidate",
      title: "候选条目",
      categoryCode: articleCode,
      revision: 1,
    });
    seedIngestDraft({
      id: "ingest-candidate",
      source: "hf_papers",
      url: "https://huggingface.co/papers/2612.99999",
      urlKey: "https://huggingface.co/papers/2612.99999",
      title: "候选条目",
      summary: "候选摘要",
      categoryCode: articleCode,
      tagsJson: "[]",
      draftObjectId: "obj-candidate",
      status: "candidate",
    });
  });

  afterEach(() => {
    handle.close();
  });

  it("修复 Sponsor 与 HF 草稿，只改 status=draft，并写审计与运行记录", async () => {
    const report = await repairIngestDrafts(handle.db, actor, {
      now: NOW,
      bridgeClient: new FakeBridge(),
      deps: { chat: fakeChat(), model: "fake" },
    });

    expect(report.status).toBe("ok");
    expect(report.checked).toBe(2);
    expect(report.repaired).toBe(2);
    expect(report.failed).toBe(0);

    const sponsor = objectById("obj-sponsor");
    expect(sponsor?.title).toBe("mksglu/context-mode");
    expect(sponsor?.categoryCode).toBe(toolsCode);
    expect(objectTagLabels("obj-sponsor")).toEqual(["本地优先", "插件"].sort());

    const hf = objectById("obj-hf");
    expect(hf?.categoryCode).toBe(knowledgeCode);
    expect(hf?.categoryCode).not.toBe(articleCode);
    expect(objectTagLabels("obj-hf")).toEqual(["模型训练", "自我博弈"].sort());

    const sponsorItem = ingestById("ingest-sponsor");
    expect(sponsorItem?.title).toBe("mksglu/context-mode");
    expect(sponsorItem?.url).toBe("https://github.com/mksglu/context-mode");
    expect(sponsorItem?.urlKey).toBe("https://github.com/mksglu/context-mode");
    expect(sponsorItem?.categoryCode).toBe(toolsCode);
    expect(JSON.parse(sponsorItem?.tags ?? "[]")).toEqual(["插件", "本地优先"]);

    const hfItem = ingestById("ingest-hf");
    expect(hfItem?.categoryCode).toBe(knowledgeCode);
    expect(JSON.parse(hfItem?.tags ?? "[]")).toEqual(["模型训练", "自我博弈"]);

    const candidate = objectById("obj-candidate");
    expect(candidate?.title).toBe("候选条目");
    expect(candidate?.categoryCode).toBe(articleCode);
    expect(candidate?.revision).toBe(1);

    const repairs = handle.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "ingest.repair"))
      .all();
    expect(repairs).toHaveLength(2);
    const sponsorAudit = repairs.find((row) =>
      row.detail?.includes("ingest-sponsor"),
    );
    const auditDetail = JSON.parse(sponsorAudit?.detail ?? "{}") as {
      before?: { objectTitle?: string; categoryCode?: string };
      after?: { title?: string; categoryCode?: string };
    };
    expect(auditDetail.before?.objectTitle).toBe("Sponsor");
    expect(auditDetail.before?.categoryCode).toBe("github");
    expect(auditDetail.after?.title).toBe("mksglu/context-mode");
    expect(auditDetail.after?.categoryCode).toBe(toolsCode);

    const runs = handle.db.select().from(ingestRuns).all();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe("ok");
    expect(runs[0]?.reason).toContain("修复 2");
    const runAudits = handle.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "ingest.run"))
      .all();
    expect(runAudits).toHaveLength(1);

    // 已经修好的草稿再跑一次：只记录未变，不再改 revision。
    const sponsorRevision = sponsor?.revision;
    const hfRevision = hf?.revision;
    const second = await repairIngestDrafts(handle.db, actor, {
      now: NOW,
      bridgeClient: new FakeBridge(),
      deps: { chat: fakeChat(), model: "fake" },
    });
    expect(second.checked).toBe(2);
    expect(second.repaired).toBe(0);
    expect(second.unchanged).toBe(2);
    expect(second.failed).toBe(0);
    expect(objectById("obj-sponsor")?.revision).toBe(sponsorRevision);
    expect(objectById("obj-hf")?.revision).toBe(hfRevision);
  });

  it("目标仓库已有独立条目时保留原赞助链接并记 duplicateOf", async () => {
    seedDraftObject({
      id: "obj-canonical",
      title: "mksglu/context-mode",
      categoryCode: toolsCode,
      revision: 1,
    });
    seedIngestDraft({
      id: "ingest-canonical",
      source: "github_trending",
      url: "https://github.com/mksglu/context-mode",
      urlKey: "https://github.com/mksglu/context-mode",
      title: "mksglu/context-mode",
      summary: "Free, local plugin that keeps tool output out of your coding agent's context window.",
      categoryCode: toolsCode,
      tagsJson: JSON.stringify(["插件"]),
      draftObjectId: "obj-canonical",
      status: "candidate",
    });

    const report = await repairIngestDrafts(handle.db, actor, {
      now: NOW,
      bridgeClient: new FakeBridge(),
      deps: { chat: fakeChat(), model: "fake" },
    });

    expect(report.status).toBe("ok");
    expect(report.repaired).toBe(2);
    expect(report.failed).toBe(0);

    const sponsor = objectById("obj-sponsor");
    expect(sponsor?.title).toBe("mksglu/context-mode");
    expect(sponsor?.categoryCode).toBe(toolsCode);
    expect(objectTagLabels("obj-sponsor")).toEqual(["本地优先", "插件"].sort());

    // URL 已属于另一条独立条目：旧草稿保留原赞助链接，不抢占唯一键。
    const sponsorItem = ingestById("ingest-sponsor");
    expect(sponsorItem?.title).toBe("mksglu/context-mode");
    expect(sponsorItem?.url).toBe("https://github.com/sponsors/mksglu");
    expect(sponsorItem?.urlKey).toBe("https://github.com/sponsors/mksglu");
    expect(sponsorItem?.categoryCode).toBe(toolsCode);

    // 独立条目本身完全不动。
    const canonical = objectById("obj-canonical");
    expect(canonical?.title).toBe("mksglu/context-mode");
    expect(canonical?.revision).toBe(1);
    expect(ingestById("ingest-canonical")?.url).toBe(
      "https://github.com/mksglu/context-mode",
    );

    const sponsorAudit = handle.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "ingest.repair"))
      .all()
      .find((row) => row.detail?.includes("ingest-sponsor"));
    const detail = JSON.parse(sponsorAudit?.detail ?? "{}") as {
      duplicateOf?: { ingestItemId?: string };
      after?: { url?: string };
    };
    expect(detail.after?.url).toBe("https://github.com/sponsors/mksglu");
    expect(detail.duplicateOf?.ingestItemId).toBe("ingest-canonical");

    // 再跑一次仍幂等：标题已是 owner/repo，不再重新解析或改 revision。
    const sponsorRevision = objectById("obj-sponsor")?.revision;
    const second = await repairIngestDrafts(handle.db, actor, {
      now: NOW,
      bridgeClient: new FakeBridge(),
      deps: { chat: fakeChat(), model: "fake" },
    });
    expect(second.repaired).toBe(0);
    expect(second.unchanged).toBe(2);
    expect(objectById("obj-sponsor")?.revision).toBe(sponsorRevision);
  });

  it("多个同 owner 的 Trending 候选时按摘要选中真实仓库", () => {
    const wanted = {
      title: "mksglu/context-mode",
      url: "https://github.com/mksglu/context-mode",
      summary: "Free, local plugin that keeps tool output out of your coding agent's context window.",
    };
    const other = {
      title: "mksglu/other",
      url: "https://github.com/mksglu/other",
      summary: "A different project.",
    };
    expect(pickSponsorRepo("mksglu", wanted.summary, [other, wanted])).toEqual(wanted);
    expect(pickSponsorRepo("mksglu", "completely unrelated", [other, wanted])).toBeNull();
    expect(sponsorOwnerFromUrl("https://github.com/sponsors/mksglu")).toBe("mksglu");
    expect(sponsorOwnerFromUrl("https://github.com/mksglu/context-mode")).toBeNull();
  });
});
