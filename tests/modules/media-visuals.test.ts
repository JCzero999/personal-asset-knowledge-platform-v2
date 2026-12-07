import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import {
  buildEpisodeVisuals,
  createEpisode,
  generateEpisodeVisuals,
  listCopies,
  planVisuals,
  prepareCopies,
  publishEpisode,
  replaceVisualPlaceholders,
  resolveChromePath,
  visualHtmlProblems,
  type EpisodeVisualGenerator,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
} from "../../src/modules/media";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const actor = {
  sub: "owner-visuals",
  userId: "owner-visuals",
  permissions: ["settings:write", "system:read"],
};

const deps = {
  wechatArticle: async (input: { bodyMarkdown: string }) => input.bodyMarkdown,
  visuals: false as const,
};

const sample = {
  title: "应届生转行简历初筛通过法",
  topicText: "简历怎么写才能过初筛",
  bodyMarkdown: `# 应届生转行简历初筛通过法

### 第 1 步 锁定岗位
抄下岗位名和前 5 条要求，放在文档顶部。

### 第 2 步 拆关键词
8 条要求拆成 8–15 个词，都要能在原文找到。

### 第 3 步 找证据
每个词配 1 条真实经历：做了什么、用了什么、结果多少。

### 第 4 步 控制篇幅
压到 1 页，只留教育、经历、技能三块。

投之前核对：6 项全过再投；没有数字的经历补上结果；别写空话。`,
};

const temporaryDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

