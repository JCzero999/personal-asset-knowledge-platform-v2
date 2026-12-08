# admin

只读总览、服务探测、价值兜底计数。最近失败包含评分队列。登录、词表写入和密钥存储不在本模块。

## 后台目录

`AdminDirectory` 分组为「概览 / 分类与标签 / 账号 / 运营 / 运维」。运营组放需求主题、生成知识包、交付与经营、自媒体运营；运维组放系统状态、大模型、审计日志。

收入看板只从菜单移除：`/admin/revenue` 页面与接口保留，直接访问 URL 仍可用。首页（非后台）入口不动。

## 页内目录

`AdminPageShell` 支持可选的 `toc` 参数（`src/components/admin-toc.tsx`，ADR-088）。传了 `{ id, label }[]` 时，页面渲染「内容 + 页内目录」；不传保持原版式。桌面 ≥1400px 目录常驻右侧，窄屏收成顶部横向条；只做锚点、平滑滚动与当前区块高亮，不读业务数据、不改接口。

当前使用页：`/admin/delivery` 与 `/admin/media`。

边界与验收见 `src/modules/admin/policy.md`。页面仍在 `src/app/admin`，URL 未改。
