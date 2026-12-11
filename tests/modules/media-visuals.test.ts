import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import {
  buildEpisodeVisuals,
  collectVisualPoints,
  createEpisode,
  generateEpisodeVisuals,
  listCopies,
  planVisualDeck,
  planVisuals,
  prepareCopies,
  publishEpisode,
  replaceVisualPlaceholders,
  resolveChromePath,
  reviewVisualDeckBlind,
  visualCardProblems,
  visualHtmlProblems,
  visualPreviewProblems,
  type EpisodeVisualGenerator,
  type MediaBridge,
  type PublishJob,
  type PublishResult,
  type VisualBuildResult,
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

/** 有足够要点的理论类样例；图卡应该能独立读懂。 */
const sample = {
  title: "AI-Native：一个人跑完全栈",
  topicText: "智能体先锋队",
  bodyMarkdown: `# AI-Native：一个人跑完全栈

## 一句话观点

AI-Native 不是多用几个工具，而是把任务拆给智能体先锋队，一个人跑完从想法到上线的闭环。

## 为什么成立

- 一个智能体只负责一件事，边界清楚，结果才可验收。
- 输入和输出提前写死，交接不靠对话上下文。
- 做完一步只把验收过的产物交给下一步，失败能定位到具体一步。
- 每加一个智能体，先问它替掉了哪个动作；替不掉就不加。

## 怎么用在手上

1. 先定一个你真在做的小目标，别贪大。
2. 把目标拆成能单独验证的小段，一段只干一件事。
3. 每段写清输入、输出和验收标准。
4. 跑通一条完整闭环，再谈优化。

## 一句话带走

智能体数量不是目标，闭环跑通才是。

一个人也能顶一个队。
`,
};

/** 只有标题和一句口号的薄素材。 */
const thin = {
  title: "AI-Native_个人全栈开发哲学_V7.1",
  topicText: "智能体先锋队",
  bodyMarkdown: "# AI-Native_个人全栈开发哲学_V7.1\n\n智能体先锋队",
};

const temporaryDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

/** 最小合法 PNG 头；单测只需要尺寸可读，不需要真实像素。 */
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

function fakeRunner(counter?: { runs: number }) {
  return async (input: { pngPath: string; width: number; height: number }) => {
    if (counter) counter.runs += 1;
    writeFileSync(input.pngPath, fakePng(input.width, input.height));
  };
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

describe("图卡规划", () => {
  it("够 3 条要点时固定出封面 + 观点 / 论据 / 应用 / 总结", () => {
    const deck = planVisualDeck(sample);
    expect(deck.status).toBe("ready");
    expect(deck.pointCount).toBeGreaterThanOrEqual(3);
    expect(deck.cards.map((card) => card.kind)).toEqual([
      "cover",
      "cover-wechat",
      "viewpoint",
      "evidence",
      "application",
      "summary",
    ]);

    const contentCards = deck.cards.filter((card) => card.kind !== "cover" && card.kind !== "cover-wechat");
    const titles = [
      deck.cards.find((card) => card.kind === "cover")!.title,
      ...contentCards.map((card) => card.title),
    ];
    expect(new Set(titles).size).toBe(titles.length);
    for (const card of contentCards) {
      expect(card.title.length).toBeLessThanOrEqual(14);
      expect(card.lines.length).toBeGreaterThanOrEqual(2);
      expect(card.lines.length).toBeLessThanOrEqual(4);
      for (const line of card.lines) {
        expect(line.length).toBeLessThanOrEqual(20);
        expect(line).not.toBe(card.title);
      }
      expect(card.closing.length).toBeGreaterThan(0);
      expect(visualCardProblems(card)).toEqual([]);
    }
  });

  it("只有标题和一句口号时不出图，标 needs-source", () => {
    expect(collectVisualPoints(thin.bodyMarkdown).length).toBeLessThan(3);
    const deck = planVisualDeck(thin);
    expect(deck.status).toBe("needs-source");
    expect(deck.reason).toContain("至少 3 条");
    expect(deck.cards).toEqual([]);
  });

  it("空壳图判定：只有标题、要点不够、行太长都会报出来", () => {
    expect(
      visualCardProblems({
        kind: "viewpoint",
        kicker: "观点",
        title: "一个人跑完",
        lines: ["只有一句"],
        closing: "",
      }).length,
    ).toBeGreaterThan(0);
    expect(
      visualCardProblems({
        kind: "viewpoint",
        kicker: "观点",
        title: "这一行主标题明显超过十四个字了",
        lines: ["第一行要点", "第二行要点"],
        closing: "收束。",
      }),
    ).toContain("主标题 15 字，超过 14 字");
    expect(
      visualCardProblems({
        kind: "evidence",
        kicker: "论据",
        title: "为什么成立",
        lines: ["这一行要点明显真的超过二十个字，需要被拦下来", "第二行要点"],
        closing: "收束。",
      }).some((problem) => problem.includes("超过 20 字")),
    ).toBe(true);
  });

  it("HTML 没有 Markdown 记号、占位符，字号都不小于 40px", () => {
    const specs = planVisuals(sample);
    expect(specs.map((spec) => spec.kind)).toEqual([
      "cover",
      "cover-wechat",
      "viewpoint",
      "evidence",
      "application",
      "summary",
    ]);
    for (const spec of specs) {
      expect(visualHtmlProblems(spec.html)).toEqual([]);
      expect(spec.html).not.toContain("**");
      expect(spec.html).not.toContain("□");
      expect(spec.html).not.toContain("{{");
      if (spec.kind !== "cover-wechat") {
        expect(spec.height).toBeLessThanOrEqual(1440);
        expect(spec.height).not.toBe(1620);
      }
    }
  });

  it("一个陌生人只看图卡也能得到主题、判断、理由和动作", () => {
    const deck = planVisualDeck(sample);
    const review = reviewVisualDeckBlind(deck.cards);
    expect(review.status).toBe("passed");
    expect(review.score).toBeGreaterThanOrEqual(72);
    expect(review.missing).toEqual([]);
    expect(review.gains.length).toBeGreaterThanOrEqual(3);
  });

  it("少角色或占位句的图卡会被第三者复核打回", () => {
    const cards = planVisualDeck(sample).cards.filter(
      (card) => card.kind !== "application" && card.kind !== "evidence",
    );
    const review = reviewVisualDeckBlind([
      ...cards,
      {
        kind: "summary",
        kicker: "总结",
        title: "一句话带走",
        lines: ["先补正文要点", "再生成配图"],
        closing: "",
      },
    ]);
    expect(review.status).toBe("failed");
    expect(review.missing.join(" ")).toContain("缺少应用卡");
  });
});

describe("生成与自检", () => {
  it("正文要点不足时不启动渲染器，不写 manifest", async () => {
    const outputRoot = tempDir("media-visuals-thin-");
    const counter = { runs: 0 };
    const result = await buildEpisodeVisuals(
      { episodeId: "thin", content: thin },
      { outputRoot, runner: fakeRunner(counter), chromePath: null },
    );
    expect(result.status).toBe("needs-source");
    expect(result.rendered).toBe(0);
    expect(counter.runs).toBe(0);
    expect(result.assets).toEqual([]);
    expect(existsSync(path.join(result.dir, "manifest.json"))).toBe(false);
  });

  it("内容 hash 未变时跳过重复渲染，内容变了才重画", async () => {
    const outputRoot = tempDir("media-visuals-idem-");
    const counter = { runs: 0 };

    const first = await buildEpisodeVisuals(
      { episodeId: "idem", content: sample },
      { outputRoot, runner: fakeRunner(counter), chromePath: null },
    );
    expect(first.status).toBe("built");
    expect(first.rendered).toBe(6);
    expect(first.cards).toHaveLength(6);
    expect(first.review?.status).toBe("passed");
    expect(counter.runs).toBe(6);

    const second = await buildEpisodeVisuals(
      { episodeId: "idem", content: sample },
      { outputRoot, runner: fakeRunner(counter), chromePath: null },
    );
    expect(second.status).toBe("unchanged");
    expect(second.rendered).toBe(0);
    expect(counter.runs).toBe(6);

    const changed = await buildEpisodeVisuals(
      {
        episodeId: "idem",
        content: { ...sample, bodyMarkdown: `${sample.bodyMarkdown}\n\n再补一条：每步都留一条记录。` },
      },
      { outputRoot, runner: fakeRunner(counter), chromePath: null },
    );
    expect(changed.status).toBe("built");
    expect(counter.runs).toBe(12);
  });

  it("第三者复核没过时标 needs-review，图仍可在预览里看到", async () => {
    const outputRoot = tempDir("media-visuals-review-");
    const result = await buildEpisodeVisuals(
      { episodeId: "review-fail", content: sample },
      {
        outputRoot,
        runner: fakeRunner(),
        chromePath: null,
        reviewer: () => ({
          status: "failed",
          score: 51,
          dimensions: [],
          gains: ["只知道一个标题"],
          missing: ["读完不知道论据和下一步"],
          reviewer: "rule",
          reason: "未通过（51/100）：读完不知道论据和下一步",
        }),
      },
    );
    expect(result.status).toBe("needs-review");
    expect(result.reason).toContain("未通过");
    expect(result.cards).toHaveLength(6);
    expect(visualPreviewProblems(result)).toContain("未通过（51/100）：读完不知道论据和下一步");
    expect(existsSync(path.join(result.dir, "manifest.json"))).toBe(true);
  });

  it("找不到 Chrome 时降级为 manual，并说明 CHROME_PATH，不抛异常", async () => {
    const resolution = resolveChromePath({ CHROME_PATH: "Z:/definitely-not/chrome.exe" }, "win32");
    expect(resolution.path).toBeNull();
    expect(resolution.reason).toContain("CHROME_PATH");

    const outputRoot = tempDir("media-visuals-nochrome-");
    const result = await buildEpisodeVisuals(
      { episodeId: "no-chrome", content: sample },
      { outputRoot, chromePath: null },
    );
    expect(result.status).toBe("manual");
    expect(result.reason).toContain("CHROME_PATH");
    expect(result.rendered).toBe(0);
    expect(result.assets).toEqual([]);
  });

  it("图片占位替换成真实路径，不留 {{flow}} / {{visual:data}}", () => {
    const body = [
      "开头一段。",
      "![观点卡]({{flow}})",
      "中间一段。",
      "![论据卡]({{visual:data}})",
      "结尾。",
    ].join("\n\n");
    const replaced = replaceVisualPlaceholders(body, {
      flow: "data/ops/media-assets/episodes/e1/viewpoint.png",
      secondary: "data/ops/media-assets/episodes/e1/evidence.png",
    });
    expect(replaced).toContain("(data/ops/media-assets/episodes/e1/viewpoint.png)");
    expect(replaced).toContain("(data/ops/media-assets/episodes/e1/evidence.png)");
    expect(replaced).not.toContain("{{");
  });
});

describe("写回与发布门", () => {
  it("生成结果写回各平台文案：小红书带封面和四张内容卡，公众号封面单独", async () => {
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
      const result = await generateEpisodeVisuals(handle.db, actor, episode.id, {
        outputRoot,
        runner: fakeRunner(),
        chromePath: null,
      });
      expect(result.status).toBe("built");

      const copies = listCopies(handle.db, episode.id);
      const xhs = copies.find((copy) => copy.platform === "xiaohongshu")!;
      const mp = copies.find((copy) => copy.platform === "wechat_mp")!;

      expect(xhs.coverPath?.endsWith("/cover.png")).toBe(true);
      expect(xhs.images).toHaveLength(5);
      expect(xhs.images[0]).toBe(xhs.coverPath);
      expect(xhs.images[1]?.endsWith("/viewpoint.png")).toBe(true);
      expect(xhs.images[4]?.endsWith("/summary.png")).toBe(true);

      expect(mp.coverPath?.includes("/cover-wechat-")).toBe(true);
      expect(mp.images).toHaveLength(4);
      expect(mp.images[0]?.endsWith("/viewpoint.png")).toBe(true);
      expect(mp.images[3]?.endsWith("/summary.png")).toBe(true);
      expect(mp.body).not.toContain("{{");
      expect(mp.body).toContain(".png");

      const douyin = copies.find((copy) => copy.platform === "douyin")!;
      expect(douyin.coverPath?.endsWith("/cover.png")).toBe(true);
      expect(douyin.images).toHaveLength(5);
      expect(douyin.images[0]).toBe(douyin.coverPath);

      const again = await generateEpisodeVisuals(handle.db, actor, episode.id, {
        outputRoot,
        runner: fakeRunner(),
        chromePath: null,
      });
      expect(again.status).toBe("unchanged");
      expect(listCopies(handle.db, episode.id).find((copy) => copy.platform === "wechat_mp")?.images)
        .toEqual(mp.images);
    } finally {
      handle.close();
    }
  });

  it("正文要点不足时，发布停在 manual，不调用桥接", async () => {
    const handle: DatabaseHandle = openDatabase({ file: ":memory:" });
    try {
      const episode = await createEpisode(handle.db, actor, {
        sourceKind: "free",
        title: thin.title,
        topicText: thin.topicText,
        bodyMarkdown: thin.bodyMarkdown,
      });
      await prepareCopies(handle.db, actor, episode.id, { deps });

      const bridge = new FakeBridge();
      const needsSource: EpisodeVisualGenerator = async () => ({
        status: "needs-source",
        reason: "正文只有 1 条可读要点，至少 3 条才能出图",
        dir: "",
        contentHash: "",
        assets: [],
        coverPath: null,
        wechatCoverPath: null,
        flowPath: null,
        secondaryPath: null,
        rendered: 0,
        cards: [],
        pointCount: 1,
        review: null,
        contentPaths: [],
      });
      const outcome = await publishEpisode(handle.db, actor, episode.id, {
        mode: "auto",
        bridge,
        visuals: needsSource,
      });
      expect(outcome.manual).toBe(3);
      expect(outcome.published).toBe(0);
      expect(outcome.reason).toContain("至少 3 条");
      expect(bridge.calls).toHaveLength(0);
    } finally {
      handle.close();
    }
  });

  it("第三者复核没过时，也不进发布流程", async () => {
    const handle: DatabaseHandle = openDatabase({ file: ":memory:" });
    try {
      const episode = await createEpisode(handle.db, actor, {
        sourceKind: "free",
        title: sample.title,
        topicText: sample.topicText,
        bodyMarkdown: sample.bodyMarkdown,
      });
      await prepareCopies(handle.db, actor, episode.id, { deps });

      const noReview: EpisodeVisualGenerator = async () => {
        const base: VisualBuildResult = {
          status: "needs-review",
          reason: "未通过（48/100）：读完不知道论据",
          dir: "",
          contentHash: "",
          assets: [],
          coverPath: null,
          wechatCoverPath: null,
          flowPath: null,
          secondaryPath: null,
          rendered: 0,
          cards: [],
          pointCount: 8,
          review: null,
          contentPaths: [],
        };
        return base;
      };
      const bridge = new FakeBridge();
      const outcome = await publishEpisode(handle.db, actor, episode.id, {
        mode: "auto",
        bridge,
        visuals: noReview,
      });
      expect(outcome.manual).toBe(3);
      expect(outcome.reason).toContain("未通过");
      expect(bridge.calls).toHaveLength(0);
    } finally {
      handle.close();
    }
  });

  it("预览门：缺卡片、没复核、文件缺失都不允许发布", async () => {
    const good = await buildEpisodeVisuals(
      { episodeId: "preview-good", content: sample },
      { outputRoot: tempDir("media-visuals-preview-"), runner: fakeRunner(), chromePath: null },
    );
    expect(visualPreviewProblems(good)).toEqual([]);

    const noReview: VisualBuildResult = { ...good, review: null };
    expect(visualPreviewProblems(noReview).join(" ")).toContain("第三者盲评");

    const noCards: VisualBuildResult = { ...good, cards: [] };
    expect(visualPreviewProblems(noCards).join(" ")).toContain("预览记录");

    const missingFile: VisualBuildResult = {
      ...good,
      assets: good.assets.map((asset) => ({ ...asset, path: `${asset.path}.missing` })),
      contentPaths: good.contentPaths.map((item) => `${item}.missing`),
    };
    expect(visualPreviewProblems(missingFile).join(" ")).toContain("配图文件不存在");
  });
});

const chrome = resolveChromePath();

describe.skipIf(!chrome.path)("真实 Chrome 渲染", () => {
  it(
    "把六张图截成正确尺寸的 PNG，并通过第三者盲评",
    async () => {
      const outputRoot = tempDir("media-visuals-real-");
      const result = await buildEpisodeVisuals(
        { episodeId: "real-render", content: sample },
        { outputRoot, force: true },
      );
      expect(result.status).toBe("built");
      expect(result.assets).toHaveLength(6);
      expect(result.review?.status).toBe("passed");
      for (const asset of result.assets) {
        const buffer = readFileSync(asset.absolutePath);
        const size = pngSize(buffer);
        expect(size).toEqual({ width: asset.width, height: asset.height });
        expect(size.height).toBeLessThanOrEqual(1440);
      }
      // 测试输出里保留路径，方便把真实产物写进报告。
      console.info(`[media-visuals] real render: ${result.dir}`);
    },
    180_000,
  );
});
