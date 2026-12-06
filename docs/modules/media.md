# media

自媒体运营。资产工作台的产物可以走闲鱼交付，也可以走这里做成图文；两条是并列分支，不是先后步骤。

页面在 `/admin/media`，入口在「系统」里。工作台概览另有一张只读的「今日运营」卡。首页入口不动。

## 能力

- 从生成知识包、外库资产或手写内容起一期。
- 起一期时勾选目标平台（当前为小红书 / 公众号），提交后一次生成这些平台的文案；不用先建期再逐平台生成。
- 按平台规则生成文案：小红书截断标题、去 Markdown、抽标签；公众号保留长正文。重新生成沿用这一期已有文案的平台，不把未选的平台建出来。
- 排期进入队列：有 `publishAt` 的期，文案状态为 `queued`（排队中）、期为 `scheduled`（已排期）；没有排期时文案为 `draft`（文案已备）、期为 `ready`（待发布）。手动点「发布」或运营循环 auto 调度都从这份队列走。
- 一期可带多张轮播图（小红书最多 18 张），按顺序保存和发布；合集 / 系列单独登记，文案可挂到某个合集。
- 排期与发布：`manual` 只准备，`auto` 交给本机桥接，按平台每日上限限流。公众号缺官方凭据时，桥接会把内容填进已登录的编辑器，停在发表前，仍算 `manual`。
- 登记阅读、点赞、评论、分享、涨粉；工作台看今日合计。
- 收评论 / 私信线索，只留题目文字；转成需求主题后走 demand 的审核。
- 发布设置与需求自动审核设置都在这里改。
- 本机循环心跳：`scripts/ops-loop.mts` 每轮写 `data/ops/status.json`（桥接是否在线、轮次、本轮错误数）；工作台卡片和 `/admin/media` 顶部会显示。

## 边界

- 平台不存账号密码、不存 Cookie、不存会话令牌。
- 发布执行在 `scripts/media-bridge.mts`（`127.0.0.1:9400`，Bearer token）。桥接不可用时自动模式退回 `manual`，平台照常可用。
- 桥接与运营循环由 `scripts/autostart.ps1` 在图示开机时拉起（快捷方式带 `-App`，应用也一起起）；心跳读不到只显示「还没跑过」，不报错。
- 小红书用 ego lite 的 `media-publish` TaskSpace；公众号有 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时走官方 API，没有时由桥接在已登录的 `mp.weixin.qq.com` 编辑器里填好标题、正文、封面，停在「发表」按钮前，返回 `manual`，不点发表、不写假 URL。真实发表后由人在文案行点「登记已发布」回填链接。见 ADR-070。
- 抖音、视频号在注册表里标 `planned`，本轮不发布。
- 阅读与互动只进 `media_metrics`，不写收入看板。
- 线索不保存评论者名字、账号、头像；不直接进知识库。
- 生成内容仍带「生成内容」标记，不自动打分。

## 数据表

`media_episodes`、`media_copies`、`media_metrics`、`media_leads`、`media_settings`、`media_collections`。迁移见 `drizzle/0025_media_operations.sql` 与 `drizzle/0026_media_copy_images.sql`。

## 相关

- 决策：`docs/03_DECISIONS.md` ADR-068、ADR-069、ADR-070、ADR-071。
- 接口：`docs/06_API.md` 7.13。
- 桥接与踩坑：`solutions.md`。
