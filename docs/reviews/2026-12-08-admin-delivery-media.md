# 2026-12-08 交付与经营 / 自媒体运营页目录与分区

- 任务：`/admin/delivery` 与 `/admin/media` 各加一列「目录」；功能区加标题与说明，操作按钮跟随对应区块，长列表可折叠；只重排与导航，不加功能。
- 结论：succeeded（四项闸门全绿；两页已用 mock 身份在临时库副本上启动生产构建实跑，并用浏览器验证桌面 / 窄屏布局、目录跳转与高亮、折叠）。
- 环境：Windows 11、`master`、Local SQLite；`npm run build` 后用 `next start -p 3100`，`AUTH_MODE=mock`，`DATABASE_PATH` 指向临时库副本。未 push。
- 边界：未改数据表 / 迁移、查询、上传 / 解析 / 检索 / 图谱 / 打分 / 归档 / 导出、评分口径、收入口径、发布 / 采集 / 审核逻辑、权限判断与首页入口。

## 成功标准与证据

### C1 两页各有页内目录，桌面常驻、窄屏顶部条

✅ EV-FILE：`src/components/admin-toc.tsx`
- `AdminToc` 声明 `{ id, label }[]`，渲染 `nav[aria-label="本页目录"]`；
- 点击调用 `scrollIntoView({ behavior, block: "start" })`，减少动态效果时退回 `auto`，并 `history.replaceState` 写回 `#id`；
- 滚动监听取 `.detail-scroll`（内部滚动容器），按命中线计算当前区块；`aria-current="location"` 与 `.is-active` 同步高亮；
- 只做导航，不读业务数据、不发请求。

✅ EV-FILE：`src/components/admin-shell.tsx` 27–52、78–90
- `AdminPageShell` 新增可选 `toc`；传了才包 `.admin-page-layout` 与 `.admin-page-main`，其它后台页面仍直接渲染 children。

✅ EV-FILE：`src/app/globals.css`「页内目录与分区（ADR-088）」
- 默认顶部 sticky 胶囊条（横向滚动、隐藏滚动条）；
- `@media (min-width: 1400px)` 改为 `grid-template-columns: minmax(0, 1fr) 176px`，目录 `position: sticky`；
- `.admin-anchor` 在窄屏 `scroll-margin-top: 108px`，桌面 24px，跳转不被 sticky 条遮住。

✅ EV-CMD：浏览器实跑 `getComputedStyle`

```text
1600px: columns = "884px 176px"; tocPosition = sticky; toc = 6 项（交付）/ 7 项（运营）
1000px: display = flex; tocPosition = sticky; overflowX = auto
```

✅ EV-SHOT：
- `docs/reviews/assets/2026-12-08-admin-delivery-media/delivery-desktop.png`
- `docs/reviews/assets/2026-12-08-admin-delivery-media/delivery-narrow.png`
- `docs/reviews/assets/2026-12-08-admin-delivery-media/media-desktop.png`
- `docs/reviews/assets/2026-12-08-admin-delivery-media/media-narrow.png`

### C2 目录跳转与当前区块高亮

✅ EV-CMD：在 `/admin/media` 点击目录「运营规则」，等待锚点与滚动后读取：

```text
hash       = "#media-rules"
active     = "运营规则"
scrollTop  = 2829
targetTop  = 44.56px（可见，未被顶部遮住）
```

✅ EV-SHOT：`docs/reviews/assets/2026-12-08-admin-delivery-media/media-jump-rules.png`（右侧「运营规则」高亮）。

### C3 交付与经营页分区、标题与说明

✅ EV-FILE：`src/app/admin/delivery/page.tsx`
- 目录 6 项：本月概览 / 销售渠道 / 交付方式 / 订单归因 / 经营开支 / 本月每日；
- 「本月概览」包住 4 张统计卡与「本月目标」，并补一句分区说明；渠道标题改为「销售渠道」，每日标题改为「本月每日收支」；
- 每个面板保留或补充 `h2` + 一句说明；「记一笔开支」与「开支记录」仍作为「经营开支」区块，只有 `settings:write` 时显示表单；
- 未改查询与任何写接口。

