# core

平台壳，没有业务规则。

- `layout/nav.ts`：用四个模块清单拼出一级导航，过滤规则与原来一致。
- `routing/catalog.ts`：记录现有页面与 API 文件属于哪个模块，不替换 App Router。
- `events/bus.ts`：类型化事件总线。目前只发 `module.registered`。
- `modules/registry.ts`：登记模块清单。
- `skills/entry.ts`：哲学 Skill 与模块技能的入口。
- `tools/collector.ts`：收集清单里的只读工具名。HTTP 仍由 `src/server/agent-tools` 执行。
- `register.ts`：启动时登记四个模块。

根布局继续放在 `src/app/layout.tsx`。Next.js 要求 `<html>` 与 `<body>` 写在那里。
