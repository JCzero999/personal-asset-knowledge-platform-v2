# video · 自媒体视频工位 v1

从生成知识包或已通过需求生成短视频脚本、逐行字幕与分镜，自动质检，人工审后导出文本素材包 / 剪映导入包；已审脚本可在本机低成本合成 mp4（TTS + 画面 + 烧字幕），把成片送进抖音或视频号草稿箱；人工在平台发布后回填发布信息，系统只读采集视频指标并参与分桶反馈。见 ADR-099、ADR-100、ADR-101、ADR-103、ADR-104。

平台：`douyin` / `wechat_channels` / `xiaohongshu` / `bilibili`。

## 入口

- 页面：`/admin/media` 的「视频工位」区，锚点 `media-video`，已进页内目录；不新增首页入口。
- 接口：`GET/POST /api/admin/media/video-jobs`、`PATCH /api/admin/media/video-jobs/{id}`、`POST /api/admin/media/video-jobs/{id}/regenerate`、`POST /api/admin/media/video-jobs/{id}/qa`、`POST /api/admin/media/video-jobs/{id}/export`、`GET/POST /api/admin/media/video-jobs/{id}/video-file`、`GET/POST /api/admin/media/video-jobs/{id}/render`、`POST /api/admin/media/video-jobs/{id}/draft`。
- 模块：`src/modules/video/`；结构模板只通过 `src/shared/contracts/structure-templates.ts` 读取，知识包视觉图只通过 `src/shared/contracts/media-visuals.ts` 读取。
- 导出目录：`data/exports/video-<id>/`；本地合成的中间产物在 `data/exports/video-<id>/render/`。
- 本机桥接：`scripts/media-bridge.mts` 的 `POST /video-draft`。

## 数据

| 表 / 字段 | 内容 |
|----|------|
| `video_jobs` | 来源 `pack / demand`、来源 id、平台、`structure_template_ids`、标题、状态 `draft / qa_passed / qa_failed / reviewed / exported`、`script_json`、`storyboard_json`、`qa_json`、`export_path`、`final_video_path`、`render_status`、`render_started_at`、`render_finished_at`、`render_duration_sec`、`render_width`、`render_height`、`render_note`、`render_error`、`render_report_json`、`render_recording_ids`、`draft_status`、`draft_url`、`draft_uploaded_at`、`draft_note`、`published_at`、`published_title`、`external_url`、创建 / 更新时间 |
| `video_jobs.render_status` | `none / rendering / ready / failed`；应用层校验，失败保留旧 `final_video_path` |
| `video_jobs.render_report_json` | TTS 引擎与逐段实测时长、时间码对齐方式、分镜取图 / 占位、字幕数、成片参数、告警 |
| `video_jobs.draft_status` | `none / uploading / uploaded / manual / failed / skipped` |
| `video_metrics` | 每个视频每天一条累计快照：`views / likes / comments / shares / collects`（可空）、`completion_rate`（0–1，可空）、`followers_delta`、`note`、`source`；唯一键 `(job_id, collected_at)` |
| `video_metric_collect_runs` | 每次采集尝试一条：平台、`ok / skipped / failed`、可空指标、`reason`、开始 / 结束时间 |
| `structure_templates.kind` | `article / video`，旧行默认 `article` |
| `structure_templates.video_*` | 视频模板的时长、钩子类型、分镜数、字幕风格、CTA |
| `structure_templates.version / root_template_id / parent_template_id` | 模板版本与家族；改模板生成新版本，旧任务仍指向旧版（ADR-104） |
| `structure_samples.kind` | `article / video` |
| `structure_samples.video_*` | 视频样本字段；`url` 可空 |
| `structure_samples.structure` | 视频样本存结构拆解 JSON |
| `structure_samples.source_type / confirmed_at` | 公开采集 / 手工录入 / 本地录屏；视频样本人工确认后才参与归纳 |
| `video_jobs.render_recording_ids` | 选入本地合成的录屏素材 id，JSON 字符串数组，≤20 条 |

迁移：`0041_video_studio.sql` 建表与结构模板扩展；`0042_video_qa_drafts.sql` 重建成片与草稿箱字段、扩展状态约束；`0043_video_metrics.sql` 增加发布登记列、视频指标表与反馈视频分桶字段；`0045_video_render.sql` 只增本地合成状态与成片参数；`0046_video_structure_loop.sql` 增加录屏素材选择与结构模板版本 / 样本确认字段，均只增不删。

## 生成