✅ EV-CMD：生产构建页面 HTML：

```text
aria-label="本页目录" 1 处；id="delivery-overview|channels|mediums|orders|costs|daily" 各 1 处
目录 6 项 + 当前项 is-active
```

### C4 自媒体运营页分区、标题与说明

✅ EV-FILE：`src/app/admin/media/page.tsx`
- 目录 7 项：今日概览 / 运行状态 / 内容与发布 / 作品数据 / 线索与需求 / 运营规则 / 平台；
- 「内容与发布」把待发表清单、起一期表单、内容期列表收在一起，按钮跟随目标列表；
- 「作品数据」把登记表单、近 7 天、自动采集记录收在一起；「线索与需求」把录线索与线索箱收在一起；
- 「运营规则」把发布 / 排期 / 评论 / 审核开关、评论读取面板与自动装配记录收在一起；
- 所有 `canWrite` 判断与写操作均保留原条件。

✅ EV-CMD：生产构建页面 HTML：

```text
aria-label="本页目录" 1 处；id="media-overview|health|episodes|data|leads|rules|platforms" 各 1 处
分区标题出现顺序与目录一致
```

### C5 长列表折叠

✅ EV-FILE：
- 交付页订单表与每日明细使用 `.admin-inline-details`（`<details>`）；
- 媒体页每期文案表使用 `.media-episode-copies`，`open={episode.status !== "published"}`，已发布期默认收起。

✅ EV-CMD：临时库副本把一期数据的 owner 指到 mock 身份后读取：

```text
before: open=false, summary="平台文案（3 条）"
点击 summary 后: open=true, rows=3, active="内容与发布"
```

✅ EV-SHOT：
- `media-episode-fold-closed.png`
- `media-episode-fold-open.png`

### C6 四项质量闸门

✅ EV-CMD（全部退出码 0）：

```text
npm run typecheck → exit 0，无输出
npm run lint      → exit 0；20 problems (0 errors, 20 warnings)，均为既有 warning
npm test          → exit 0；Test Files 117 passed | 3 skipped (120)
                     Tests 1363 passed | 5 skipped (1368)
npm run build     → exit 0；✓ Compiled successfully in 2.1s
npm run check:theme    → exit 0；129 名（31 几何 + 98 主题）· 8 块集合一致 · 0 失败
npm run check:contrast → exit 0；41/41 组通过
```

### C7 文档同步

✅ EV-FILE：
- `docs/03_DECISIONS.md`：新增 ADR-088（页内目录与两页分区）；
- `docs/05_CHANGELOG.md`：顶部新增 2026-12-08 条目；
- `docs/modules/admin.md`：新增「页内目录」；
- `docs/modules/delivery.md`：新增「页面结构」；
- `docs/modules/media.md`：新增「页面结构」；
- `HANDOFF_PROMPT.md`：最近变化追加一条，当前测试数改为 120 文件 / 1368 条；
- `plan.md`：「后续工作 → 已完成」追加一条。

## 未做 / 残留

- 没有在真实 Logto 登录态下做浏览器点选截图；本 worker 没有管理员会话。已用 `AUTH_MODE=mock` 在临时库副本上启动生产构建验证。
- 临时库副本仅用于截图，曾把该副本内 `media_episodes.owner_sub` / `media_leads.owner_sub` 改成 mock 身份以显示已有内容；仓库数据库未改。
- 目录高亮与折叠交互由浏览器实跑覆盖；仓库没有 DOM 测试环境，未新增组件交互测试。
- 视口 1280–1399px 使用顶部横向条而不是右侧目录，避免内容列被挤得过窄；≥1400px 才是右侧常驻列。
- 未新增数据库迁移，未改评分、收入口径与首页入口；未 push，未提交 `.tmp-*`、数据库、压缩包等既有未跟踪文件。
