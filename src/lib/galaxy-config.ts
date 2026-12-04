/**
 * 首页星系场景的配置中心（Phase 5 / ADR-020）。
 *
 * 取色与构图以 `docs/reference/galaxy-reference.png` 为基准：深空纯黑、
 * 明亮黄白核心、暖金过渡、尘埃棕与灰紫旋臂。组件、着色器与 CSS 不写
 * 裸数值／裸色值，统一从这里读，调一处即可整体生效。
 *
 * ADR-035 起配色按主题各一份（`GALAXY_PALETTES`），暖金那份是默认，
 * 也是「暖沙」与无主题时的兜底。
 */

import type { ThemeId } from "./theme";

export interface GalaxyPalette {
  /** 最外层深空底，接近纯黑。 */
  readonly voidDeep: string;
  /** 页面底色（略暖于纯黑，避免死黑发青）。 */
  readonly voidBase: string;
  /** 核球最亮处。 */
  readonly coreWhite: string;
  /** 核球边缘的暖黄。 */
  readonly coreWarm: string;
  /** 品牌强调金。 */
  readonly gold: string;
  /** 金色暗部（旋臂内侧）。 */
  readonly goldDeep: string;
  /** 尘埃棕（中段旋臂）。 */
  readonly dust: string;
  /** 尘埃棕暗部（暗尘带）。 */
  readonly dustDeep: string;
  /** 灰紫（外圈旋臂）。 */
  readonly violetGrey: string;
  /** 暗紫（最外围）。 */
  readonly violetDeep: string;
  /** 正文主色（与全局 --text-1 一致）。 */
  readonly ink: string;
  /** 次级文字。 */
  readonly inkMuted: string;
  /** 三级文字。 */
  readonly inkFaint: string;
}

/** 视觉基准取样色。改这里等于改整套首页配色。 */
export const GALAXY_PALETTE: GalaxyPalette = {
  voidDeep: "#050408",
  voidBase: "#07060B",
  coreWhite: "#FFF7E6",
  coreWarm: "#FFE3B8",
  gold: "#E9C08A",
  goldDeep: "#C99B62",
  dust: "#8A6E5A",
  dustDeep: "#5A4638",
  violetGrey: "#7E718C",
  violetDeep: "#4A3F57",
  ink: "#F3EFE7",
  inkMuted: "#C2B8AC",
  inkFaint: "#93897E",
};

/**
 * 首页星系按主题取色（ADR-035）。
 *
 * 原来只有一份暖金（`GALAXY_PALETTE`）。使用者要求首页旋转的星河也跟主题走，
 * 于是每套主题一份：冷调银河 / 玻璃星海是紫蓝星云，松林绿偏青绿，午夜蓝偏靛蓝，
 * 青磁脉冲偏霓虹青，琥珀深渊偏琥珀金，雾紫极简偏低饱和紫，暖沙保留原来的暖金。
 * 结构不变，只换色相；同一份颜色在 globals.css 的
 * `[data-theme="…"] [data-surface="cosmic"]` 里也写了一遍（页面渐变与玻璃），
 * 两处必须一起改。
 */
