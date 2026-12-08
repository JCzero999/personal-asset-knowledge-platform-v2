# video · 视频工位

## 能力

1. **选来源**：生成知识包，或已审核通过的需求主题。
2. **选平台**：抖音 / 视频号 / 小红书 / B站；只注入同平台的启用视频结构模板。
3. **生成**：3 个标题候选、3 秒钩子、分段口播（带时间码）、逐行字幕、分镜表、素材清单、封面文案、话题标签、预计时长。
4. **审**：在 `/admin/media` 的「视频工位」区看脚本与分镜，标记已审。
5. **导出素材包**：`data/exports/video-<id>/` 下写 `script.md`、`subtitles.srt`、`storyboard.md`、`materials.json`。

## 数据表

- `video_jobs`：来源、平台、结构模板 id、标题、状态、脚本 / 分镜 / 检查 JSON、导出路径、时间。
- `structure_templates.kind` / `structure_samples.kind`：`article` 或 `video`；视频样本另有平台、时长、钩子类型、分镜数、字幕风格、CTA、结构拆解 JSON。

## 对外入口

- 页面：`/admin/media` 的「视频工位」区（锚点 `media-video`）。
- HTTP：`/api/admin/media/video-jobs` 与子路由，详见 `docs/06_API.md`。
- 跨模块：视频结构模板仍从 `src/shared/contracts/structure-templates.ts` 读取。

## 边界

见 `policy.md`。一句话：只生成与审，导出文本素材包；不发布、不合成、不接未审核题目。
