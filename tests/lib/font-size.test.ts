import { describe, expect, it } from "vitest";

import {
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  FONT_SIZE_BOOTSTRAP,
  FONT_SIZE_META,
  FONT_SIZE_STORAGE_KEY,
  isFontSizeId,
  normalizeFontSize,
  readStoredFontSize,
} from "@/lib/font-size";

describe("字号枚举", () => {
  it("四档齐全且顺序稳定（小 / 标准 / 大 / 特大）", () => {
    expect(FONT_SIZES).toEqual(["sm", "md", "lg", "xl"]);
    expect(FONT_SIZE_META.map((item) => item.label)).toEqual(["小", "标准", "大", "特大"]);
    expect(FONT_SIZE_META.map((item) => item.basePx)).toEqual([14, 16, 18, 20]);
  });

  it("默认是标准档", () => {
    expect(DEFAULT_FONT_SIZE).toBe("md");
    expect(FONT_SIZES).toContain(DEFAULT_FONT_SIZE);
  });

  it("isFontSizeId 只认四档字符串", () => {
    for (const id of FONT_SIZES) expect(isFontSizeId(id)).toBe(true);
    for (const value of ["", "medium", "SM", null, undefined, 16, {}]) {
      expect(isFontSizeId(value)).toBe(false);
    }
  });

  it("normalizeFontSize 把非法值回落到标准", () => {
    for (const id of FONT_SIZES) expect(normalizeFontSize(id)).toBe(id);
    expect(normalizeFontSize(null)).toBe(DEFAULT_FONT_SIZE);
    expect(normalizeFontSize("huge")).toBe(DEFAULT_FONT_SIZE);
    expect(normalizeFontSize(20)).toBe(DEFAULT_FONT_SIZE);
  });
});

describe("字号持久化", () => {
  it("存储键固定为 pakp.fontSize（与主题键分开）", () => {
    expect(FONT_SIZE_STORAGE_KEY).toBe("pakp.fontSize");
  });

  it("读出已保存的字号", () => {
    const storage = {
      getItem: (key: string) => (key === FONT_SIZE_STORAGE_KEY ? "xl" : null),
    };
    expect(readStoredFontSize(storage)).toBe("xl");
  });

  it("没有存储、空值、非法值都回落标准", () => {
    expect(readStoredFontSize(null)).toBe(DEFAULT_FONT_SIZE);
    expect(readStoredFontSize(undefined)).toBe(DEFAULT_FONT_SIZE);
    expect(readStoredFontSize({ getItem: () => null })).toBe(DEFAULT_FONT_SIZE);
    expect(readStoredFontSize({ getItem: () => "" })).toBe(DEFAULT_FONT_SIZE);
    expect(readStoredFontSize({ getItem: () => "giant" })).toBe(DEFAULT_FONT_SIZE);
  });

  it("存储抛错（隐私模式）不冒泡", () => {
    const storage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(() => readStoredFontSize(storage)).not.toThrow();
    expect(readStoredFontSize(storage)).toBe(DEFAULT_FONT_SIZE);
  });
});

/** 用 Map 模拟 localStorage，并记录首帧脚本写入的 data-font-size。 */
function runBootstrap(initial: Record<string, string>) {
  const store = new Map(Object.entries(initial));
  const storage = {
    getItem: (key: string) => (store.has(key) ? (store.get(key) as string) : null),
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  let applied = "";
  const document = {
    documentElement: {
      setAttribute: (_name: string, value: string) => {
        applied = value;
      },
    },
  };

  new Function("localStorage", "document", FONT_SIZE_BOOTSTRAP)(storage, document);
  return { applied, store };
}

describe("首帧字号脚本", () => {
  it("有合法保存值时按保存值恢复（随刷新保留）", () => {
    expect(runBootstrap({ [FONT_SIZE_STORAGE_KEY]: "lg" }).applied).toBe("lg");
  });

  it("没有保存值时回落标准", () => {
    expect(runBootstrap({}).applied).toBe(DEFAULT_FONT_SIZE);
  });

  it("保存值非法时回落标准，不抛错", () => {
    expect(runBootstrap({ [FONT_SIZE_STORAGE_KEY]: "huge" }).applied).toBe(
      DEFAULT_FONT_SIZE,
    );
  });

  it("内联脚本与运行时共用同一份键名和白名单", () => {
    expect(FONT_SIZE_BOOTSTRAP).toContain(FONT_SIZE_STORAGE_KEY);
    for (const id of FONT_SIZES) expect(FONT_SIZE_BOOTSTRAP).toContain(id);
  });
});