export const GALAXY_PALETTES = {
  galaxy: {
    voidDeep: "#04040A",
    voidBase: "#06060E",
    coreWhite: "#F4F6FF",
    coreWarm: "#D9DFFF",
    gold: "#B4BCFF",
    goldDeep: "#8A93DC",
    dust: "#5B6087",
    dustDeep: "#3B3F5F",
    violetGrey: "#8F7BC9",
    violetDeep: "#4B3E74",
    ink: "#EEF0FA",
    inkMuted: "#B9BED2",
    inkFaint: "#8C92A8",
  },
  glass: {
    voidDeep: "#04040C",
    voidBase: "#060610",
    coreWhite: "#F6F7FF",
    coreWarm: "#DCE2FF",
    gold: "#C9CFFF",
    goldDeep: "#99A2E6",
    dust: "#62678F",
    dustDeep: "#404567",
    violetGrey: "#9A86D4",
    violetDeep: "#52447D",
    ink: "#EEF0FA",
    inkMuted: "#B9BED2",
    inkFaint: "#8C92A8",
  },
  pine: {
    voidDeep: "#040A06",
    voidBase: "#06100B",
    coreWhite: "#F2FBF4",
    coreWarm: "#D5F0DC",
    gold: "#8FD3AE",
    goldDeep: "#5FA57F",
    dust: "#4E6B5A",
    dustDeep: "#2F4438",
    violetGrey: "#7C9F8C",
    violetDeep: "#41604F",
    ink: "#EEF4EF",
    inkMuted: "#B9C8BE",
    inkFaint: "#8CA094",
  },
  sand: GALAXY_PALETTE,
  midnight: {
    voidDeep: "#04060F",
    voidBase: "#070D1A",
    coreWhite: "#F2F6FF",
    coreWarm: "#D3E2FF",
    gold: "#7CB6FF",
    goldDeep: "#4F86D6",
    dust: "#4C5F7D",
    dustDeep: "#2C3B52",
    violetGrey: "#7A86B8",
    violetDeep: "#3B4670",
    ink: "#E6EDF9",
    inkMuted: "#AEBDD4",
    inkFaint: "#8FA0BA",
  },
  qingci: {
    voidDeep: "#04070D",
    voidBase: "#050D16",
    coreWhite: "#EAFEFF",
    coreWarm: "#B9F0FA",
    gold: "#22D3EE",
    goldDeep: "#0E9FB8",
    dust: "#3D6B7F",
    dustDeep: "#24414F",
    violetGrey: "#4E86A8",
    violetDeep: "#2A4C63",
    ink: "#E0F2FE",
    inkMuted: "#94A3B8",
    inkFaint: "#8496AC",
  },
  amber: {
    voidDeep: "#0A0705",
    voidBase: "#0E0805",
    coreWhite: "#FFF6DF",
    coreWarm: "#FFDFA8",
    gold: "#F59E0B",
    goldDeep: "#C4770A",
    dust: "#6E5440",
    dustDeep: "#463427",
    violetGrey: "#8A6A4A",
    violetDeep: "#5A4329",
    ink: "#FEF3C7",
    inkMuted: "#C4B39C",
    inkFaint: "#A8988A",
  },
  mist: {
    voidDeep: "#0B0812",
    voidBase: "#0E0A16",
    coreWhite: "#F6F2FF",
    coreWarm: "#DCD2FF",
    gold: "#A78BFA",
    goldDeep: "#7C5FE0",
    dust: "#5A4C78",
    dustDeep: "#3A3157",
    violetGrey: "#8E7BC9",
    violetDeep: "#4E3E70",
    ink: "#EDE9FE",
    inkMuted: "#B3AEC4",
    inkFaint: "#9A93B0",
  },
} satisfies Record<ThemeId, GalaxyPalette>;

/** 任何字符串都落到默认配色上，主题值非法时不至于整页变黑。 */
export function galaxyPaletteFor(theme: string | null | undefined): GalaxyPalette {
  return GALAXY_PALETTES[theme as ThemeId] ?? GALAXY_PALETTES.galaxy;
}

/**
 * 静态降级图按主题取同一份（ADR-035）。
 *
 * 每套主题一张桌面版、一张移动版，由 `scripts/capture-galaxy-posters.mjs`
 * 用 `/galaxy/poster?theme=…` 渲染；文件不在时浏览器会回落到默认海报，
 * 画面仍是深空星系，只是色相可能对不上——所以新增主题时要一起出图。
 */
export function galaxyPosterFor(theme: string | null | undefined): {
  readonly desktop: string;
  readonly mobile: string;
} {
  const key = theme && theme in GALAXY_PALETTES ? theme : "galaxy";
  return {
    desktop: `/galaxy/${key}-1920x1080.jpg`,
    mobile: `/galaxy/${key}-1170x2532.jpg`,
  };
}

/** 单档画质下的粒子预算。四类点分别独立计数，便于验收时逐项读数。 */
export interface GalaxyParticleBudget {
  /** 旋臂星点。 */
  readonly arms: number;
  /** 核球星点。 */
  readonly core: number;
  /** 盘面薄雾（大而暗的软点，把旋臂连成连续的尘埃带）。 */
  readonly haze: number;
  /** 暗尘带粒子（正常混合，压在旋臂上刻出尘带）。 */
  readonly dust: number;
  /** 背景星场。 */
  readonly stars: number;
}

export interface GalaxyQualityTier {
  readonly id: "high" | "balanced";
  readonly budget: GalaxyParticleBudget;
  /** `devicePixelRatio` 上限。 */
  readonly pixelRatioCap: number;
  /** 绘制帧率上限。 */
  readonly fpsCap: number;
  /** 点精灵尺寸系数（相对基准，1 为桌面基准，0.9 为移动端）。 */
  readonly pointScale: number;
}

export interface GalaxyCompositionPreset {
  /** 星系中心在视口中的横向位置（0..1）。 */
  readonly centerX: number;
  /** 星系中心在视口中的纵向位置（0..1）。 */
  readonly centerY: number;
  /** 星系半径占可视宽度的比例（0.42 → 直径占 84% 宽）。 */
  readonly fill: number;
  /** 盘面长轴的屏幕倾角（度，负数向右上抬）。 */
  readonly rollDeg: number;
}

