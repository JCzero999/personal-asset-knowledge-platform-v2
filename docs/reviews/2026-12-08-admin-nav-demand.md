# 2026-12-08 后台「运营」分组、需求主题页三区与已通过区迁移

- 任务：后台侧边栏新增「运营」分组；`/admin/demand-topics` 重排为三区并改筛选局部刷新；候选链接新窗口；「已通过」列表迁到 `/admin/generated-packs` 顶部。
- 结论：succeeded（四项闸门全绿；服务端渲染与队列接口已用 mock 身份实跑，浏览器点选未做，见「未做 / 残留」）。
- 环境：Windows 11、`master`、Local SQLite；`npm run build` 后另起 `next start -p 3100` 验证渲染。未 push。
- 边界：未改数据表 / 迁移、六维与五维评分、收入口径、首页（非后台）入口；未删除页面或接口。

## 成功标准与证据

### C1 侧边栏新增「运营」分组，收入看板只移出菜单

✅ EV-FILE：`src/components/directory.tsx` 321–381
- `system` 只保留系统状态、大模型、审计日志；
- 新增 `operations`：需求主题、生成知识包、交付与经营、自媒体运营；
- 渲染顺序为 `概览 / 分类与标签 / 账号 / 运营 / 运维`；收入看板没有加入 `operations`。

✅ EV-CMD：mock 身份实跑渲染 `/admin/demand-topics`：

```text
DATABASE_PATH=/tmp/app-mock.db AUTH_MODE=mock node node_modules/next/dist/bin/next start -p 3100
curl -s --compressed http://127.0.0.1:3100/admin/demand-topics
grep -o '运营</p>\|运维</p>\|收入看板' /tmp/mock-demand.html
# 输出：运营</p> 1 次；运维</p> 1 次；收入看板 0 次（菜单里已移除）
```

`/admin/revenue` 路由与 `/api/admin/revenue` 未改，直接访问仍可用。验证使用 `data/app.db` 的临时副本 `/tmp/app-mock.db`，没有向仓库数据库写入 mock 用户。

### C2 需求主题页三区、间距与说明收短

✅ EV-FILE：`src/app/admin/demand-topics/page.tsx` 102–243
- 外层 `admin-section-stack`；第一区「收集状态」、第二区表单、第三区「选题雷达」；
- 长段来源 / 密钥 / 登录说明收进 `<details className="admin-details">`；
- 雷达「立即采集 / 总开关 / 各源开关 / 关键词」仍在原控件，候选表与采集记录保留。

✅ EV-FILE：`src/app/globals.css` 8900–8997
- `.admin-section-stack` 用 24px 间距；`.admin-details` / `.admin-details-note` / `.admin-form-panel .llm-fields` / `.radar-controls` 补内边距；640px 以下收缩到 16px。

✅ EV-CMD：同一渲染结果中 `admin-section-stack` 出现 2 次、「收集状态」「自己补一条」「选题雷达」均出现。

### C3 状态筛选改客户端局部刷新，保留 URL 状态

✅ EV-FILE：`src/components/demand-queue.tsx`
- 63 行：`GET /api/admin/demand-topics?status=<filter>`；
- 82–101 行：`history.replaceState` 写回 `?status=`，`pending` 省略；失败时回退筛选与 URL；
- 113–127 行：下拉 `onChange` 直接触发，没有「查看」按钮；
- 176 行：审核成功后用 `onChanged` 按当前筛选重拉，不整页刷新。

✅ EV-FILE：`src/components/demand-events.ts`；`src/components/demand-topic-controls.tsx` 补录 / 收集成功后发页内事件；`src/components/radar-controls.tsx` 候选通过后同时通知队列并刷新候选表。

✅ EV-CMD：mock 身份请求队列接口：

```text
curl -s "http://127.0.0.1:3100/api/admin/demand-topics?status=approved"
# 200；JSON keys: items,counts；items=7；counts={"pending":0,"approved":7,"rejected":0}
```

✅ EV-CMD：页面 HTML 不含 `>查看<`（grep 计数 0），下拉选项为待审核 / 已通过 / 已拒绝 / 全部。

### C4 候选链接新窗口

✅ EV-FILE：`src/app/admin/demand-topics/page.tsx` 192 行：`target="_blank" rel="noreferrer"`。

mock 用户的雷达候选为空，渲染 HTML 里没有候选链接样例；该行由类型检查与构建覆盖。

### C5 已通过区迁到生成知识包页顶部

✅ EV-FILE：`src/app/admin/generated-packs/page.tsx` 45–99：顶部「已通过的需求主题（N）」表格，列与旧列表一致，每行 `GeneratePackButton`；下方「怎么用」与生成物列表保留。

✅ EV-CMD：mock 身份渲染 `/admin/generated-packs`：

```text
curl -s --compressed http://127.0.0.1:3100/admin/generated-packs
# HTML: 已通过的需求主题（<!-- -->7<!-- -->）
# 表格内出现 7 条已通过题目，每行一个「生成知识包」按钮；下方仍是生成物列表
```

需求主题页已移除 `GeneratePackButton` 引用；队列的「已通过」筛选保留为只读视图，并提供「去生成知识包」链接。

### C6 四项质量闸门

✅ EV-CMD（全部退出码 0）：

```text
npm run typecheck → exit 0，无输出
npm run lint      → exit 0；20 problems (0 errors, 20 warnings)，均为既有 warning
npm run build     → exit 0；✓ Compiled successfully in 1930ms
npm test          → exit 0；Test Files 116 passed | 3 skipped (119)
                     Tests 1357 passed | 5 skipped (1362)
npm run check:theme    → exit 0；0 失败
npm run check:contrast → exit 0；41/41 组通过
```

### C7 文档同步

✅ EV-FILE：
- `docs/05_CHANGELOG.md` 顶部新增 2026-12-08 条目；
- `docs/modules/admin.md` 增加后台目录分组与收入看板说明；
- `docs/modules/demand.md` 增加页面结构、局部刷新与已通过区迁移；
- `docs/modules/studio.md` 增加生成知识包页顶部列表与运营目录；
- `HANDOFF_PROMPT.md` 当前状态与测试数更新；
- `plan.md`「后续工作 → 已完成」追加一条。

## 未做 / 残留

- 没有在真实 Logto 登录态下做浏览器点选截图；本 worker 没有管理员会话。已用 `AUTH_MODE=mock` 在临时库副本上验证服务端渲染与队列接口，客户端筛选逻辑由类型检查、构建和代码路径覆盖。仓库没有 DOM 测试环境，未新增组件交互测试。
- 需求主题页仍保留「已通过」筛选作为只读历史视图；带「生成知识包」按钮的列表已按要求整体迁到生成知识包页。
- 未新增数据库迁移，未改表结构；未改评分、收入口径与首页入口。
- 未 push；未提交 `.tmp-*`、数据库、压缩包等既有未跟踪文件。
