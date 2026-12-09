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

## 运营河系的全节点卫星面板（ADR-120）

`/admin/operations` 的 38 颗卫星现在都在抽屉里渲染真实功能区块：自媒体 12 颗用 `src/lib/media-panels.ts` / `GET /api/admin/media/panel`（ADR-115）；需求主题 / AI 热点 / 内容抓取 / 生成知识包 / 交付与经营共 26 颗用 `src/lib/operation-panels.ts` / `GET /api/admin/operations/panel?node=`。

- `operation-panels.ts` 只声明面板 id、所属节点与兜底深链；`operations-galaxy.ts` 的每颗非媒体卫星填 `panel`。新增卫星时两处一起改。
- `operation-panel-service.ts` 按节点复用六个列表页的服务函数组装只读 JSON；不复制业务规则、不新增表或写接口。写操作仍回原交互控件与接口。
- `operation-satellite-panel.tsx` 与 `operation-panels/*.tsx` 负责抽屉渲染；控件支持可选 `onChanged`，写成功后重读当前节点，列表页行为不变。
- 不可操作的信息卫星已并入相邻面板：抓取「边界说明」→ 待处理素材；知识包「怎么用」→ 生成列表；交付「销售渠道 / 交付方式」→ 收支概览。媒体「运行状态 / 平台」仍是只读，但抽屉里提供重新读取按钮。
- 验收：`scripts/verify-operation-panels.mjs` 用主库 `VACUUM INTO` 副本 + mock 身份逐颗打开 38 颗卫星，并真实审核需求 / 增加关键词；截图 `docs/screenshots/operations-item62-*.png`，事实文件 `operations-item62-facts.json`。