/** 最小合法 PNG 头；幂等单测只需要尺寸可读，不需要真实像素。 */
function fakePng(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a", "hex").copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  Buffer.from("IHDR", "ascii").copy(buffer, 12);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

class FakeBridge implements MediaBridge {
  calls: PublishJob[] = [];

  async publish(job: PublishJob): Promise<PublishResult> {
    this.calls.push(job);
    return { ok: true, externalUrl: `https://example.com/${job.jobId}` };
  }
}

afterAll(() => {
  for (const dir of temporaryDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("每期封面与正文图", () => {
  it("模板输出不带 Markdown 记号、方块字符，h2 不超过 2 个", () => {
    const specs = planVisuals(sample);
    expect(specs.map((spec) => spec.kind)).toEqual([
      "cover",
      "cover-wechat",
      "flow",
      "data",
    ]);
    for (const spec of specs) {
      expect(visualHtmlProblems(spec.html)).toEqual([]);
      expect((spec.html.match(/<h2[\s>]/g) ?? []).length).toBeLessThanOrEqual(2);
      expect(spec.html).not.toContain("**");
      expect(spec.html).not.toContain("□");
      expect(spec.html).not.toContain("{{");
    }
  });

  it("正文里的加粗、复选框和方块字符不会带进图片", () => {
    const [cover] = planVisuals({
      title: "**加粗标题**",
      topicText: "- [ ] 待办 □ 方框",
      bodyMarkdown: "# 标题\n\n## 小标题\n\n**重点**：先改最近一段。\n\n- [ ] 自查 □",
    });
    expect(visualHtmlProblems(cover.html)).toEqual([]);
    expect(cover.html).not.toContain("**");
    expect(cover.html).not.toContain("[ ]");
    expect(cover.html).not.toContain("□");
  });

  it("图片占位替换成真实路径，不留 {{flow}} / {{visual:data}}", () => {
    const body = [
      "开头一段。",
      "![6 步流程图]({{flow}})",
      "中间一段。",
      "![关键数据]({{visual:data}})",
      "结尾。",
    ].join("\n\n");
    const replaced = replaceVisualPlaceholders(body, {
      flow: "data/ops/media-assets/episodes/e1/flow.png",
      secondary: "data/ops/media-assets/episodes/e1/data.png",
    });
    expect(replaced).toContain("(data/ops/media-assets/episodes/e1/flow.png)");
    expect(replaced).toContain("(data/ops/media-assets/episodes/e1/data.png)");
    expect(replaced).not.toContain("{{");
  });

  it("找不到 Chrome 时降级为 manual，并说明 CHROME_PATH，不抛异常", async () => {
    const resolution = resolveChromePath({ CHROME_PATH: "Z:/definitely-not/chrome.exe" }, "win32");
    expect(resolution.path).toBeNull();
    expect(resolution.reason).toContain("CHROME_PATH");

    const result = await buildEpisodeVisuals(
      { episodeId: "no-chrome", content: sample },
      { outputRoot: tempDir("media-visuals-nochrome-"), chromePath: null },
    );
    expect(result.status).toBe("manual");
    expect(result.reason).toContain("CHROME_PATH");
    expect(result.rendered).toBe(0);
    expect(result.assets).toEqual([]);
  });

  it("内容 hash 未变时跳过重复渲染，内容变了才重画", async () => {
    const outputRoot = tempDir("media-visuals-idem-");
    let runs = 0;
    const runner = async (input: {
      pngPath: string;
      width: number;
      height: number;
    }) => {
      runs += 1;
      writeFileSync(input.pngPath, fakePng(input.width, input.height));
    };

    const first = await buildEpisodeVisuals(
      { episodeId: "idem", content: sample },
      { outputRoot, runner, chromePath: null },
    );
    expect(first.status).toBe("built");
    expect(first.rendered).toBe(4);
    expect(runs).toBe(4);

    const second = await buildEpisodeVisuals(
      { episodeId: "idem", content: sample },
      { outputRoot, runner, chromePath: null },
    );
    expect(second.status).toBe("unchanged");
    expect(second.rendered).toBe(0);
    expect(runs).toBe(4);

    const changed = await buildEpisodeVisuals(
      {
        episodeId: "idem",
        content: { ...sample, bodyMarkdown: `${sample.bodyMarkdown}\n\n再补一句。` },
      },
      { outputRoot, runner, chromePath: null },
    );
    expect(changed.status).toBe("built");
    expect(runs).toBe(8);
  });

  it("生成结果写回各平台文案：小红书带封面，公众号封面单独、正文无占位", async () => {
    const handle: DatabaseHandle = openDatabase({ file: ":memory:" });
    try {
      const episode = await createEpisode(handle.db, actor, {
        sourceKind: "free",
        title: sample.title,
        topicText: sample.topicText,
        bodyMarkdown: sample.bodyMarkdown,
      });
      await prepareCopies(handle.db, actor, episode.id, { deps });

      const outputRoot = tempDir("media-visuals-db-");
      const runner = async (input: {
        pngPath: string;
        width: number;
        height: number;
      }) => {
        writeFileSync(input.pngPath, fakePng(input.width, input.height));
      };
      const result = await generateEpisodeVisuals(handle.db, actor, episode.id, {
        outputRoot,
        runner,
        chromePath: null,
      });
      expect(result.status).toBe("built");

      const copies = listCopies(handle.db, episode.id);
      const xhs = copies.find((copy) => copy.platform === "xiaohongshu")!;
      const mp = copies.find((copy) => copy.platform === "wechat_mp")!;

      expect(xhs.coverPath?.endsWith("/cover.png")).toBe(true);
      expect(xhs.images).toHaveLength(3);
      expect(xhs.images[0]).toBe(xhs.coverPath);
      expect(xhs.images[1]?.endsWith("/flow.png")).toBe(true);

      expect(mp.coverPath?.includes("/cover-wechat-")).toBe(true);
      expect(mp.coverPath?.endsWith(".png")).toBe(true);
      expect(mp.images).toHaveLength(2);
      expect(mp.images[0]?.endsWith("/flow.png")).toBe(true);
      expect(mp.images[1]?.endsWith("/data.png")).toBe(true);
      expect(mp.body).not.toContain("{{");
      expect(mp.body).toContain(".png");

      // 抖音图文复用同一组 3:4 封面与正文图（ADR-082）。
      const douyin = copies.find((copy) => copy.platform === "douyin")!;
      expect(douyin.coverPath?.endsWith("/cover.png")).toBe(true);
      expect(douyin.images).toHaveLength(3);
      expect(douyin.images[0]).toBe(douyin.coverPath);

      const again = await generateEpisodeVisuals(handle.db, actor, episode.id, {
        outputRoot,
        runner,
        chromePath: null,
      });
      expect(again.status).toBe("unchanged");
      expect(listCopies(handle.db, episode.id).find((copy) => copy.platform === "wechat_mp")?.images)
        .toEqual(mp.images);
    } finally {
      handle.close();
    }
  });

  it("自动发布缺封面时停在 manual，不调用桥接", async () => {
    const handle = openDatabase({ file: ":memory:" });
    try {
      const episode = await createEpisode(handle.db, actor, {
        sourceKind: "free",
        title: sample.title,
        topicText: sample.topicText,
        bodyMarkdown: sample.bodyMarkdown,
      });
      await prepareCopies(handle.db, actor, episode.id, { deps });

      const noChrome: EpisodeVisualGenerator = async () => ({
        status: "manual",
        reason: "没有找到本机 Chrome",
        dir: "",
        contentHash: "",
        assets: [],
        coverPath: null,
        wechatCoverPath: null,
        flowPath: null,
        secondaryPath: null,
        rendered: 0,
      });
      const bridge = new FakeBridge();
      const outcome = await publishEpisode(handle.db, actor, episode.id, {
        mode: "auto",
        bridge,
        visuals: noChrome,
      });

      expect(outcome.manual).toBe(3);
      expect(outcome.published).toBe(0);
      expect(bridge.calls).toHaveLength(0);
      expect(outcome.reason).toContain("Chrome");
      expect(
        listCopies(handle.db, episode.id).every(
          (copy) => copy.status === "manual" && copy.error?.includes("Chrome"),
        ),
      ).toBe(true);
    } finally {
      handle.close();
    }
  });
});

const chrome = resolveChromePath();

describe.skipIf(!chrome.path)("真实 Chrome 渲染", () => {
  it(
    "把四张图截成正确尺寸的 PNG",
    async () => {
      const outputRoot = tempDir("media-visuals-real-");
      const result = await buildEpisodeVisuals(
        { episodeId: "real-render", content: sample },
        { outputRoot },
      );
      expect(result.status).toBe("built");
      expect(result.assets).toHaveLength(4);
      for (const asset of result.assets) {
        const buffer = readFileSync(asset.absolutePath);
        const size = pngSize(buffer);
        expect(size).toEqual({ width: asset.width, height: asset.height });
      }
      // 测试输出里保留路径，方便把真实产物写进报告。
      console.info(`[media-visuals] real render: ${result.dir}`);
    },
    120_000,
  );
});
