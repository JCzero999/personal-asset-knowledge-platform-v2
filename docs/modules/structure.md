# structure · 内容结构模板库 v1

从公开样本里拆出「组织方式」，由模型归纳成各平台模板；启用后的模板作为「组织要求」注入文案生成。只学结构，不搬正文、不下图、不存作者，也不读微信后台。见 ADR-091。

平台各一套：图文 `xiaohongshu` / `douyin` / `wechat_mp` / `bilibili`，视频 `douyin` / `wechat_channels` / `xiaohongshu` / `bilibili`；公众号优先。见 ADR-099（视频 `kind` 与字段）。视频 V3 增加本地录屏导入、公开视频样本采集、模板版本与按模板汇总指标，见 ADR-104。

## 入口

- 页面：`/admin/media` 的「结构模板」区，锚点 `media-structures`，已进页内目录；不新增首页入口。
- 接口：`GET/PATCH /api/admin/structures`、`POST /api/admin/structures/collect`、`POST /api/admin/structures/video-collect`、`POST /api/admin/structures/article`、`POST /api/admin/structures/generate`、`PATCH /api/admin/structures/templates/{id}`、`POST /api/admin/structures/templates/{id}/versions`、`POST /api/admin/structures/recordings`、`GET /api/admin/structures/recordings/{id}/file`、`PATCH /api/admin/structures/samples/{id}`、`POST /api/admin/structures/samples`（手工视频样本）。
- 模块：`src/modules/structure/`；跨模块只通过 `src/shared/contracts/structure-templates.ts` 取生成用 prompt 片段，视频经 `src/shared/contracts/structure-recordings.ts` 取本地录屏素材。
- 桥接：`POST /structures/collect`、`POST /structures/video-collect`、`POST /structures/article`（本机 9400，Bearer token）。

## 数据

| 表 | 内容 |
|----|------|
| `structure_templates` | 平台、`kind`（`article / video`）、名称、`skeleton`（JSON：开头 / 分段角色与占比 / 节奏 / 结尾 / 图片节奏 / 标题风格）、视频字段（时长 / 钩子类型 / 分镜数 / 字幕风格 / CTA）、`tricks`（JSON 字符串数组）、`source_summary`（平台 + 示例标题 + 公开 URL）、`status`（`draft / active / archived`）、`origin`（`ai_extracted / manual`）、`sample_batch_id`、`version / root_template_id / parent_template_id`（ADR-104） |
| `structure_samples` | 平台、`kind`（`article / video`）、标题、公开链接（视频样本可空）、`structure`（JSON 统计；视频为结构拆解）、视频字段、`signals`（JSON）、`fingerprint`、`source`（`search / paste / manual`）、`source_type`（`public / manual / local_recording`）、`author_followers / like_count / published_at`、`low_follower_high_like`、`confirmed_at`、`source_file_path`、`batch_id`、`status`（`pending / used / dismissed`）、`collected_at` |
| `structure_runs` | 每轮采集：状态 `ok / partial / skipped / failed`、`results`（每源读到 / 新增 / 重复 / 过滤 / 限速 / 原因）、`rate_limited` |

设置存在通用 `settings` 表：`structure_templates_enabled`（默认 `true`）、`structure_min_likes`、`structure_min_plays`、`structure:keyword_index:<platform>`。

## 采集

- **小红书 / 抖音 / B站**：复用 `radar` 的公开搜索页适配器与 `radar_settings.keywords`，每源每轮轮换一个词；只看列表里可见的点赞 / 播放，按阈值筛选后按信号从高到低取，最多 3 条。抖音需要登录态，读不到时 `skipped` 并写原因。
- **公众号**：两条公开来源——主人粘贴 `mp.weixin.qq.com/s...` 公开文章链接，或公开搜索引擎 Bing 的 `site:mp.weixin.qq.com <词>` 结果页。不登录、不读后台、不抓私域。
- **限速**：同平台两轮间隔 ≥60 秒，每天每平台 ≤3 轮，每轮每源 ≤3 条；被限速拦下的轮次不消耗当天额度。
- **失败即跳过**：登录、验证码、页面改版、0 条目、条目页跳到非条目地址，都记 `skipped` 并写原因；不重试、不换 IP、不伪造样本。

### 视频样本公开采集（ADR-104）

- 一次只采一个平台，关键词来自雷达设置或页面输入；小红书 / 抖音 / B站各回最多 5 条，视频号没有公开搜索页，直接 `skipped`。
- 只读公开搜索列表：标题、公开链接、点赞、作者粉丝量、时长、发布时间与话题。**不打开他人视频页、不下载视频、不保存作者主页**。
- 自动填时长、点赞、粉丝、赞粉比、话题、发布时间与 `low_follower_high_like`；钩子类型、分镜数、字幕风格、CTA 留空。列表里解析出的 `0` 粉丝按读不到存 `NULL`，不据此判低粉高赞。
- 低粉高赞门槛：粉丝可见且 ≤10000、点赞 ≥1000、赞粉比 ≥1。读不到粉丝或点赞不置标记。
- 采集到的视频样本 `confirmed_at=NULL`，必须人工补齐五个视频字段并确认后才进入模板归纳。

