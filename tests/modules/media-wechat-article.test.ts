import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  generateWechatArticle,
  inspectWechatArticle,
  sanitizeWechatArticle,
} from "../../src/modules/media/logic/wechat-article";
import {
  ensureWechatImageDirectives,
  hasWechatImageDirective,
  hasWechatMarkdownResidue,
  markdownToWechatHtml,
  markdownToWechatPlainText,
  splitWechatImageBlocks,
} from "../../src/modules/media/logic/wechat-html";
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
    `打开招聘软件，先只挑一个岗位。把岗位名称、职责和前 5 条要求抄进同一个文档。${filler.repeat(2)}`,
    "",
    `第 1 步，锁定目标岗位。先把目标钉死，再动简历。${filler.repeat(3)}`,
    "",
    `第 2 步，拆成关键词。把要求拆成 8-15 个关键词，逐条对应到经历。${filler.repeat(3)}`,
    "",
    "## 投之前再看一眼",
    "",
    `投之前核对：顶部有目标岗位名称；每条经历含至少 1 个数字结果；关键词都能找到对应。${filler.repeat(4)}`,
  ].join("\n");
}

describe("公众号文案：真人文风、少标题、无方框", () => {
  let db: DatabaseHandle;

  beforeAll(() => {
    db = openDatabase({ file: ":memory:" });
  });

  afterAll(() => {
    db.close();
  });

  it("清掉重复标题、代码围栏、破折号和方块字符", () => {
    const clean = sanitizeWechatArticle(
      "```markdown\n# 应届生转行简历初筛通过法\n\n先说一句——再往下看。□ ■ ▪\n```",
      "应届生转行简历初筛通过法",
    );
    expect(clean).not.toContain("```");
    expect(clean).not.toContain("# 应届生转行简历初筛通过法");
    expect(clean).not.toContain("——");
    expect(clean).not.toMatch(/[□■▪]/);
    expect(clean).toContain("再往下看");
  });

  it("缺步骤、缺自查项和套话都会被指出来", () => {
    const issues = inspectWechatArticle(
      "## 先说结论\n\n不是改格式，而是改经历。\n\n第 1 步，选岗位。",
      source,
    );
    expect(issues.join("\n")).toMatch(/步骤/);
    expect(issues.join("\n")).toMatch(/自查项/);
    expect(issues.join("\n")).toMatch(/不是…而是/);
  });

  it("小标题过多、复选框和方块也会被指出来", () => {
    const issues = inspectWechatArticle(
      [
        "## 一",
        "## 二",
        "## 三",
        "### 第 1 步｜锁定岗位",
        "- [ ] 顶部有目标岗位名称",
        "□ 每条经历含至少 1 个数字结果",
        "第 1 步，先选岗位。第 2 步，拆关键词。8-15 个。自查：核对。",
      ].join("\n"),
      source,
    );
    const text = issues.join("\n");
    expect(text).toMatch(/小标题/);
    expect(text).toMatch(/###/);
    expect(text).toMatch(/复选框/);
    expect(text).toMatch(/方框/);
  });

  it("步骤和自查项都在、标题不超过两个时通过检查", () => {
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
    expect(ok.body).toContain("第 2 步，拆成关键词");
    // 模型稿没配图时，生成侧补上流程图和配图占位。
    expect(ok.body).toContain("![6 步流程图：从岗位到成稿]({{flow}})");
    expect(ok.body).toContain("![关键数据或提醒卡]({{data}})");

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
    expect(failed.body).toBe(ensureWechatImageDirectives(source));
  });

  it("排版：最多两个小标题，三级标题并进段首，列表和勾选项不留方块", () => {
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
    expect(html).toContain("border-left:4px solid #d9480f");
    expect(html).toContain("第 3 步，找证据对应");
    expect(html).not.toContain("<blockquote");
    expect(html).not.toContain("□");
    expect(html).not.toContain("■");
    expect(html).not.toContain("▪");
    expect(html).not.toContain("- [ ]");
    expect(html).not.toContain("###");
    expect(html).not.toContain("· · ·");
    expect((html.match(/<h2/g) ?? []).length).toBeLessThanOrEqual(2);
  });

  it("多出来的二级标题降成段首粗体，不再单独成标题", () => {
    const html = markdownToWechatHtml(
      ["## 一", "", "第一段。", "", "## 二", "", "第二段。", "", "## 三", "", "第三段。"].join("\n"),
    );
    expect((html.match(/<h2/g) ?? []).length).toBe(2);
    expect(html).toContain("<strong style=\"color:#2b2724;font-weight:700;\">三。</strong>");
  });

  it("纯文本回退不含 Markdown 记号或方块，残留检查能识别原文", () => {
    const plain = markdownToWechatPlainText(
      [
        "## 发布前自查",
        "",
        "### 第 3 步｜找证据对应",
        "",
        "- [ ] 顶部有目标岗位名称",
        "- **每条经历**含至少 1 个数字结果",
        "□ ■ ▪",
      ].join("\n"),
    );
    expect(plain).not.toMatch(/#{1,6}\s|\*\*|\[[ xX]\]/);
    expect(plain).not.toMatch(/[□■▪]/);
    expect(plain).toContain("第 3 步｜找证据对应");
    expect(hasWechatMarkdownResidue(plain)).toBe(false);
    expect(hasWechatMarkdownResidue("## 标题\n- [ ] 项")).toBe(true);
  });

  it("图片占位把正文拆成文本段和图片段，顺序不变", () => {
    const blocks = splitWechatImageBlocks(
      [
        "开头段落。",
        "",
        "![6 步流程图]({{flow}})",
        "",
        "中间段落。",
        "",
        "![关键数据]({{data}})",
        "",
        "结尾段落。",
      ].join("\n"),
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      "text",
      "image",
      "text",
      "image",
      "text",
    ]);
    const images = blocks.filter((block) => block.kind === "image");
    expect(images).toEqual([
      { kind: "image", alt: "6 步流程图", src: "{{flow}}" },
      { kind: "image", alt: "关键数据", src: "{{data}}" },
    ]);
  });

  it("缺图时补一张流程图和一张配图：流程图在前，配图在自查前", () => {
    const withImages = ensureWechatImageDirectives(source);
    expect(hasWechatImageDirective(withImages)).toBe(true);
    expect(withImages).toContain("![6 步流程图：从岗位到成稿]({{flow}})");
    expect(withImages).toContain("![关键数据或提醒卡]({{data}})");
    expect(withImages.indexOf("{{flow}}")).toBeLessThan(
      withImages.indexOf("### 第 1 步"),
    );
    expect(withImages.indexOf("{{data}}")).toBeLessThan(
      withImages.indexOf("## 发布前自查"),
    );

    // 已经有两张图的正文不再重复添加。
    expect(ensureWechatImageDirectives(withImages)).toBe(withImages);

    // 图片指令和上一段之间只有一个换行时，也按「已有图」处理，不重复补。
    const tight = ensureWechatImageDirectives(
      ["开头段落。", "![流程图]({{flow}})", "", "中间。", "![配图]({{data}})"].join("\n"),
    );
    expect((tight.match(/\{\{flow\}\}/g) ?? []).length).toBe(1);
    expect((tight.match(/\{\{data\}\}/g) ?? []).length).toBe(1);
  });

  it("渲染已有外链图片，占位图不在 HTML 里留破图", () => {
    const remote = markdownToWechatHtml(
      "开头。\n\n![示意](https://example.com/a.png)\n\n结尾。",
    );
    expect(remote).toContain('<img src="https://example.com/a.png"');
    expect(remote).toContain('alt="示意"');

    const placeholder = markdownToWechatHtml(
      "开头。\n\n![流程图]({{flow}})\n\n结尾。",
    );
    expect(placeholder).not.toContain("<img");
    expect(placeholder).not.toContain("{{flow}}");
    expect(placeholder).toContain("开头。");
    expect(placeholder).toContain("结尾。");

    const plain = markdownToWechatPlainText("开头。\n\n![流程图]({{flow}})\n\n结尾。");
    expect(plain).not.toContain("![");
    expect(plain).not.toContain("{{flow}}");
  });
});
