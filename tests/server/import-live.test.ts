import { existsSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";
import { objects } from "../../src/server/db/schema";
import { createRagflowClientFromEnv } from "../../src/server/adapters/ragflow";
import { SqliteContentStore } from "../../src/server/repositories/sqlite-content-store";
import {
  advanceImportOnce,
  createImportJob,
  getImportJob,
  uploadImportItem,
} from "../../src/server/services/import-service";
import { pollParsingOnce } from "../../src/server/services/parse-service";
import { getObject } from "../../src/server/services/object-service";
import { actor } from "../helpers/actor";

/**
 * 批量导入实机验收（ADR-032）：真 RAGFlow + 真模型，临时库，不碰 data/app.db。
 *
 * 只有本机配好 RAGFlow 与大模型、并以 `IMPORT_LIVE=1` 显式开启时才真跑，
 * 否则整套跳过——默认测试不连网、不烧模型额度。跑完删掉自己在 RAGFlow
 * 里建的文档，避免污染语义检索。
 */

function loadEnvFile(file: string): void {
  if (!existsSync(file)) return;

  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!match) continue;
    const value = match[2].replace(/^["']|["']$/g, "");
    if (value && process.env[match[1]] === undefined) {
      process.env[match[1]] = value;
    }
  }
}

loadEnvFile(path.resolve(".env"));
loadEnvFile(path.resolve(".env.local"));

const ready =
  process.env.IMPORT_LIVE === "1" &&
  Boolean(
    process.env.RAGFLOW_BASE_URL?.trim() &&
      process.env.RAGFLOW_API_KEY?.trim() &&
      process.env.SETTINGS_ENC_KEY?.trim(),
  );

const FILES: Array<{ name: string; mime: string; body: string }> = [
  {
    name: "选题四象限法.md",
    mime: "text/markdown",
    body: [
      "# 选题四象限法",
      "",
      "把选题按「需求强度」和「差异度」两个维度切分，可以得到四个象限。",
      "",
      "第一象限是需求强、差异度高，属于最值得优先投入的资源位。这类选题的读者本身就着急找答案，而市面上给出的答案又不够好，只要交付质量过硬，就能同时拿到口碑和转化。判断标准很具体：有没有人主动来问、现有内容有没有被抱怨太浅、能不能在一个交付周期内做出明显更好的版本。",
      "",
      "第二象限是需求强、差异度低，题目大家都想做、做法也大同小异。这类选题不靠创意取胜，靠的是执行密度和渠道覆盖：更完整的案例、更快的更新、更稳定的交付节奏。它的风险是很容易陷入同质化竞争，所以要用「能不能持续供给」来判断要不要接。",
      "",
      "第三象限是需求弱、差异度高，适合小成本试验。做完之后先看有没有人愿意为它付费或转发，再决定要不要追加投入；没有反馈就果断收手，不要因为「已经做了很多」而继续加码。",
      "",
      "第四象限是需求弱、差异度也低，应当直接放弃。放弃不是浪费，而是把有限的时间留给前三象限；真正拖垮产出节奏的，往往就是这些看起来「顺手就能做」的选题。",
    ].join("\n"),
  },
  {
    name: "开课检查清单.txt",
    mime: "text/plain",
    body: [
      "开课检查清单",
      "",
      "开课前逐项确认，顺序是先内后外：先确认课程目标与受众，再检查素材、演练和备份方案，最后确认通知、场地与设备。任何一项没打勾都不开课，因为开课后补救的成本远高于提前十分钟检查。",
      "",
      "素材检查包括讲义、示例文件、演示账号和备用录屏。演练检查是在开课前完整走一遍核心环节，确认每一步的耗时与预期一致；如果某一步明显超时，就要当场删减内容而不是指望现场提速。备份方案指网络断了用什么、主讲设备坏了用谁的、演示环境挂了切哪个环境，每一项都要有明确的人和明确的动作。",
      "",
      "通知检查要覆盖开课时间、进入方式、课前准备和常见问题；场地检查要覆盖网络、投屏、电源和备用座位。清单的价值不在于长，而在于每一项都能在出问题前被检查到，并且每次复盘后只增补真正踩过的坑，把经验变成下一次的默认动作。",
    ].join("\n"),
  },
  {
    name: "复盘方法速览.html",
    mime: "text/html",
    body: [
      "<html><head><meta charset=\"utf-8\"><title>复盘方法速览</title></head><body>",
      "<h1>复盘方法速览</h1>",
      "<p>复盘分四步：回顾目标、对照结果、分析原因、总结规律。每一步都要留下书面记录，否则经验只停留在感觉层面，下一次还会在同一个地方失手。回顾目标时要写下当初的具体预期，而不是事后重新解释目标；对照结果要用数据说话，把「感觉还行」换成可核对的指标。</p>",
      "<p>分析原因时区分可控因素与不可控因素。可控的写进下一次的做法，不可控的写进风险清单；不要在不可控因素上反复追责，那只会让团队在下一次复盘时回避真问题。总结规律要求把结论写成一句可以直接执行的话，例如「开课前 48 小时必须完成一次完整演练」，而不是「以后要更重视演练」。</p>",
      "<p>复盘的对象是一次具体的交付，不是整条业务线；范围越小，结论越能直接变成动作。如果一次交付里出现了三个互不相关的问题，就拆成三次复盘，每次只解决一个，否则结论会互相稀释，最后一条也落不了地。</p>",
      "</body></html>",
    ].join(""),
  },
];

describe.skipIf(!ready)("批量导入实机验收", () => {
  let handle: DatabaseHandle;
  let dbFile = "";
  const createdDocs: Array<{ datasetId: string; documentId: string }> = [];

  beforeAll(() => {
    const dir = path.join(os.tmpdir(), `pakp-import-live-${Date.now()}`);
    rmSync(dir, { recursive: true, force: true });
    dbFile = path.join(dir, "app.db");
    handle = openDatabase({ file: dbFile });

    // 借生产库里已保存的大模型配置（同一把 SETTINGS_ENC_KEY 加密），
    // 这样跑的就是用户实际在用的模型，而不是测试环境的空配置。
    const realPath = path.resolve("data", "app.db");
    if (existsSync(realPath)) {
      const real = new Database(realPath, { readonly: true });
      const rows = real
        .prepare("select key, value_encrypted, updated_at, updated_by from settings")
        .all() as Array<{
        key: string;
        value_encrypted: string;
        updated_at: string;
        updated_by: string | null;
      }>;
      real.close();

      const insert = handle.sqlite.prepare(
        `insert into settings (key, value_encrypted, updated_at, updated_by)
         values (?, ?, ?, ?)
         on conflict(key) do nothing`,
      );
      for (const row of rows) {
        insert.run(row.key, row.value_encrypted, row.updated_at, row.updated_by);
      }
    }
  });

  afterAll(async () => {
    // 先把自己建进 RAGFlow 的文档删掉，再关库删文件。
    if (ready) {
      const client = createRagflowClientFromEnv(process.env);
      for (const doc of createdDocs) {
        await client.deleteDocument(doc.datasetId, doc.documentId).catch(() => undefined);
      }
    }
    handle?.close();
    if (dbFile) rmSync(path.dirname(dbFile), { recursive: true, force: true });
  });

  it(
    "三份文件跑完上传→解析→转 Markdown→分类→提炼，草稿落外库",
    async () => {
      const owner = actor("live-import-e2e");
      const job = createImportJob(handle.db, owner, { name: "实机验收" });

      for (const file of FILES) {
        const form = new FormData();
        form.append("file", new Blob([file.body], { type: file.mime }), file.name);
        await uploadImportItem(handle.db, owner, job.id, form, {});
      }

      const deadline = Date.now() + 8 * 60 * 1_000;
      let rounds = 0;

      while (Date.now() < deadline) {
        rounds += 1;
        await pollParsingOnce(handle.db).catch((error) => {
          console.error("[live] 解析轮询失败", error);
        });
        const result = await advanceImportOnce(handle.db, {});
        if (!result.advanced) {
          const detail = getImportJob(handle.db, owner, job.id);
          if (detail.items.every((item) => ["done", "failed", "skipped"].includes(item.stage))) {
            break;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }

      const { job: finalJob, items } = getImportJob(handle.db, owner, job.id);
      console.log("[live] 结束", {
        rounds,
        status: finalJob.status,
        stages: items.map((item) => `${item.filename}:${item.stage}`),
        summary: finalJob.summary,
        items: items.map((item) => ({
          file: item.filename,
          error: item.error,
          category: item.aiCategory,
          tags: item.aiTags,
          assets: item.assetsCreated,
        })),
      });

      const store = new SqliteContentStore(handle.db);
      for (const item of items) {
        if (!item.objectId) continue;
        for (const ref of await store.listByOwner("work", item.objectId)) {
          createdDocs.push({ datasetId: ref.datasetId, documentId: ref.documentId });
        }
      }

      expect(items).toHaveLength(FILES.length);
      expect(items.filter((item) => item.stage === "failed")).toEqual([]);
      expect(finalJob.status).toBe("done");
      expect(finalJob.summary.modelCalls).toBeGreaterThanOrEqual(items.length);

      for (const item of items) {
        expect(item.objectId).toBeTruthy();
        const draftRow = handle.db
          .select()
          .from(objects)
          .where(eq(objects.id, item.objectId!))
          .get();

        expect(draftRow).toBeTruthy();
        expect(draftRow!.type).toBe("work");
        expect(draftRow!.library).toBe("external");
        expect(draftRow!.status).toBe("draft");
        expect(draftRow!.origin).toBe("imported");
        expect(draftRow!.source).toBe("imported");

        const draft = await getObject(handle.db, owner.sub, item.objectId!);
        expect(draft.tags).toContain("批量导入");

        const refs = await store.listByOwner("work", draft.id);
        expect(refs.some((ref) => ref.role === "primary" && ref.parseStatus === "succeeded")).toBe(
          true,
        );

        // 非纯文本要有原文件作附件，并把分块拼成 Markdown 主内容。
        if (!/\.(md|markdown|txt)$/i.test(item.filename)) {
          expect(refs.some((ref) => ref.role === "attachment")).toBe(true);
          const primary = refs.find((ref) => ref.role === "primary");
          expect(primary?.documentName ?? "").toMatch(/\.md$/i);
        }
      }

      // 至少有一份被模型分类到具体类别（分类不可用时会是 null，这里要求真跑通）。
      expect(items.some((item) => item.aiCategory !== null)).toBe(true);
      // 提炼真的产出资产，且总结里的数字与逐条累计一致。
      expect(items.reduce((sum, item) => sum + item.assetsCreated, 0)).toBeGreaterThan(0);
      expect(
        items.reduce((sum, item) => sum + item.assetsCreated, 0),
      ).toBe(finalJob.summary.assetsCreated);

      const assets = handle.db
        .select()
        .from(objects)
        .where(eq(objects.type, "asset"))
        .all();
      expect(assets.length).toBe(finalJob.summary.assetsCreated);
    },
    9 * 60 * 1_000,
  );
});
