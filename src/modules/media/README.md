# media · 自媒体运营

- `logic/platforms.ts`：平台注册表（字数、标签数、内容形式、执行方式、当前状态）。
- `logic/episode-service.ts`：期。从知识包 / 外库资产 / 手写内容起一期，公开正文去掉生成说明与元数据。
- `logic/copy-service.ts`：各平台文案。起期时按目标平台一次生成；按平台规则截断、去 Markdown、抽标签；抖音复用去 AI 味改写并带 3–5 个话题；有排期进 `queued`，已发布冻结。
- `logic/douyin-copy.ts`：抖音图文的口语化改写与话题解析（ADR-082）。模型不可用或输出不合格时退回纯文本正文，标签由 `copy-service` 再补确定性抽取。
- `logic/collection-service.ts`：合集 / 系列的登记与映射。
- `logic/publish-service.ts`：manual / auto 发布；auto 交给本机桥接，按每日上限限流，失败只记 failed。
- `logic/settings-service.ts`：发布模式与每日上限。
- `logic/metrics-service.ts`：阅读、点赞、评论、分享、涨粉；今日运营合计。
- `logic/lead-service.ts`：线索只留题目文字，支持单条 / 批量粘贴导入，转成需求主题再走审核。
- `logic/comment-service.ts`：只读评论采集。默认关闭；只读自己已发布的小红书作品，限速分批、失败退避；桥接从自己的主页点开笔记（直接链接缺 `xsec_token` 会 404），不可用记 skipped，不报 500。每轮记录写 `media_comment_syncs`，不存评论原文。
- `logic/loop.ts`：一轮自媒体 tick（自动排期 + 需求自动审核 + 到期发布）。
- `logic/assembly-service.ts`：已通过需求每日自动装配（默认关闭，ADR-079）。只处理 approved，每天最多 1 次，7 天同指纹去重，失败写 failed 当天不重试。
- `logic/auto-schedule.ts`：内容自动排期（默认开启，ADR-081）。把没有 `publishAt` 的 `draft` / `ready` 期排到下一个可用本地发布日的 `HH:mm`；每天最多 1 期，已有排期不覆盖；只写时间与 `queued` / `scheduled` 状态，不直接发布。
- `logic/ops-status.ts`：只读本机循环心跳（`data/ops/status.json`）与告警历史（`alerts.jsonl`），页面显示桥接在线 / 离线、保活 checks 与最近告警。
- `logic/ops-health.ts`：保活检查、连续失败状态机与通知适配器（默认只写本机；webhook 由 `OPS_ALERT_WEBHOOK_URL` 开启）。独立看门狗入口 `scripts/ops-watchdog.mts`。
- 入口：`/admin/media`，在「运营」目录里；工作台另有一张只读「今日运营」卡。
- 约定见 `policy.md`，决策见 ADR-068 / ADR-069 / ADR-074 / ADR-079，桥接见 `scripts/media-bridge.mts`。
