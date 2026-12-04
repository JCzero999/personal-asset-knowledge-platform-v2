import { describe, expect, it } from "vitest";

import { DomainError } from "../../src/domain/errors";
import {
  classifySystemPrompt,
  parseImportClassification,
  planImportVocabulary,
  vocabularyBudgetFrom,
  type CategoryOption,
  type ImportClassification,
  type TagOption,
} from "../../src/server/services/import-ai";

/**
 * 分类结果解析与词表门槛（ADR-032 第 5、6 条），全部是纯函数，不连模型。
 */

function classification(patch: Partial<ImportClassification> = {}): ImportClassification {
  return {
    title: null,
    category: null,
    tags: [],
    confidence: 0.9,
    summary: "",
    ...patch,
  };
}

const CATEGORIES: CategoryOption[] = [
  { code: "article", label: "文章", normalized: "文章", state: "active" },
  { code: "course", label: "课程", normalized: "课程", state: "active" },
  { code: "old", label: "旧分类", normalized: "旧分类", state: "archived" },
];

const TAGS: TagOption[] = [
  { id: "t1", label: "复盘", normalized: "复盘" },
  { id: "t2", label: "增长", normalized: "增长" },
];

describe("parseImportClassification", () => {
  it("解析带代码块包裹的 JSON，并收敛字段", () => {
    const result = parseImportClassification(
      '好的，以下是结果：\n```json\n{"title":" 复盘方法论 ","category":" 文章 ","tags":["复盘"," 复盘 ","","增长"],"confidence":0.82,"summary":"讲了复盘方法"}\n```',
    );

    expect(result.title).toBe("复盘方法论");
    expect(result.category).toBe("文章");
    expect(result.tags).toEqual(["复盘", "增长"]);
    expect(result.confidence).toBe(0.82);
    expect(result.summary).toBe("讲了复盘方法");
  });

  it("置信度越界按 0–1 收敛，非数字按 0 处理", () => {
    expect(parseImportClassification('{"confidence": 3}').confidence).toBe(1);
    expect(parseImportClassification('{"confidence": -1}').confidence).toBe(0);
    expect(parseImportClassification('{"confidence": "high"}').confidence).toBe(0);
    expect(parseImportClassification("{}").confidence).toBe(0);
  });

  it("非法标签与超长标题被收敛", () => {
    const result = parseImportClassification(
      JSON.stringify({
        title: "长".repeat(400),
        tags: [123, null, "有效标签"],
        category: null,
        confidence: 0.5,
        summary: "",
      }),
    );

    expect(result.tags).toEqual(["有效标签"]);
    expect(result.category).toBeNull();
    expect(Array.from(result.title ?? "")).toHaveLength(200);
  });

  it("不是 JSON 时抛领域错误", () => {
    expect(() => parseImportClassification("这不是 JSON")).toThrow(DomainError);
    expect(() => parseImportClassification("[1,2,3]")).toThrow(DomainError);
  });
});

describe("planImportVocabulary", () => {
  it("命中现有分类与标签时直接复用，不改标题", () => {
    const plan = planImportVocabulary(
      classification({ category: "文章", tags: ["复盘"], title: "新标题", confidence: 0.6 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 0, newCategories: 0 },
    );

    expect(plan.categoryCode).toBe("article");
    expect(plan.existingTagLabels).toEqual(["复盘"]);
    expect(plan.newTagLabels).toEqual([]);
    expect(plan.title).toBeNull();
    expect(plan.needsManualConfirm).toBe(true);
  });

  it("分类置信度 0.75 不足以新建", () => {
    const plan = planImportVocabulary(
      classification({ category: "新领域", confidence: 0.75 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 0, newCategories: 0 },
    );

    expect(plan.newCategoryLabel).toBeNull();
    expect(plan.notes.join()).toContain("80%");
    expect(plan.needsManualConfirm).toBe(true);
  });

  it("分类置信度 0.85 且未达上限时新建", () => {
    const plan = planImportVocabulary(
      classification({ category: "新领域", confidence: 0.85 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 0, newCategories: 0 },
    );

    expect(plan.newCategoryLabel).toBe("新领域");
    expect(plan.needsManualConfirm).toBe(false);
  });

  it("本次已新建 2 个分类后不再新建", () => {
    const plan = planImportVocabulary(
      classification({ category: "第三个", confidence: 0.95 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 0, newCategories: 2 },
    );

    expect(plan.newCategoryLabel).toBeNull();
    expect(plan.notes.join()).toContain("2 个分类");
  });

  it("置信度低于 0.7 时不新建标签，只登记待人工确认", () => {
    const plan = planImportVocabulary(
      classification({ tags: ["全新标签"], confidence: 0.5 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 0, newCategories: 0 },
    );

    expect(plan.newTagLabels).toEqual([]);
    expect(plan.needsManualConfirm).toBe(true);
  });

  it("每作业新建标签上限 5 个", () => {
    const plan = planImportVocabulary(
      classification({ tags: ["a1", "a2", "a3", "a4"], confidence: 0.9 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 3, newCategories: 0 },
    );

    expect(plan.newTagLabels).toEqual(["a1", "a2"]);
    expect(plan.notes.join()).toContain("5 个标签");
  });

  it("指定大类的作业用更宽的标签上限（ADR-036）", () => {
    const plan = planImportVocabulary(
      classification({ tags: ["a1", "a2", "a3", "a4"], confidence: 0.9 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 7, newCategories: 0, maxNewTags: 10 },
    );

    expect(plan.newTagLabels).toEqual(["a1", "a2", "a3"]);
    expect(plan.notes.join()).toContain("10 个标签");
  });

  it("标题置信度达到 0.7 才采用", () => {
    expect(
      planImportVocabulary(classification({ title: "改名", confidence: 0.7 }), {
        categories: CATEGORIES,
        tags: TAGS,
      }, { newTags: 0, newCategories: 0 }).title,
    ).toBe("改名");

    expect(
      planImportVocabulary(classification({ title: "改名", confidence: 0.69 }), {
        categories: CATEGORIES,
        tags: TAGS,
      }, { newTags: 0, newCategories: 0 }).title,
    ).toBeNull();
  });

  it("停用分类不命中，也不被新建成同名", () => {
    const plan = planImportVocabulary(
      classification({ category: "旧分类", confidence: 0.95 }),
      { categories: CATEGORIES, tags: TAGS },
      { newTags: 0, newCategories: 0 },
    );

    expect(plan.categoryCode).toBeNull();
    expect(plan.newCategoryLabel).toBeNull();
  });
});

describe("vocabularyBudgetFrom", () => {
  it("按作业总结里已新建的词条计数", () => {
    expect(
      vocabularyBudgetFrom({
        newTags: ["a", "b"],
        newCategories: [{ code: "c", label: "C" }],
        stopReason: null,
        stopCode: null,
      }),
    ).toEqual({ newTags: 2, newCategories: 1 });
  });
});

describe("classifySystemPrompt", () => {
  it("指定大类时把「优先复用标签」换成「按本篇主题起小类」", () => {
    const normal = classifySystemPrompt(false);
    const topic = classifySystemPrompt(true);

    expect(normal).toContain("优先复用「现有标签」");
    expect(topic).not.toContain("优先复用「现有标签」");
    expect(topic).toContain("这份资料的小类");
    expect(topic).toContain("不要硬套现成词条");
    // 其余规则原样保留。
    expect(topic).toContain("category：从「现有分类」里挑最贴切的一个");
    expect(normal.replace(/^3\..*$/m, "")).toBe(topic.replace(/^3\..*$/m, ""));
  });
});
