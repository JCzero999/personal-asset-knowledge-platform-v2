import { describe, expect, it } from "vitest";

import {
  pickWechatConfirmButton,
  pickWechatImageIndex,
  wechatPageHelperSource,
  type WechatDialogButton,
} from "../../src/modules/media/logic/wechat-page-selectors";

function button(
  text: string,
  options: Partial<Pick<WechatDialogButton, "visible" | "enabled">> = {},
): WechatDialogButton {
  return { text, visible: true, enabled: true, ...options };
}

describe("公众号弹窗确认键判定", () => {
  it("优先点可见且可用的「确认」", () => {
    const buttons = [button("上一步"), button("确认"), button("取消")];
    expect(pickWechatConfirmButton(buttons)).toBe(1);
  });

  it("跳过隐藏或 disabled 的「确认」，继续找可用的兜底文案", () => {
    const buttons = [
      button("确认", { visible: false }),
      button("确认", { enabled: false }),
      button("完成"),
    ];
    expect(pickWechatConfirmButton(buttons)).toBe(2);
  });

  it("没有确认类按钮时返回 null，不拿「取消 / 上一步」顶替", () => {
    expect(pickWechatConfirmButton([button("上一步"), button("取消")])).toBeNull();
  });

  it("永远不点「发表 / 发布」", () => {
    expect(pickWechatConfirmButton([button("发表")])).toBeNull();
    expect(pickWechatConfirmButton([button("发布")])).toBeNull();
    expect(pickWechatConfirmButton([button("立即发表")])).toBeNull();
  });

  it("文案空白不影响判定", () => {
    expect(pickWechatConfirmButton([button(" 确 认 ")])).toBe(0);
  });

  it("注入到浏览器脚本的源码与纯函数判定一致", () => {
    const source = wechatPageHelperSource();
    const build = new Function(
      `${source}; return { pickWechatConfirmButton, pickWechatImageIndex };`,
    );
    const helpers = build() as {
      pickWechatConfirmButton: typeof pickWechatConfirmButton;
      pickWechatImageIndex: typeof pickWechatImageIndex;
    };

    const fixtures: WechatDialogButton[][] = [
      [button("上一步"), button("确认"), button("取消")],
      [button("确认", { visible: false }), button("完成")],
      [button("发表"), button("取消")],
    ];
    for (const fixture of fixtures) {
      expect(helpers.pickWechatConfirmButton(fixture)).toBe(
        pickWechatConfirmButton(fixture),
      );
    }
  });
});

describe("公众号图片库标题匹配", () => {
  it("精确文件名优先", () => {
    expect(pickWechatImageIndex(["cover.png", "flow.png"], "flow.png")).toBe(1);
  });

  it("没有精确匹配时按去扩展名后的唯一匹配兜底", () => {
    expect(pickWechatImageIndex(["cover-wechat-abc.jpg"], "cover-wechat-abc.png")).toBe(
      0,
    );
  });

  it("同名不同扩展名有多个时不猜", () => {
    expect(
      pickWechatImageIndex(["cover.png", "cover.jpg"], "cover.webp"),
    ).toBe(-1);
  });

  it("找不到或目标为空时返回 -1", () => {
    expect(pickWechatImageIndex(["a.png"], "b.png")).toBe(-1);
    expect(pickWechatImageIndex(["a.png"], "")).toBe(-1);
  });
});
