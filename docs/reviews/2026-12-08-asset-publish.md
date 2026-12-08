# 选资产直接发布（2026-12-08）

## 范围

主人要求「直接把平台里已有的资产发布出去」：在 `/admin/media` 顶部选一条或多条内外库资产，选小红书 / 公众号 / 抖音图文，立即发或排期；多选资产各出一篇，多平台各生成一份文案；复用现有发布、配图与排期链路，不新造发布器。

不在本工单：改评分 / 收入口径、删除数据、多账号、绕风控、自动点公众号「发表」、首页入口。

## 实现

### 适配层

新增 `src/modules/media/logic/asset-publish.ts`：

- `listPublishableAssets(db, ownerSub, { search, library, limit })`：走现有 `listObjects`，`type=asset`，内库 / 外库都列，按 `ownerSub` 收口；支持 `q` 与 `library` 筛，最多 50 条。
- `publishAssetsFromSelection(db, actor, body, { bridge, now, deps })`：
  1. 解析输入：`assetIds`（1–20 条、去重）、`platforms` 必须显式给且只接受已接入图文平台、`timing=now|schedule`；
  2. 每条资产用现有 `createEpisode({ sourceKind: "asset", sourceId })` 建独立一期（标题 / 题目 / 正文由资产标题与描述收敛到既有 120 / 200 字与正文非空限制）；
  3. 走现有 `prepareCopies` 按平台生成文案与配图；
  4. 立即发走现有 `publishEpisode`，不覆盖 `mode`，按当前运营规则执行：`auto` 才交桥接，`manual` / 没桥接只准备，缺图 / 桥接失败按原逻辑降级 `manual` / `failed`；
  5. 排期只把 `publishAt` 写进 `mediaEpisodes`，由 `prepareCopies` 把文案转 `queued`、期转 `scheduled`，到点仍由 `dispatchDueEpisodes` 处理；
  6. 单条资产建期 / 生成 / 发布出错只写在该条结果里，继续处理后面的资产。
- `listRecentAssetPublishes(db, ownerSub, limit)`：直接读 `media_copies` join `media_episodes`（`source_kind='asset'`）与 `objects`，返回资产、平台、状态、链接、最近更新时间；不另建提交表。

没有新增表、迁移、发布器或调度器。

### 页面与接口

- `src/app/admin/media/page.tsx`：在「今日概览」后新增 `#media-asset-publish`「选资产发布」区，并加入页内目录（ADR-088 的 `toc`）；下方「最近提交」读现有发布记录。
- `src/components/media-asset-publish-form.tsx`：客户端表单，资产勾选、关键字搜索、库别筛选、平台选择、立即 / 排期、提交结果摘要。
- `src/app/api/admin/media/asset-publish/route.ts`：
  - `GET`：`system:read`，`?q=`、`?library=internal|external`，返回本人资产；
  - `POST`：`settings:write`，批量提交，一次最多 20 条。
- `src/modules/media/index.ts`、`manifest.ts`：导出新服务与路由登记。

### 语义

- 多选 N 条资产 = N 个独立期，各自生成各平台文案并各自发布，不合并成一篇。
- 多平台 = 每个选中平台各一条 copy，沿用平台字数、标签、配图与每日上限。
- 立即发不绕过运营规则：`manual` 模式下只准备并停在「等你点发布」；`auto` 模式下才交给桥接。
- 排期是显式指令，不抢自动排期「每天最多 1 期」的规则；到期后仍按每平台每日上限逐条发，超出跳过并写原因。
- 公众号沿用既有行为：只填写，不点「发表」；失败不写假链接。

## 测试

新增 `tests/modules/media-asset-publish.test.ts`，9 条：

1. 资产→一期适配：标题与描述进正文，走既有文案与桥接；
2. 多选资产 = 多条各出一期，多平台各出一篇，不合并；
3. 排期只写 `publishAt`，不调桥接；文案 `queued`、期 `scheduled`；
4. 桥接失败只记 `failed`，不伪造成功；
5. `auto` 但没桥接退回 `manual`，`externalUrl` 为空；
6. 只选中的平台出文案；公众号走页面填写模式；
7. 单条资产不存在只记该条失败，其它资产照常发布；
8. 输入校验：必须显式选平台、排期必须有未来时间、资产不能为空；
9. 内外库都能列出、关键字 / 库别筛选生效；最近提交直接读发布记录。

## 四项闸门

- `npm run typecheck`：通过。
- `npm run verify`：`check:theme`、`check:contrast`（41/41 组）、`typecheck` 全通过。
- `npm run lint`：0 error，20 条既有 warning（与改动前一致）。
- `npm test`：121 个文件（118 通过 / 3 跳过），1377 条（1372 通过 / 5 跳过）。
- `npm run build`：通过（Next.js 16.4.6）。

## 真实验证

1. **真实库只读验证**（`data/app.db`，`migrate:false`）：`listPublishableAssets` 返回 5 条外库资产与真实标题；`listRecentAssetPublishes` 查询正常（此前没有资产来源期，返回空）。
2. **1 条最小真实提交**：用新适配层对真实库把资产「副业项目值不值得做：5步判断法」以 `wechat_mp`、`timing=now` 提交一次。
   - 已真实建期 `01M9A6FKBETN1RABSR7P1SEY5N`、生成公众号文案与 3 张配图（封面 / 流程图 / 数据卡），并调用本机桥接；
   - 桥接返回失败：`公众号页面填写失败：page.waitForSelector timed out after 15000ms: loc=role:button[name="确认"]`；
   - 文案记为 `failed`，没有写 `external_url`、没有点「发表」、没有伪造成功；按「别刷」要求未重试。
   - 结论：适配层 → 期 → 文案 → 配图 → 桥接的真实链路已跑通到桥接侧；公众号页面填写当前卡在「确认」按钮选择器，属于桥接侧的页面适配问题，不在本工单范围内。

## 残留风险

- 公众号桥接的「确认」按钮选择器超时（本次真实提交暴露），需要单独修页面适配后才能完成真实公众号草稿验证；本工单未改桥接。**后续（2026-12-08）：已在 `docs/reviews/2026-12-08-wechat-selector.md` 修复并真实跑通，封面、正文、合集均填好并停在发表前。**
- 排期是显式时间，多条期可落在同一时间点；到点仍受每平台每日上限约束，超出部分会跳过并写原因，不会无限连发。
- 「最近提交」包含所有 `source_kind=asset` 的期（包括原有「起一期」入口），不是只统计新表单提交的；这是为了让状态与链接始终来自同一份发布记录。
- 一次最多 20 条资产；批量提交不做跨资产事务，单条失败不回滚已成功的其它资产。
