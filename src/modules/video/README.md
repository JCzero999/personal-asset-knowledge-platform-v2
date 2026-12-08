# video · 视频工位

## 能力

1. **选来源**：生成知识包，或已审核通过的需求主题。
2. **选平台**：抖音 / 视频号 / 小红书 / B站；只注入同平台的启用视频结构模板。
3. **生成**：3 个标题候选、3 秒钩子、分段口播（带时间码）、逐行字幕、分镜表、素材清单、封面文案、话题标签、预计时长。
4. **质检与审**：生成后自动跑八项本地规则；在 `/admin/media` 的「视频工位」区看脚本与分镜，标记已审。
5. **导出素材包 / 剪映导入包**：`data/exports/video-<id>/` 下写 `script.md`、`subtitles.srt`、`storyboard.md`、`materials.json`、`import-steps.md`。
6. **本地合成成片**：已审脚本用 edge-tts（失败回退 Windows SAPI）配音，知识包视觉图或渐变占位，按实测音频时长拼 1080×1920 分镜，烧 ASS 字幕并归一化，输出 `final.mp4`。
7. **草稿箱与指标**：成片可送抖音 / 视频号草稿箱（只填不发布）；人工发布后登记，系统只读采集视频指标。

## 数据表

- `video_jobs`：来源、平台、结构模板 id、标题、状态、脚本 / 分镜 / 检查 JSON、导出路径、成片路径、合成状态 / 时长 / 宽高 / 报告、草稿箱与发布登记、时间。
- `video_metrics` / `video_metric_collect_runs`：每天一条指标快照与每次采集尝试。
- `structure_templates.kind` / `structure_samples.kind`：`article` 或 `video`；视频样本另有平台、时长、钩子类型、分镜数、字幕风格、CTA、结构拆解 JSON。

## 对外入口

- 页面：`/admin/media` 的「视频工位」区（锚点 `media-video`）。
- HTTP：`/api/admin/media/video-jobs` 与子路由，详见 `docs/06_API.md`。
- 跨模块：视频结构模板从 `src/shared/contracts/structure-templates.ts` 读取，知识包视觉图从 `src/shared/contracts/media-visuals.ts` 读取。

## 边界

见 `policy.md`。一句话：生成、质检、导出、本地合成与草稿箱；不自动发布、不接未审核题目、不做云渲染或剪映工程。