1. 来源：生成知识包（必须属于当前 owner）或需求主题（必须 `approved`）。未审核题目直接 400。
2. 结构：按平台取启用中的 `kind=video` 模板，作为「视频结构要求」注入；没有模板时照常生成并写告警。
3. 模型：沿用「设置 → 大模型」的现有客户端，不新增密钥配置。
4. 输出：3 个标题候选、3 秒钩子、分段口播、逐行字幕、分镜表、素材清单、封面文案、话题标签、预计时长。
5. 时间码：服务端按段落时长累加；字幕按模型给出的时长或文本长度分配，并与口播总时长对齐。
6. 素材：只记名称、类型、备注与素材包内相对路径占位；不下载、不生成文件。

## 质检

生成成功后自动跑一遍本地规则（不调用模型），也可在 `draft / qa_passed / qa_failed` 状态手动「运行质检」。规则结果写 `qa_json.review`，页面逐项显示通过 / 注意 / 未通过。

| 检查项 | 规则 |
|----|------|
| `hook_3s` | 3 秒钩子不能为空，且第一段口播必须从 0 秒开始（钩子不在开头即失败） |
| `speech_rate` | 每段口播字数 ÷ 时长 ≤ 5 字/秒；按平台保守上限 |
| `subtitle_length` | 单行字幕不超过平台上限：抖音 20、视频号 20、小红书 18、B站 24 字 |
| `timecode` | 口播段时间码首尾相接，不重叠、不断档；字幕时间落在总时长内 |
| `duration` | 总时长在平台最短 5 秒与上限之间：抖音 180 秒、视频号 / B站 600 秒、小红书 300 秒 |
| `materials` | 素材清单非空，分镜写了素材；分镜素材名与清单对不上只给 `warn` |
| `sensitive_words` | 命中本地敏感 / 违禁词表（极限词、收益保证、医疗承诺等）即失败 |
| `title_hashtags` | 至少一个标题；标题长度与话题数量 / 单话题长度不超平台上限（抖音标题 30 字、话题 5 个；视频号 22 字、10 个；小红书 20 字、10 个；B站 80 字、12 个） |

任一 `fail` → `qa_failed`；只有 `warn` 不影响通过。`review.status` 为 `pending / passed / failed`。

## 状态与流转

- `draft`：已落行但生成失败，还没有可审脚本。
- `qa_passed`：脚本生成成功且质检通过。
- `qa_failed`：脚本已生成但至少一项质检失败。
- `reviewed`：人看过并标记；只有这个状态能导出、传草稿箱。
- `exported`：素材包已落盘。
- 生成成功即进入 `qa_passed` / `qa_failed`；生成失败为 `draft`。
- 「标记已审」只接受 `qa_passed`；`qa_failed` 必须同时填覆盖理由，理由与时间写进 `qa_json.review.override`，否则 400。
- 质检未运行时不能标记已审；已审 / 已导出不能重跑质检。
- 重生成允许 `draft / qa_passed / qa_failed / reviewed`；会按新结果重新落 `qa_passed` / `qa_failed`（失败则退回 `draft`）；`exported` 不允许原地重生成。

## 导出（剪映导入包）

导出五个文件到 `data/exports/video-<id>/`：`script.md`、`subtitles.srt`、`storyboard.md`、`materials.json`、`import-steps.md`。重复导出只覆盖同名文件，不删目录内其他文件。

剪映 11.6.0 的草稿 JSON（`draft_content.json` / `draft_meta_info.json`）是加密形态，`jianying-agent-cli` 只能修补已有草稿、`canvas-draft` 只能 inspect / downgrade，都不能从零创建可打开工程。因此本期**不伪造剪映工程**，改出「导入包」：`script.md` 给口播与标题，`storyboard.md` 给镜号与画面，`materials.json` 给素材清单，`subtitles.srt` 可在剪映「文本 → 智能字幕 → 导入字幕」直接识别，`import-steps.md` 写三步导入说明。不修改、不删除主人已有的剪映工程。

## 本地合成成片（ADR-103）

已审或已导出的脚本可以在视频工位点「生成成片」，本机异步跑完整链路，输出 `data/exports/video-<id>/final.mp4`（1080×1920，H.264 + AAC，30fps）。

