请先按顺序读完这四份，再动手：

1. `AGENTS.md`：执行约束（先分流、单 Agent 四角色、乐高原则、文档纪律）。
2. `plan.md` 的「后续工作」一节：已经做到哪、不要重做阶段 0–5。
3. `docs/20_FOLLOWUP_BLUEPRINT.md`：后续开发的唯一依据，不要加蓝图里没有的功能。
4. `docs/22_TODO.md`：当前还没做的事，按 P0 → P1 → P2 做；需要使用者参与的事在那张表的最上面。

## 现状（2026-12-06）

- 资产工作台、检索、图谱、打分、归档、导出都在，首页入口不动。
- 已完成并接入真实链路：需求主题与规则自动通过（留痕 / 可撤回）、生成知识包、闲鱼上架与交付、收入看板、交付与经营模块。
- 自媒体运营模块 `media` 已落地：`/admin/media` 管期、各平台文案、轮播图、合集、数据、线索与发布开关；工作台有只读「今日运营」卡。
- 小红书已真实发出第一篇图文，链接 `https://www.xiaohongshu.com/explore/6b153693000000001b028a05`。
- 本机桥接 `scripts/media-bridge.mts`（`127.0.0.1:9400`，Bearer token）+ 运营循环 `scripts/ops-loop.mts`（每 10 分钟）；两者由 `scripts/autostart.ps1` 开机拉起，心跳写 `data/ops/status.json`，工作台与 `/admin/media` 可见。
- 待办、依赖与验收标准全在 `docs/22_TODO.md`。**下一步从 P0-1（公众号发布）开始。**

## 不能碰

- 不改现有首页入口；不换掉现在的上传、解析、检索、图谱、打分、归档、导出。
- 不改个人资产的六维 / 五维评分，不把未审核题目或生成草稿自动送去打分、自动写进知识库。
- 不删数据、不删文件来「整理」，不执行 `docker compose down -v`。
- 不把密钥、token、Cookie 写进仓库或文档；平台不存账号密码。
- 不用非官方接口或个人账号采集抖音、快手、小红书、B 站、X；发布侧只允许通过本机桥接 + ego lite 专用 Space 使用现有个人账号。
- 不接入小暴通；不把 AI 成本或其他开支混进收入看板。
- 阶段 5 之后的工作不是阶段 6，进度只写 `plan.md` 的「后续工作」。

## 做完一件的标准

1. 代码在模块目录内，跨模块只走 `src/shared/contracts/`。
2. `npm run typecheck`、`npm run lint`、`npm run build`、全量 Vitest 全绿。
3. 更新 `plan.md`（后续工作）、`docs/05_CHANGELOG.md`、受影响的 `docs/modules/*.md`；踩过的坑写 `solutions.md`；完成项从 `docs/22_TODO.md` 划掉。
4. 不提交 `.env.local`、数据库、下载的压缩包与临时脚本。
