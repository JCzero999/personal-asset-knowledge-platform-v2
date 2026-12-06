import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  generateWechatArticle,
  inspectWechatArticle,
  sanitizeWechatArticle,
} from "../../src/modules/media/logic/wechat-article";
import { markdownToWechatHtml } from "../../src/modules/media/logic/wechat-html";
import { openDatabase, type DatabaseHandle } from "../../src/server/db/client";

const source = [
  "## 先说结论",
  "",
  "用 6 步把简历改成初筛能过的版本。",
  "",
  "## 步骤",
  "### 第 1 步｜锁定目标岗位",
  "",
  "- 抄下岗位名称和前 5 条要求。",
  "",
  "### 第 2 步｜拆成关键词",
  "",
  "- 得到 8-15 个关键词。",
  "",
  "## 发布前自查",
  "- [ ] 顶部有目标岗位名称",
  "- [ ] 每条经历含至少 1 个数字结果",
].join("\n");

function validArticle(): string {
  const filler = "把招聘要求原样抄到文档顶部，写清岗位名称和职责，后面改简历都对着这一份。";
  return [
    "## 先确定投哪一个岗位",
    "",
    "打开招聘软件，先只挑一个岗位。把岗位名称、职责和前 5 条要求抄进同一个文档。",
    "",
    `**第 1 步**的关键不是改简历，是先把目标钉死。${filler.repeat(2)}`,
    "",
    "### 第 1 步｜锁定目标岗位",
    "",
    `抄岗位名称和前 5 条要求。${filler.repeat(2)}`,
    "",
    "### 第 2 步｜拆成关键词",
    "",
    `把要求拆成 8-15 个关键词。${filler.repeat(2)}`,
    "",
    "## 投之前再看一眼",
    "",
    "- [ ] 顶部有目标岗位名称",
    "- [ ] 每条经历含至少 1 个数字结果",
    "",
    filler.repeat(4),
  ].join("\n");
}

describe("公众号文案：真人文风与排版", () => {
  let db: DatabaseHandle;

  beforeAll(() => {
    db = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    db.close();
  });

  it("清掉重复标题、代码围栏和破折号", () => {
    const clean = sanitizeWechatArticle(
      "```markdown\n# 应届生转行简历初筛通过法\n\n先说一句——再往下看。\n```",
      "应届生转行简历初筛通过法",
    );
    expect(clean).not.toContain("```");
    expect(clean).not.toContain("# 应届生转行简历初筛通过法");
    expect(clean).not.toContain("——");
    expect(clean).toContain("再往下看");
  });

  it("缺步骤、缺自查项和套话都会被指出来", () => {
    const issues = inspectWechatArticle(
      "## 先说结论\n\n不是改格式，而是改经历。\n\n### 第 1 步｜锁定岗位\n\n先选岗位。",
      source,
    );
    expect(issues.join("\n")).toMatch(/步骤/);
    expect(issues.join("\n")).toMatch(/自查项/);
    expect(issues.join("\n")).toMatch(/不是…而是/);
  });

  it("步骤和自查项都在时通过检查", () => {
    expect(inspectWechatArticle(validArticle(), source)).toEqual([]);
  });

  it("模型返回合格正文时用模型稿，HTTP 失败时退回原稿", async () => {
    const ok = await generateWechatArticle(
      db.db,
      {
        title: "简历怎么过初筛",
        topicText: "应届生和转行的人，简历怎么过初筛",
        bodyMarkdown: source,
      },
      {
        config: {
          provider: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-chat",
          timeoutMs: 30_000,
          apiKey: "test-key",
        },
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({ choices: [{ message: { content: validArticle() } }] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          )) as typeof fetch,
      },
    );
    expect(ok.source).toBe("llm");
    expect(ok.body).toContain("### 第 2 步｜拆成关键词");

    const failed = await generateWechatArticle(
      db.db,
      {
        title: "简历怎么过初筛",
        topicText: "应届生和转行的人，简历怎么过初筛",
        bodyMarkdown: source,
      },
      {
        config: {
          provider: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-chat",
          timeoutMs: 30_000,
          apiKey: "test-key",
        },
        fetchImpl: (async () => new Response("nope", { status: 500 })) as typeof fetch,
      },
    );
    expect(failed.source).toBe("fallback");
    expect(failed.body).toBe(source);
  });

  it("排版：步骤徽标、引用框、勾选框和分隔线都在，原记号不残留", () => {
    const html = markdownToWechatHtml(
      [
        "## 适合谁",
        "",
        "> 应届生和转行的人。",
        "",
        "### 第 3 步｜找证据对应",
        "",
        "- [x] 每个关键词都有经历",
        "- 普通列表",
        "",
        "---",
        "",
        "最后一句。",
      ].join("\n"),
    );
    expect(html).toContain("border-left:5px solid #d9480f");
    expect(html).toContain("第 3 步");
    expect(html).toContain("<blockquote");
    expect(html).toContain("■");
    expect(html).toContain("· · ·");
    expect(html).not.toContain("- [ ]");
    expect(html).not.toContain("###");
  });
});
