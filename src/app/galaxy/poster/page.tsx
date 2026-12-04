import type { Metadata } from "next";

import { GalaxyScene } from "@/components/galaxy-scene";
import { galaxyPaletteFor } from "@/lib/galaxy-config";
import { DEFAULT_THEME, isThemeId } from "@/lib/theme";

export const metadata: Metadata = {
  title: "星系背景静态图",
  robots: { index: false, follow: false },
};

/**
 * 首页星系静态图的渲染舞台（ADR-020 / ADR-035）。
 *
 * 只放场景、不放任何文字与 UI，供 `scripts/capture-galaxy-posters.mjs` 在
 * 1920×1080 与 1170×2532 两个尺寸下无头截图，产物写入 `public/galaxy/`。
 * `?theme=glass` 之类显式指定配色，不读浏览器里的主题偏好，截出来的图可复现。
 * 不进导航、不可被搜索引擎索引。
 */
export default async function GalaxyPosterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requested = Array.isArray(params.theme) ? params.theme[0] : params.theme;
  const theme = isThemeId(requested) ? requested : DEFAULT_THEME;
  const palette = galaxyPaletteFor(theme);

  return (
    <main className="galaxy-poster-stage" style={{ background: palette.voidDeep }}>
      <GalaxyScene posterMode theme={theme} />
    </main>
  );
}
