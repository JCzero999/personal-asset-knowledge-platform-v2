/**
 * 一期封面与正文图的命令行入口（自闭环第 3 项，2026-12-07）。
 *
 * 跑法：
 *   npm run media:visuals -- --episode <episodeId>
 *   npm run media:visuals -- --episode <episodeId> --force
 *
 * 也可直接：
 *   node node_modules/tsx/dist/cli.mjs scripts/build-episode-visuals.mts --episode <id>
 *
 * Chrome 默认自动找常见安装路径，可用 `--chrome` 或环境变量 `CHROME_PATH` 覆盖。
 * 找不到 Chrome 时输出 status=manual 与原因，退出码 1，但不抛异常。
 * 产物在 `data/ops/media-assets/episodes/<episodeId>/`（data/ 不入库）。
 */
import { statSync } from "node:fs";
import path from "node:path";

import { getEpisode } from "../src/modules/media/logic/episode-service";
import { resolveOwnerActor } from "../src/modules/media/logic/loop";
import { generateEpisodeVisuals } from "../src/modules/media/logic/visuals";
import { openDatabase } from "../src/server/db/client";

try {
  process.loadEnvFile(".env.local");
} catch {
  // 没有 .env.local 时按系统环境变量走。
}

interface CliOptions {
  episodeId: string;
  ownerSub: string;
  chromePath?: string;
  outputRoot?: string;
  force: boolean;
}

function readOption(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}

function parseArgs(args: string[]): CliOptions | null {
  const episodeId = readOption(args, "--episode");
  if (!episodeId) return null;
  return {
    episodeId,
    ownerSub:
      readOption(args, "--owner") ||
      process.env.OPS_OWNER_SUB ||
      "gdv8t04dw4ca",
    chromePath: readOption(args, "--chrome"),
    outputRoot: readOption(args, "--output"),
    force: args.includes("--force"),
  };
}

async function main(): Promise<number> {
  const options = parseArgs(process.argv.slice(2));
  if (!options) {
    console.error(
      "用法：npm run media:visuals -- --episode <episodeId> [--owner <sub>] [--chrome <path>] [--force]",
    );
    return 2;
  }

  const file = process.env.DATABASE_PATH ?? path.resolve(process.cwd(), "data", "app.db");
  const handle = openDatabase({ file });
  try {
    const actor = resolveOwnerActor(handle.db, options.ownerSub);
    // 先确认这一期存在且归当前使用者，错误信息比生成器内部更直接。
    const episode = getEpisode(handle.db, actor.sub, options.episodeId);
    const result = await generateEpisodeVisuals(handle.db, actor, episode.id, {
      chromePath: options.chromePath,
      outputRoot: options.outputRoot,
      force: options.force,
    });

    const payload = {
      status: result.status,
      reason: result.reason,
      episodeId: episode.id,
      title: episode.title,
      dir: result.dir,
      rendered: result.rendered,
      pointCount: result.pointCount,
      coverPath: result.coverPath,
      wechatCoverPath: result.wechatCoverPath,
      flowPath: result.flowPath,
      secondaryPath: result.secondaryPath,
      contentPaths: result.contentPaths,
      review: result.review,
      cards: result.cards,
      assets: result.assets.map((asset) => ({
        kind: asset.kind,
        path: asset.path,
        width: asset.width,
        height: asset.height,
        bytes: (() => {
          try {
            return statSync(asset.absolutePath).size;
          } catch {
            return 0;
          }
        })(),
      })),
    };
    console.log(`MEDIA_VISUALS_RESULT:${JSON.stringify(payload)}`);
    return result.status === "built" || result.status === "unchanged" ? 0 : 1;
  } finally {
    handle.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    // 命令行只报错，不打印堆栈和路径之外的敏感信息。
    console.error(`[media:visuals] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
