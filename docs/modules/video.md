# video · 自媒体视频工位 v1

从生成知识包或已通过需求生成短视频脚本、逐行字幕与分镜，人工审后导出文本素材包。第一期只做「生成与审」，不发布。见 ADR-099。

平台：`douyin` / `wechat_channels` / `xiaohongshu` / `bilibili`。

## 入口

- 页面：`/admin/media` 的「视频工位」区，锚点 `media-video`，已进页内目录；不新增首页入口。
- 接口：`GET/POST /api/admin/media/video-jobs`、`PATCH /api/admin/media/video-jobs/{id}`、`POST /api/admin/media/video-jobs/{id}/regenerate`、`POST /api/admin/media/video-jobs/{id}/export`。
- 模块：`src/modules/video/`；结构模板只通过 `src/shared/contracts/structure-templates.ts` 读取。
- 导出目录：`data/exports/video-<id>/`。

## 数据

| 表 / 字段 | 内容 |
|----|------|
| `video_jobs` | 来源 `pack / demand`、来源 id、平台、`structure_template_ids`、标题、状态 `draft / reviewed / exported`、`script_json`、`storyboard_json`、`qa_json`、`export_path`、创建 / 更新时间 |
| `structure_templates.kind` | `article / video`，旧行默认 `article` |
| `structure_templates.video_*` | 视频模板的时长、钩子类型、分镜数、字幕风格、CTA |
| `structure_samples.kind` | `article / video` |
| `structure_samples.video_*` | 视频样本字段；`url` 可空 |
| `structure_samples.structure` | 视频样本存结构拆解 JSON |

## 生成

1. 来源：生成知识包（必须属于当前 owner）或需求主题（必须 `approved`）。未审核题目直接 400。
2. 结构：按平台取启用中的 `kind=video` 模板，作为「视频结构要求」注入；没有模板时照常生成并写告警。
3. 模型：沿用「设置 → 大模型」的现有客户端，不新增密钥配置。
4. 输出：3 个标题候选、3 秒钩子、分段口播、逐行字幕、分镜表、素材清单、封面文案、话题标签、预计时长。
5. 时间码：服务端按段落时长累加；字幕按模型给出的时长或文本长度分配，并与口播总时长对齐。
6. 素材：只记名称、类型、备注与素材包内相对路径占位；不下载、不生成文件。

## 状态与导出

- `draft`：已生成，等待人工看。
- `reviewed`：人看过并标记；只有这个状态能导出。
- `exported`：素材包已落盘。
- 重生成允许 `draft` / `reviewed`；`reviewed` 会退回 `draft`；`exported` 不允许原地重生成。
- 导出四个文件：`script.md`、`subtitles.srt`、`storyboard.md`、`materials.json`。重复导出只覆盖同名文件。

## 失败与降级

- 模型未配置：创建仍落一行，`qa.status=failed`，原因提示去「设置 → 大模型」绑定；可稍后重生成。
- 模型调用失败 / 非 JSON / 缺标题、钩子、口播段或分镜：整次失败，写原因；不补写内容。
- 没有启用中的视频模板：生成成功，但告警「未注入结构要求」。
- 来源不存在或需求未审核：400，不落行。
- 导出目录写不进：500，状态不推进，已有文件不删除。

## 边界

- 不发布、不上传草稿箱、不生成剪映工程、不合成视频、不做 TTS、不推送平台。
- 不接未审核题目；不自动写知识库；不改公众号流程与图文发布 / 反馈逻辑。
- 不绕风控；不存密钥；不删除任何数据或文件。