1. **入口与状态**：`POST /api/admin/media/video-jobs/{id}/render` 写 `render_status=rendering` 后立即返回；页面每 2 秒 `GET` 同一路径看进度。`render_note` 依次写「配音 i/N」「生成画面 i/N」「拼接分镜」「拼接并归一化音轨」「生成并烧入字幕」「合成成片」「成片完成」。完成写 `final_video_path`、实测时长与宽高；失败写 `render_status=failed` 与 `render_error`，保留旧成片路径和中间产物。进程重启留下的 `rendering` 超过 20 分钟后允许重新发起。
2. **配音**：逐段调用 edge-tts（`zh-CN-XiaoxiaoNeural`，需要网络与 Python 包）；失败时该段退回 Windows SAPI（`System.Speech`，离线，默认 `Microsoft Huihui Desktop`）。两条都不可用则整次失败，不静音凑成功。不接付费 TTS，不存密钥。可用 `VIDEO_TTS_VOICE` / `VIDEO_TTS_SAPI_VOICE` 覆盖声音，`PYTHON_PATH` / `POWERSHELL_PATH` 覆盖解释器。
3. **画面**：按口播段落顺序取知识包在自媒体运营生成过的 `cover / flow / data` 视觉图，循环使用；图片完整居中，空白处用同图放大模糊填充，不裁掉标题。没有可用图时用深色渐变占位，并在画面上方标「素材占位」。每镜时长 = 对应音频实测时长，按 30fps 取整到整帧。
4. **字幕**：由脚本字幕生成 ASS 烧进画面，单行 ≤16 字，底部安全区，黑底半透明字幕带。配音与脚本时间码最大差 ≤0.5 秒时保留脚本节奏；>0.5 秒时以实测音频为准重排，并写进报告。
5. **合轨**：分镜按整帧拼接，音轨逐段补齐 / 裁到同长后拼接，`loudnorm` 归一化（I=-16、TP=-1.5、LRA=11），再烧字幕并输出带 `faststart` 的 mp4。成片必须校验宽高、时长、音轨与文件大小，任一不符记失败。
6. **中间产物**：`render/audio/`（逐段配音）、`render/clips/`（逐镜 mp4）、`render/video.mp4`、`render/audio.m4a`、`render/subtitles.ass`、`render/subtitles.render.srt`、`render/report.json`；失败另写 `render/failure.json`。重复合成覆盖同名文件，不删除目录内其他文件。
7. **预览与草稿箱**：页面用 `<video>` 读 `GET /api/admin/media/video-jobs/{id}/video-file`（支持 Range）；「去草稿箱」跳到下方复用 V1 的草稿箱上传。合成成功会清空上一次草稿结果，避免旧草稿指向旧成片。
8. **状态互斥**：`rendering` 未超过 20 分钟时，`PATCH` 成片路径与 `regenerate` 都返回 409，避免合成中途换脚本或换文件。手工登记或上传另一条成片时，清空 `render_status`、时长、宽高与 `render_report_json`，页面不再显示上一次合成的参数与告警。

这条路是「本地低成本合成」，画面朴素；要精修走剪映导入包。发布永远人工点。

## 结构版本与本地录屏素材（ADR-104）

- 视频工位生成时把实际注入的模板 id 写进 `structure_template_ids`；详情显示模板名与版本。模板改版会生成新版本，旧任务仍显示旧版本，不会因为模板改名而失真。
- 详情可勾选结构库导入的本地录屏素材，保存到 `render_recording_ids`（最多 20 条）。只接受当前 owner、文件仍在 `data/uploads/recordings/` 下的样本；未知 id 或文件被移动直接 400，不静默跳过。
- 合成时先把选中的录屏追加在知识包视觉图之后循环使用；视频素材用 `-stream_loop -1 -t <镜长>` 截取并缩放裁切，图片仍走模糊填充；报告把来源记为 `recording`。没有选录屏时行为与 ADR-103 完全一致。
- 结构库按模板汇总任务数、已发布数、有指标作品数、观测天数与均值，达到「≥3 条作品且观测 ≥7 天」才给保留 / 修改 / 淘汰建议；不足显示「样本不足」。建议只作提示，不自动改模板或停用。

## 成片与草稿箱

1. 本地合成成功会直接写 `final_video_path`；也可以剪映导出 mp4 后，在页面填本机绝对路径，或直接上传 `.mp4 / .mov / .m4v`（≤500MB）。上传文件落到 `data/uploads/videos/`，登记进 `final_video_path`。
2. 只有 `reviewed / exported` 且已登记成片才能传草稿箱；换一条成片会清空上一次草稿结果。
3. 支持平台只有抖音与视频号；小红书 / B站 本期不传。
4. 桥接打开创作页，上传成片，填写标题 / 简介 / 话题（有封面能力时填封面），然后点「暂存离开 / 存草稿」或停在发布前，**永不点「发布」/「发表」**。
5. 结果记 `draft_status`：桥接存了草稿为 `uploaded`，只填写没存为 `manual`，未登录 / 没桥接为 `skipped`，异常为 `failed`；`uploaded / manual` 记 `draft_uploaded_at`，`draft_note` 写清楚停在哪一步。抖音草稿可带链接时写 `draft_url`。
6. 抖音创作页若提示「你还有上次未发布的视频」，桥接点「继续编辑」；若已有视频 / 标题 / 简介，则不覆盖，返回 `manual`。不删除任何平台草稿。
7. 视频号未登录时返回 `skipped` 并写明「不自动扫码」；本期不做视频号扫码登录。公众号流程完全不动。

