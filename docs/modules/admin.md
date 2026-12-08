# admin

只读总览、服务探测、价值兜底计数。最近失败包含评分队列。登录、词表写入和密钥存储不在本模块。

## 一级入口与第二列目录

第一列图标栏在「工作台 / 检索 / 图谱 / 系统」之后新增管理员入口「运营」（`src/core/layout/nav.ts`，`NavKey = operations`，图标 `operations`）。首页左侧仍只显示原来四项：`homeNavItemsFor` 会过滤掉运营，`navItemsFor` 才包含它。

进入四个运营页（`/admin/demand-topics`、`/admin/generated-packs`、`/admin/delivery`、`/admin/media`）任一项时，图标栏高亮「运营」，第二列由 `OperationsDirectory` 给出这四项；`AdminDirectory` 只保留「概览 / 分类与标签 / 账号 / 运维」，不再有「运营」分组。路径判定共用 `ADMIN_OPERATIONS` 与 `isAdminOperationsPath`，`AdminForbidden` 也按同一路径显示对应第二列，权限拒绝时不会跳回系统目录。

收入看板只从菜单移除：`/admin/revenue` 页面与接口保留，直接访问 URL 仍可用。首页（非后台）入口不动。

## 页内目录

`AdminPageShell` 支持可选的 `toc` 参数（`src/components/admin-toc.tsx`，ADR-088）。传了 `{ id, label }[]` 时，页面渲染「内容 + 页内目录」；不传保持原版式。桌面 ≥1400px 目录常驻右侧，窄屏收成顶部横向条（支持毛玻璃，`backdrop-filter` 不可用时回落实底）；仅做锚点、平滑滚动与当前区块高亮，不读业务数据、不改接口。页面滚到底时高亮最后一个区块，避免末尾目录项永远点不亮。

当前使用页：四个运营页全部使用。

- 交付与经营：本月概览 / 销售渠道 / 交付方式 / 订单归因 / 经营开支 / 本月每日。
- 自媒体运营：今日概览 / 选资产发布 / 运行状态 / 内容与发布 / 结构模板 / 作品数据 / 线索与需求 / 运营规则 / 平台。
- 需求主题：收集状态 / 自己补一条（只读账号不显示）/ 选题雷达 / 需求队列。
- 生成知识包：已通过题目 / 怎么用 / 生成物列表。

边界与验收见 `src/modules/admin/policy.md`。页面仍在 `src/app/admin`，URL 未改。
