import { describe, expect, it } from "vitest";

import {
  DEFAULT_OUTBOUND_SANITIZER_CONFIG,
  sanitizeOutboundList,
  sanitizeOutboundText,
} from "../../src/lib/outbound-sanitizer";

describe("出站内容过滤", () => {
  it("整行剥掉公开链接 / 下载链接，不留下空段", () => {
    const result = sanitizeOutboundText(
      ["先说结论。", "", "- 公开链接：https://www.bilibili.com/video/BV1xx", "", "再讲做法。"].join(
        "\n",
      ),
    );
    expect(result.text).toBe("先说结论。\n\n再讲做法。");
    expect(result.text).not.toContain("公开链接");
    expect(result.text).not.toContain("bilibili");
    expect(result.categories).toContain("link-line");
    expect(result.removedLines).toBeGreaterThan(0);
  });

  it("移除裸域名、微信号、加 V、vx、QQ 与邮箱", () => {
    const result = sanitizeOutboundText(
      "看 example.com 和 https://foo.cn/a?x=1。加V：abc123，微信号：wx_9988，vx: hello77，QQ：12345678，邮箱 a@b.com。",
    );
    expect(result.text).not.toContain("example.com");
    expect(result.text).not.toContain("https://");
    expect(result.text).not.toContain("加V");
    expect(result.text).not.toContain("微信号");
    expect(result.text).not.toContain("hello77");
    expect(result.text).not.toContain("12345678");
    expect(result.text).not.toContain("a@b.com");
    expect(result.categories).toEqual(expect.arrayContaining(["url", "contact"]));
  });

  it("移除二维码、公众号回复与私聊引导", () => {
    const result = sanitizeOutboundText(
      "想要模板，公众号后台回复「简历」领取。也可以扫码加我，或者私聊我。",
    );
    expect(result.text).not.toContain("公众号");
    expect(result.text).not.toContain("二维码");
    expect(result.text).not.toContain("扫码");
    expect(result.text).not.toContain("私聊我");
  });

  it("正常正文不被误伤：程序、链接数据、公众号运营、不要私信陌生人", () => {
    const source =
      "这段程序会读取链接数据，按步骤执行。做公众号运营要先定选题。提醒读者不要私信陌生人。";
    const result = sanitizeOutboundText(source);
    expect(result.text).toBe(source);
    expect(result.removedChars).toBe(0);
    expect(result.categories).toEqual([]);
  });

  it("正文步骤以联系方式词开头但后面是中文时不整行删", () => {
    const source = "微信：先改昵称，再补简介。";
    const result = sanitizeOutboundText(source);
    expect(result.text).toBe(source);
    expect(result.removedChars).toBe(0);
  });

  it("Markdown 链接保留可见文字，只去掉地址", () => {
    const result = sanitizeOutboundText("延伸阅读：[简历模板](https://example.com/tpl)。");
    expect(result.text).toBe("延伸阅读：简历模板。");
    expect(result.categories).toContain("url");
  });

  it("保留正文图片占位与本地图片路径", () => {
    const source = "步骤图：![流程图]({{flow}})\n\n![截图](data/ops/x.png)";
    const result = sanitizeOutboundText(source);
    expect(result.text).toBe(source);
    expect(result.removedChars).toBe(0);
  });

  it("清理后不留连续空行，标签列表丢弃空项", () => {
    const result = sanitizeOutboundText("第一段。\n\n\n\n第二段。\n\n\n");
    expect(result.text).toBe("第一段。\n\n第二段。");

    const tags = sanitizeOutboundList(["简历", "微信号：abc12345", "", "求职"]);
    expect(tags.items).toEqual(["简历", "求职"]);
    expect(tags.removedChars).toBeGreaterThan(0);
  });

  it("词表集中定义，可追加自定义联系方式规则", () => {
    expect(DEFAULT_OUTBOUND_SANITIZER_CONFIG.linkLineLabels).toContain("公开链接");
    expect(DEFAULT_OUTBOUND_SANITIZER_CONFIG.contactLineLabels).toContain("微信号");

    const result = sanitizeOutboundText("电报：@somebody", {
      extraContactPatterns: [/电报\s*[:：]\s*@\S+/g],
    });
    expect(result.text).toBe("");
    expect(result.categories).toContain("contact");
  });
});
