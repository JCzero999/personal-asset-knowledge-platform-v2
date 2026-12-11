/**
 * 生成一套 AI-Native 理论的图卡样例，给主人预览，不发布任何内容。
 *
 * 跑法：
 *   node node_modules/tsx/dist/cli.mjs scripts/build-sample-visual-cards.mts
 *   node node_modules/tsx/dist/cli.mjs scripts/build-sample-visual-cards.mts --output <dir>
 *
 * 默认产物在 `data/ops/media-assets/episodes/sample-ai-native-theory/`
 *（data/ 不入库）。素材来自现有 AI-Native 那期的 final 文案要点与
 * 项目内 `skills/ai-native-philosophy/SKILL.md` 的核心观点；公众号文案
 * 生成逻辑不在这里改，也不依赖数据库。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { buildEpisodeVisuals } from "../src/modules/media/logic/visuals";
import type { VisualContent } from "../src/modules/media/logic/visual-templates";

const EPISODE_ID = "sample-ai-native-theory";

const sample: VisualContent = {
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

function readOutputArg(args: string[]): string | undefined {
  const index = args.indexOf("--output");
  if (index === -1) return undefined;
  const value = args[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}

function previewHtml(input: {
  title: string;
  dir: string;
  cards: Awaited<ReturnType<typeof buildEpisodeVisuals>>["cards"];
  review: Awaited<ReturnType<typeof buildEpisodeVisuals>>["review"];
  assets: Awaited<ReturnType<typeof buildEpisodeVisuals>>["assets"];
}): string {
  const cards = input.assets
    .map((asset) => {
      const card = input.cards.find((item) => item.kind === asset.kind);
      const name = path.basename(asset.path);
      return `<figure><img src="${name}" alt="${card?.title ?? name}" /><figcaption><b>${
        card?.title ?? asset.kind
      }</b><ul>${(card?.lines ?? []).map((line) => `<li>${line}</li>`).join("")}</ul><p>${
        card?.closing ?? ""
      }</p><small>${asset.width}×${asset.height} · ${card?.textChars ?? 0} 字</small></figcaption></figure>`;
    })
    .join("\n");
  const review = input.review;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${input.title} · 图卡样例</title>
<style>
body{margin:0;padding:32px;background:#0a0f1e;color:#f5f7fb;font-family:"Microsoft YaHei","PingFang SC",sans-serif}
h1{font-size:22px;margin:0 0 8px}
.review{background:#111a2e;border:1px solid #26314a;border-radius:12px;padding:16px 18px;margin:16px 0 24px;font-size:14px;line-height:1.7}
.review b{color:#ffb45f}
.grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
figure{margin:0;background:#111a2e;border:1px solid #26314a;border-radius:12px;overflow:hidden}
img{display:block;width:100%;height:auto}
figcaption{padding:12px 14px;font-size:13px;line-height:1.6}
figcaption b{color:#ffb45f;display:block;font-size:15px;margin-bottom:6px}
figcaption ul{margin:0 0 8px;padding-left:18px}
figcaption p{margin:0 0 6px;color:#c3d0e4}
small{color:#8fa2c0}
</style></head><body>
<h1>${input.title} · 图卡样例</h1>
<div class="review">
<b>第三者盲评：${review?.status === "passed" ? "通过" : "未通过"} · ${review?.score ?? 0}/100</b>
<div>复核方式：${review?.reviewer === "llm" ? "模型盲评（只看图卡文字）" : "规则盲评（只看图卡文字）"}</div>
<div>读完能得到：${(review?.gains ?? []).join("；") || "—"}</div>
<div>缺什么：${(review?.missing ?? []).join("；") || "无"}</div>
<div>${review?.reason ?? ""}</div>
</div>
<div class="grid">${cards}</div>
</body></html>`;
}

async function main(): Promise<number> {
  const outputRoot = readOutputArg(process.argv.slice(2));
  const result = await buildEpisodeVisuals(
    { episodeId: EPISODE_ID, content: sample },
    { ...(outputRoot ? { outputRoot } : {}), force: true },
  );

  if (result.status === "built" || result.status === "needs-review") {
    const previewPath = path.join(result.dir, "preview.html");
    mkdirSync(result.dir, { recursive: true });
    writeFileSync(
      previewPath,
      previewHtml({
        title: sample.title,
        dir: result.dir,
        cards: result.cards,
        review: result.review,
        assets: result.assets,
      }),
      "utf8",
    );
  }

  console.log(
    `SAMPLE_VISUAL_CARDS:${JSON.stringify(
      {
        status: result.status,
        reason: result.reason,
        dir: result.dir,
        pointCount: result.pointCount,
        rendered: result.rendered,
        review: result.review,
        cards: result.cards,
        assets: result.assets.map((asset) => ({
          kind: asset.kind,
          path: asset.path,
          width: asset.width,
          height: asset.height,
        })),
        preview: path.join(result.dir, "preview.html"),
      },
      null,
      2,
    )}`,
  );
  return result.status === "built" || result.status === "needs-review" ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(`[sample:visuals] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
