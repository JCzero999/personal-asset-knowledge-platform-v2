# structure · 内容结构模板库 v1

从公开样本里拆出「组织方式」，由模型归纳成各平台模板；启用后的模板作为「组织要求」注入文案生成。只学结构，不搬正文、不下图、不存作者，也不读微信后台。见 ADR-091。

平台各一套：图文 `xiaohongshu` / `douyin` / `wechat_mp` / `bilibili`，视频 `douyin` / `wechat_channels` / `xiaohongshu` / `bilibili`；公众号优先。见 ADR-099（视频 `kind` 与字段）。

## 入口

- 页面：`/admin/media` 的「结构模板」区，锚点 `media-structures`，已进页内目录；不新增首页入口。
- 接口：`GET/PATCH /api/admin/structures`、`POST /api/admin/structures/collect`、`POST /api/admin/structures/article`、`POST /api/admin/structures/generate`、`PATCH /api/admin/structures/templates/{id}`、`PATCH /api/admin/structures/samples/{id}`、`POST /api/admin/structures/samples`（手工视频样本）。
- 模块：`src/modules/structure/`；跨模块只通过 `src/shared/contracts/structure-templates.ts` 取生成用 prompt 片段。
- 桥接：`POST /structures/collect`、`POST /structures/article`（本机 9400，Bearer token）。

## 数据

| 表 | 内容 |
|----|------|
| `structure_templates` | 平台、`kind`（`article / video`）、名称、`skeleton`（JSON：开头 / 分段角色与占比 / 节奏 / 结尾 / 图片节奏 / 标题风格）、视频字段（时长 / 钩子类型 / 分镜数 / 字幕风格 / CTA）、`tricks`（JSON 字符串数组）、`source_summary`（平台 + 示例标题 + 公开 URL）、`status`（`draft / active / archived`）、`origin`（`ai_extracted / manual`）、`sample_batch_id` |
| `structure_samples` | 平台、`kind`（`article / video`）、标题、公开链接（视频样本可空）、`structure`（JSON 统计；视频为结构拆解）、视频字段、`signals`（JSON）、`fingerprint`、`source`（`search / paste / manual`）、`batch_id`、`status`（`pending / used / dismissed`）、`collected_at` |
| `structure_runs` | 每轮采集：状态 `ok / partial / skipped / failed`、`results`（每源读到 / 新增 / 重复 / 过滤 / 限速 / 原因）、`rate_limited` |

设置存在通用 `settings` 表：`structure_templates_enabled`（默认 `true`）、`structure_min_likes`、`structure_min_plays`、`structure:keyword_index:<platform>`。

## 采集

- **小红书 / 抖音 / B站**：复用 `radar` 的公开搜索页适配器与 `radar_settings.keywords`，每源每轮轮换一个词；只看列表里可见的点赞 / 播放，按阈值筛选后按信号从高到低取，最多 3 条。抖音需要登录态，读不到时 `skipped` 并写原因。
- **公众号**：两条公开来源——主人粘贴 `mp.weixin.qq.com/s...` 公开文章链接，或公开搜索引擎 Bing 的 `site:mp.weixin.qq.com <词>` 结果页。不登录、不读后台、不抓私域。
- **限速**：同平台两轮间隔 ≥60 秒，每天每平台 ≤3 轮，每轮每源 ≤3 条；被限速拦下的轮次不消耗当天额度。
- **失败即跳过**：登录、验证码、页面改版、0 条目、条目页跳到非条目地址，都记 `skipped` 并写原因；不重试、不换 IP、不伪造样本。

## 结构拆解

桥接打开条目页后，在页面内把 DOM 收敛成快照，只返回这些统计：

- 标题层级（h1 / h2 / h3 数量）、正文段落数、平均段长、短段比例、估算分段数；
- 图片数量与首 / 中 / 尾位置、清单数与条目数；
- 开头 / 结尾类型：`question / story / number / list / call / statement`；
- 节奏：`short / medium / long`。

正文文本只在页面内用于判断开头 / 结尾类型，函数返回前丢弃；不下载图片、不落原文、不存作者。图片容器与正文容器分开配置（小红书图片在正文外的轮播里，公众号图片在正文内）。

## 模板生成与使用

1. 每个平台按 `kind` 取 `pending` 样本（≤10 条），交给现有大模型配置，最多生成 3 条模板，`status=draft`、`origin=ai_extracted`；成功归纳的样本标 `used`。视频模板必须带齐五个视频字段，否则该条作废。
2. 主人可在运营页改名、`启用` / `停用`；只有 `active` 模板参与生成。审核区可按「图文 / 视频」筛选，视频样本可手工记录。
3. `copy-service` 生成时按平台取 active 图文模板：公众号 / 抖音把结构骨架作为「组织要求」追加进 prompt；小红书只在有 active 模板时走一次结构化改写，没有模板时保持原路径。视频工位按平台取 active 视频模板注入脚本生成。
4. 总开关关闭或没有 active 模板时等于不启用；已有草稿不回溯改写，去 AI 规则、字数与题材限制不变。

## 边界

- 只读公开页面；不点发布、点赞、关注、转发，不进入私信或后台。
- 不存正文、不存作者、不下图；样本只有标题、公开链接、结构统计与列表信号。
- 不绕验证码 / 风控，不做多账号。
- 不做评分、收入、首页入口；不自动发表。
- 模板先生成草稿，启用是主人的显式动作。