## 发布登记与视频指标

1. 人工在平台发布后，回到视频工位详情填发布时间、平台实际标题与公开链接，点「登记发布」。只接受 `reviewed / exported`；时间不能晚于当前，链接只接受 http(s) 且 ≤500 字。登记只写 `video_jobs.published_at / published_title / external_url`，不改状态、不发布、不删除。
2. 自动采集复用图文指标框架：每天 05:20 后一轮、每轮最多 5 条、作品间 2.5 秒、跳过 30 分钟冷却、每作品每天最多 3 次、跳过不耗额度；同一天同一视频只保留一条快照（upsert）。运营循环在图文采集后调用，不新开守护进程。
3. 抖音按 `published_title`（缺省用标题）在创作中心内容管理列表匹配；小红书只在有 `external_url` 时按链接读取；视频号与 B站本期没有只读指标通道，直接记 `skipped` 并写原因；桥接未配置或连不上时整轮跳过，不写假数据。
4. 字段：播放、点赞、评论、分享、收藏，均可空；完播率只读后台字面显示的「完播率 / 完播 + 百分数」，换算为 0–1，读不到存 NULL，**不拿划走率或播放量反推**；粉丝增长本版不归因到单条视频。
5. 页面列表显示每条视频的最新数据与采集日期，详情显示最近一次采集的 `ok / skipped / failed` 原因；没有数据时显示原因，不显示 0 或估算值。
6. 视频分桶反馈在 `feedback-service` 内与图文分开：维度为结构模板、钩子类型、时长档、发布时段；单桶 ≥3 条且平台观测 ≥7 天才下结论，不足写「样本不足」。反馈页先图文、后视频，样本数与建议都分开。

## 失败与降级

- 模型未配置：创建仍落一行，`qa.status=failed`，原因提示去「设置 → 大模型」绑定；可稍后重生成。
- 模型调用失败 / 非 JSON / 缺标题、钩子、口播段或分镜：整次失败，写原因；不补写内容。
- 没有启用中的视频模板：生成成功，但告警「未注入结构要求」。
- 来源不存在或需求未审核：400，不落行。
- 导出目录写不进：500，状态不推进，已有文件不删除。
- 本机没有 ffmpeg：`POST /render` 直接 400，写清楚装 ffmpeg 或设 `FFMPEG_PATH`，不留 `rendering` 状态。
- edge-tts 不可用（没有 Python / 网络 / 包）：该段自动退回 Windows SAPI；两条都失败才整次失败，写清两次原因。
- 合成中任一步失败：`render_status=failed`，`render_error` 写阶段与原因，`render_note` 保留失败前进度，中间产物留在 `render/`，不产出半成品。
- 桥接没起 / 没配 token：草稿箱记 `skipped`，页面提示启动 `npm run media:bridge`，不影响已生成的脚本文稿。
- 视频号未登录：记 `skipped`，不尝试扫码、不伪造成功。
- 视频指标读不到 / 登录态失效 / 同名作品有多条：采集记录记 `skipped` 并写原因，不写半条指标；字段后台未显示时存 NULL，页面显示缺失原因。

## 边界

- 不点发布 / 发表；视频号与公众号永远由人点发布。公众号流程不动。
- 不伪造剪映工程，不修改已有剪映草稿；只出文本导入包。
- 不推导完播率、不写假指标；不做视频号 / B站指标；不做粉丝增长到单条视频的归因；不改图文指标与反馈口径。
- 不做云渲染、不装 GPU / 重型视频框架；本地合成只用 ffmpeg 与本机 TTS。
- 不接付费 TTS；不推送平台、不做多账号、不绕风控、不存密钥 / 密码 / Cookie。
- 不下载 / 搬运平台视频；录屏只在本机处理；结构模板只经契约读取，不在视频模块直接读写结构表。
- 不自动确认视频样本、不自动启用模板新版本、不自动淘汰模板。
- 不接未审核题目；不自动写知识库；不删除任何数据、文件或平台草稿。
