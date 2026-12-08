import { describe, expect, it } from "vitest";

import {
  analyzeStructure,
  classifyEnding,
  classifyOpening,
  normalizeStructureFeatures,
  type StructureSnapshot,
} from "../../src/modules/structure";
import {
  canonicalStructureUrl,
  structureFingerprint,
} from "../../src/modules/structure/logic/fingerprint";
import {
  isStructureItemUrl,
  parseWechatArticleUrl,
} from "../../src/modules/structure/logic/url-policy";

/**
 * 结构拆解纯函数（ADR-091）。
 *
 * fixture 是页面收敛出来的 snapshot（只含统计与首末段文字），
 * 不加载 DOM、不发请求；正文不进断言以外的任何地方。
 */

const snapshot: StructureSnapshot = {
  headingCounts: { h1: 0, h2: 2, h3: 5 },
  paragraphTexts: [
    "你是不是也遇到过：投了 80 份简历，一个面试都没有？",
    "先说结论：问题多半出在前三行。",
    "第 1 步，先锁定一个岗位。",
    "第 2 步，把要求拆成关键词。",
    "最后提醒：投之前核对岗位名称、关键词和数字结果。",
    "如果对你有用，点个收藏，下次改简历直接用。",
  ],
  imageCount: 3,
  imageRegions: { top: 1, middle: 1, bottom: 1 },
  listCount: 1,
  listItemCount: 4,
};

describe("结构特征提取", () => {
  it("从 fixture snapshot 读出段落、图片、清单与首尾类型", () => {
    const features = analyzeStructure(snapshot);
    expect(features.paragraphCount).toBe(6);
    expect(features.headingCounts).toEqual({ h1: 0, h2: 2, h3: 5 });
    expect(features.sectionCount).toBe(8);
    expect(features.imageCount).toBe(3);
    expect(features.imagePositions).toEqual(["top", "middle", "bottom"]);
    expect(features.listCount).toBe(1);
    expect(features.listItemCount).toBe(4);
    expect(features.openingType).toBe("question");
    expect(features.endingType).toBe("call");
    expect(features.pacing).toBe("short");
    expect(features.charCount).toBeGreaterThan(60);
    expect(features.avgParagraphChars).toBeGreaterThan(0);
  });

  it("空段落不会抛错，按 0 处理", () => {
    const features = analyzeStructure({
      headingCounts: { h1: 0, h2: 0, h3: 0 },
      paragraphTexts: ["", "   "],
      imageCount: 0,
      listCount: 0,
      listItemCount: 0,
    });
    expect(features.paragraphCount).toBe(0);
    expect(features.avgParagraphChars).toBe(0);
    expect(features.openingType).toBe("statement");
    expect(features.endingType).toBe("statement");
  });

  it("开头类型覆盖问句 / 清单 / 数字 / 故事 / 陈述", () => {
    expect(classifyOpening("为什么投了 80 份简历没人回？")).toBe("question");
    expect(classifyOpening("清单：应届生改简历的 5 个动作")).toBe("list");
    expect(classifyOpening("投了 80 份简历，只收到 1 个面试")).toBe("number");
    expect(classifyOpening("去年这个时候，我还在投简历。")).toBe("story");
    expect(classifyOpening("简历是求职的第一道门槛。")).toBe("statement");
  });

  it("结尾类型覆盖问句 / 号召 / 陈述", () => {
    expect(classifyEnding("你现在卡在哪一步？")).toBe("question");
    expect(classifyEnding("看完记得收藏，改简历时对照着用。")).toBe("call");
    expect(classifyEnding("这就是整个流程。")).toBe("statement");
  });

  it("校验桥接输出：坏数据抛错，好数据收敛", () => {
    const features = analyzeStructure(snapshot);
    expect(normalizeStructureFeatures(JSON.parse(JSON.stringify(features)))).toEqual(features);
    expect(() => normalizeStructureFeatures({ ...features, openingType: "瞎写" })).toThrow();
    expect(() => normalizeStructureFeatures({ ...features, paragraphCount: -1 })).toThrow();
    expect(() => normalizeStructureFeatures(null)).toThrow();
  });
});

describe("样本指纹与 URL 边界", () => {
  it("同一篇带不同 query 的链接指纹相同", () => {
    const a = structureFingerprint(
      "应届生转行简历初筛通过法",
      "https://mp.weixin.qq.com/s/abc123?scene=1&from=timeline#rd",
    );
    const b = structureFingerprint(
      "应届生 转行 简历初筛通过法！",
      "https://mp.weixin.qq.com/s/abc123/",
    );
    expect(a).toBe(b);
    expect(canonicalStructureUrl("https://mp.weixin.qq.com/s/abc123?x=1")).toBe(
      "https://mp.weixin.qq.com/s/abc123",
    );
  });

  it("只收各平台条目页，公众号只收公开文章", () => {
    expect(
      isStructureItemUrl("xiaohongshu", "https://www.xiaohongshu.com/explore/abc"),
    ).toBe(true);
    expect(isStructureItemUrl("douyin", "https://www.douyin.com/note/123")).toBe(true);
    expect(isStructureItemUrl("bilibili", "https://www.bilibili.com/video/BV1xx")).toBe(true);
    expect(isStructureItemUrl("wechat_mp", "https://mp.weixin.qq.com/s/abc")).toBe(true);

    expect(isStructureItemUrl("wechat_mp", "https://mp.weixin.qq.com/cgi-bin/home")).toBe(false);
    expect(isStructureItemUrl("xiaohongshu", "https://www.xiaohongshu.com/explore")).toBe(false);
    expect(isStructureItemUrl("bilibili", "https://search.bilibili.com/all?keyword=x")).toBe(false);
    expect(parseWechatArticleUrl("https://mp.weixin.qq.com/s/abc?scene=1")).toBe(
      "https://mp.weixin.qq.com/s/abc?scene=1",
    );
    expect(parseWechatArticleUrl("https://example.com/s/abc")).toBeNull();
  });
});