### 本地录屏导入（ADR-104）

- 入口在结构库「导入本地录屏」：可填本机绝对路径，也可页面上传；只接受 `.mp4 / .mov / .m4v / .webm`，≤2GB。
- 文件复制到 `data/uploads/recordings/<id>.<ext>`（`data/` 已 gitignore），源文件保持原位；不上传第三方、不公开。
- 本机 `ffprobe` 读时长 / 宽高 / 帧率 / 音视频编码 / 音轨；`ffmpeg` 场景切换切镜头（默认阈值 0.3，相邻切点 <0.8 秒合并）；镜头平均 <3 秒为快、≤8 秒为中、>8 秒为慢；在 10% / 50% / 90% 处抽 3 帧供人工看字幕。
- 落 `structure_samples`：`kind=video`、`source_type=local_recording`、`url=NULL`、`confirmed_at=NULL`、`status=pending`；结构 JSON 写镜头、节奏、抽帧路径与「字幕未知」。样本同时作为视频任务可选的本地录屏素材。
- 分析失败时保留已复制文件并报错，不写半条样本；重复导入同标题同文件由指纹去重。

## 结构拆解

桥接打开条目页后，在页面内把 DOM 收敛成快照，只返回这些统计：

- 标题层级（h1 / h2 / h3 数量）、正文段落数、平均段长、短段比例、估算分段数；
- 图片数量与首 / 中 / 尾位置、清单数与条目数；
- 开头 / 结尾类型：`question / story / number / list / call / statement`；
- 节奏：`short / medium / long`。

正文文本只在页面内用于判断开头 / 结尾类型，函数返回前丢弃；不下载图片、不落原文、不存作者。图片容器与正文容器分开配置（小红书图片在正文外的轮播里，公众号图片在正文内）。

## 模板生成与使用

1. 每个平台按 `kind` 取 `pending` 样本（≤10 条），交给现有大模型配置，最多生成 3 条模板，`status=draft`、`origin=ai_extracted`；成功归纳的样本标 `used`。视频模板必须带齐五个视频字段，否则该条作废；视频样本还必须已人工确认（`confirmed_at` 非空）才会被取到。
2. 主人可在运营页改名、`启用` / `停用`；只有 `active` 模板参与生成。审核区可按「图文 / 视频」筛选，视频样本可手工记录或从录屏 / 公开采集导入。
3. 修改模板不覆盖原行：`POST /templates/{id}/versions` 生成新 `draft` 版本，`version` 递增、`root_template_id` 指向首版、`parent_template_id` 指向被改版本；旧任务仍引用旧 id。注入时同家族只取最高 `active` 版本。
4. `copy-service` 生成时按平台取 active 图文模板：公众号 / 抖音把结构骨架作为「组织要求」追加进 prompt；小红书只在有 active 模板时走一次结构化改写，没有模板时保持原路径。视频工位按平台取 active 视频模板注入脚本生成，并把实际注入的模板 id 写进 `video_jobs.structure_template_ids`。
5. 总开关关闭或没有 active 模板时等于不启用；已有草稿不回溯改写，去 AI 规则、字数与题材限制不变。

## 结构—数据迭代

- 按 `video_jobs.structure_template_ids` 汇总每条模板的任务数、已发布数、有指标作品数与观测天数，并计算播放 / 点赞 / 评论 / 分享 / 收藏 / 完播率均值；同时给全站基线。
- 门槛沿用数据反馈：至少 3 条有指标作品、观测至少 7 天；不足时页面显示「样本不足」并写出缺什么，不下结论。
- 达标后与全站均值比较：均赞 ≥1.2 倍或完播率高 5 个百分点 → 保留；均赞 ≤0.7 倍或完播率低 8 个百分点 → 淘汰；其余 → 修改。建议只作提示，不自动改模板、不自动停用。
- 页面同时显示模板版本、样本数（`sample_batch_id` 对应批次）、任务数与均指标；旧版本仍可查看，旧任务仍指向旧版本。

## 边界

- 只读公开页面；不点发布、点赞、关注、转发，不进入私信或后台。
- 不下载 / 搬运平台视频；不打开他人主页；不登录他人账号；不绕验证码 / 风控，不做多账号。
- 录屏只在本机 `data/uploads/recordings/` 处理，不上传第三方、不公开；不删除源文件。
- 不存正文、不存作者账号、不下图；样本只有标题、公开链接、结构统计、公开可见的粉丝 / 点赞与本地录屏路径。
- 视频样本未人工确认不参与模板归纳；模板修改不改旧行；不自动启用新版本、不自动淘汰。
- 不做评分、收入、首页入口；不自动发表。
- 模板先生成草稿，启用是主人的显式动作。
