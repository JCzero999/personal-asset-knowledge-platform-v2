# media · 自媒体运营

- `logic/platforms.ts`：平台注册表（字数、标签数、内容形式、执行方式、当前状态）。
- `logic/episode-service.ts`：期。从知识包 / 外库资产 / 手写内容起一期，公开正文去掉生成说明与元数据。
- `logic/copy-service.ts`：各平台文案。起期时按目标平台一次生成；按平台规则截断、去 Markdown、抽标签；有排期进 `queued`，已发布冻结。
- `logic/collection-service.ts`：合集 / 系列的登记与映射。
- `logic/publish-service.ts`：manual / auto 发布；auto 交给本机桥接，按每日上限限流，失败只记 failed。
- `logic/settings-service.ts`：发布模式与每日上限。
- `logic/metrics-service.ts`：阅读、点赞、评论、分享、涨粉；今日运营合计。
- `logic/lead-service.ts`：线索只留题目文字，转成需求主题再走审核。
- `logic/loop.ts`：一轮自媒体 tick（需求自动审核 + 到期发布）。
- `logic/ops-status.ts`：只读本机循环心跳（`data/ops/status.json`），页面显示桥接在线 / 离线。
- 入口：`/admin/media`，在「系统」目录里；工作台另有一张只读「今日运营」卡。
- 约定见 `policy.md`，决策见 ADR-068 / ADR-069，桥接见 `scripts/media-bridge.mts`。