export interface GalaxyConfig {
  readonly rotation: {
    /** 自转一周的秒数（需求区间 60–120）。 */
    readonly periodSeconds: number;
    /** 静态截图（poster）定格的自转角（弧度）。 */
    readonly posterAngleRad: number;
  };
  readonly camera: {
    readonly fovDeg: number;
    readonly distance: number;
    readonly near: number;
    readonly far: number;
    /** 盘面绕 X 轴的倾斜角：越接近 90° 越「侧视」。 */
    readonly tiltDeg: number;
  };
  readonly composition: {
    readonly desktop: GalaxyCompositionPreset;
    readonly mobile: GalaxyCompositionPreset;
  };
  /**
   * 观察面：0 为正面（原朝向），180 为翻到背面观看。
   *
   * 作用在 tilt / spin 之上的整体层，对 arms、core、haze、dust 一起生效：
   * 屏幕上左右镜像、旋臂缠绕方向反转、盘面倾角方向同样镜像。自转角会
   * 同步取反，翻面后看起来仍是同一个转向，不会「倒着转」。
   */
  readonly facingDeg: number;
  /** 整体亮度（1 为基准，写实需求下略低于 1 更耐看）。 */
  readonly brightness: number;
  readonly parallax: {
    readonly enabled: boolean;
    /** 指针到画面边缘时的最大偏移角（度）。 */
    readonly maxDeg: number;
    /** 阻尼半衰期（ms），越大越「黏」。 */
    readonly halfLifeMs: number;
  };
  /** 相机极轻的呼吸浮动，避免画面完全静止。 */
  readonly breathing: {
    readonly enabled: boolean;
    readonly amplitudeDeg: number;
    readonly periodSeconds: number;
  };
  readonly twinkle: {
    /** 旋臂星点的闪烁幅度（0 为不闪）。 */
    readonly arms: number;
    /** 背景星点的闪烁幅度。 */
    readonly stars: number;
    readonly speed: number;
  };
  readonly dust: {
    readonly opacity: number;
  };
  /** 窄屏阈值：低于该宽度走移动构图与移动画质。 */
  readonly mobileBreakpoint: number;
  readonly tiers: {
    readonly high: GalaxyQualityTier;
    readonly balanced: GalaxyQualityTier;
  };
  /** 静态降级图：由本项目场景在无头 Chrome 里渲染，存于 public/galaxy。 */
  readonly poster: {
    readonly desktop: string;
    readonly mobile: string;
    readonly desktopSize: readonly [number, number];
    readonly mobileSize: readonly [number, number];
  };
  /** 帧耗时统计窗口（只统计前 N 帧，避免冷启动抖动被稀释）。 */
  readonly frameSampleFrames: number;
}

export const GALAXY_CONFIG = {
  rotation: {
    periodSeconds: 90,
    posterAngleRad: 0.62,
  },
  camera: {
    fovDeg: 34,
    distance: 10,
    near: 0.1,
    far: 200,
    tiltDeg: 64,
  },
  composition: {
    desktop: { centerX: 0.412, centerY: 0.55, fill: 0.5, rollDeg: -14 },
    mobile: { centerX: 0.436, centerY: 0.55, fill: 0.56, rollDeg: -22 },
  },
  facingDeg: 180,
  brightness: 1.78,
  parallax: {
    enabled: true,
    maxDeg: 1.4,
    halfLifeMs: 520,
  },
  breathing: {
    enabled: true,
    amplitudeDeg: 0.32,
    periodSeconds: 26,
  },
  twinkle: {
    arms: 0.18,
    stars: 0.45,
    speed: 0.9,
  },
  dust: {
    opacity: 0.24,
  },
  mobileBreakpoint: 720,
  tiers: {
    high: {
      id: "high",
      budget: { arms: 34000, core: 9000, haze: 6000, dust: 8500, stars: 1100 },
      pixelRatioCap: 2,
      fpsCap: 60,
      pointScale: 1,
    },
    balanced: {
      id: "balanced",
      budget: { arms: 14000, core: 3600, haze: 2400, dust: 3200, stars: 460 },
      pixelRatioCap: 1.5,
      fpsCap: 30,
      pointScale: 0.9,
    },
  },
  poster: {
    desktop: "/galaxy/galaxy-1920x1080.jpg",
    mobile: "/galaxy/galaxy-1170x2532.jpg",
    desktopSize: [1920, 1080],
    mobileSize: [1170, 2532],
  },
  frameSampleFrames: 180,
} satisfies GalaxyConfig;
