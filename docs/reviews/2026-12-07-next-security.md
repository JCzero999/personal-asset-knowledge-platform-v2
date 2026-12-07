# Next.js 安全公告升级（2026-12-07）

> 范围：只把 `next` 与必须同步的 `eslint-config-next` 从 16.4.3 升到同一 minor 的最新补丁 16.4.6。不跳大版本、不动其它依赖、不改业务代码、不改 `.env.local`。
> 结论：succeeded。四个质量闸门一次全绿，`next build` 首次运行即 exit 0，三条冒烟路由均为 200；已合回 `master`，临时分支已删除。

## 任务契约

- 目标：`npm run build` 不再因 Next.js 安全公告以 exit 1 退出；版本升级后 typecheck / lint / build / test 全绿，首页与两个后台页可用。
- 允许改：`package.json`、`package-lock.json`、`docs/05_CHANGELOG.md`、`HANDOFF_PROMPT.md`、`docs/22_TODO.md`、本文件。
- 禁止改：业务代码、六维 / 五维评分、发布规则、收入口径、首页入口、`.env.local`、数据库文件；不删 `node_modules`；不 push。
- 不做：大版本升级、无关依赖升级、ego lite 操作、真实发布。

### 成功标准

- C1 版本升到公告修复线且不跳大版本 → EV-CMD
- C2 `npm run typecheck` / `npm run lint` 通过 → EV-CMD
- C3 `npm run build` 一次通过，无 SecurityFatalError → EV-CMD
- C4 `npm test` 全绿 → EV-CMD
- C5 `/`、`/admin/media`、`/admin/delivery` 返回 200 且服务端无报错 → EV-CMD
- C6 合回 `master` 并复跑 typecheck + test → EV-CMD
- C7 文档记录版本、公告与验证结果 → EV-FILE

### 不可接受结果

- N1 删除或重装整个 `node_modules`。
- N2 改动业务代码、评分、发布规则、收入口径或 `.env.local`。
- N3 提交临时文件、密钥、数据库或运行产物。
- N4 闸门未全绿仍合回 `master`。

## 公告原文与修复线

`npm run build` 在 16.4.3 上的原文（`Error [SecurityFatalError]`）：

```text
Error [SecurityFatalError]: Your version of Next.js is affected by a known security vulnerability.
**We strongly recommend you upgrade Next.js.**
This command stopped to show the upgrade recommendation. Retry the same command to continue the original task.
...
next upgrade --agent=security --internal-nudge-id=...
Reference: https://registry.npmjs.org/-/npm/v1/security/advisories/bulk
```

npm 安全库对 `next@16.4.3` 返回 7 条 moderate，漏洞区间全部止于 `<=16.4.4`：

| GHSA | 标题 | 区间 |
|------|------|------|
| GHSA-mfr8-8qww-v76h | root params 在 `use cache` 经 `unstable_cache()` 调用时信息泄漏 | `>=16.3.0 <=16.4.4` |
| GHSA-vc7v-qv4w-wrv8 | 嵌套 `use cache` 延迟流元数据导致 root param 缓存泄漏 | `>=16.2.0 <=16.4.4` |
| GHSA-7qx7-33qx-rqx2 | 图片优化 SVG 拒绝绕过 | `>=16.0.0 <=16.4.4` |
| GHSA-f3mh-rxg3-f5g2 | Edge runtime 路由经内部响应头暴露 HttpOnly Cookie | `>=16.0.0 <=16.4.4` |
| GHSA-pc58-hwjq-p385 | 自托管应用转发响应时的跨客户端响应注入与泄漏 | `>=16.0.0 <=16.4.4` |
| GHSA-rhh4-g77r-r9qj | `use cache` 二进制参数导致跨用户缓存泄漏与投毒 | `>=16.0.0 <=16.4.4` |
| GHSA-vvgp-ww4w-46vf | Cache Components 共享回退壳被请求参数投毒 | `>=16.4.0 <=16.4.4` |

公告本身不点名版本，只要求升级。修复线为 **16.4.5+**；对 `16.4.5` 与 `16.4.6` 再查同一接口均返回 `{}`。选择 **16.4.6**（当前 16.4 minor 最新补丁），不采用旧 worktree 的 16.5.0，避免无必要地跨 minor。

## 升级方式

```bash
npm install next@16.4.6 eslint-config-next@16.4.6 --save-exact --ignore-scripts
```

- `--ignore-scripts`：只更新 JS 包，避免 better-sqlite3 在本机无 Visual Studio 时触发原生重编；原有 win32-x64 预编译不受影响。
- 没有删除或重装整个 `node_modules`。
- 锁文件变动只有 12 处 `@next/*` 版本行（16.4.3 → 16.4.6）与 npm 自动补的根 `license` 字段；`better-sqlite3`、React、drizzle 等未变。
- 原 `D:/projects/pakp-security-upgrade` worktree（`security-upgrade`，`b62e48c`，16.5.0）未合并、未删除，被本次升级取代。

## 证据

### C1 ✅ EV-CMD：版本与修复线

```text
$ node -p "require('./node_modules/next/package.json').version + ' ' + require('./node_modules/eslint-config-next/package.json').version"
16.4.6 16.4.6

$ npm install next@16.4.6 eslint-config-next@16.4.6 --save-exact --ignore-scripts
changed 5 packages, and audited 442 packages in 6m
EXIT:0
```

### C2 ✅ EV-CMD：typecheck 与 lint

```text
$ npm run typecheck
TYPECHECK_EXIT:0

$ npm run lint
✖ 19 problems (0 errors, 19 warnings)
LINT_EXIT:0
```

19 条均为既有未使用变量 warning，数量与升级前一致。

### C3 ✅ EV-CMD：build 一次通过

```text
$ npm run build
BUILD_EXIT:0
$ grep -n "SecurityFatalError\|security vulnerability" /tmp/build-1646.log
NO_SECURITY_ADVISORY
```

升级前同一命令在 16.4.3 上完整编译后 exit 1；升级后首次运行 exit 0，无需重试。

### C4 ✅ EV-CMD：全量测试

```text
$ npm test
TEST_EXIT:0
 Test Files  104 passed | 3 skipped (107)
      Tests  1269 passed | 5 skipped (1274)
```

计数与升级前记录（101 文件 / 1242 通过）的差异来自本分支之前已合入的测试增长，不是本次升级新增；5 条跳过为既有条目。

### C5 ✅ EV-CMD：冒烟

```text
$ AUTH_MODE=mock NEXT_DIST_DIR=.next-smoke npm run dev -- -p 3100
✓ Ready in 349ms
GET / 200
GET /admin/media 200
GET /admin/delivery 200
```

- 冒烟用临时端口 3100 与独立构建目录 `.next-smoke`，`AUTH_MODE=mock` 仅用于本地只读打开后台页；未操作 ego lite、未做真实发布。
- 服务端日志无 `Error` / `⨯` / `500`；三个页面内容分别命中「自媒体 / 发布 / 运营」「交付 / 收入 / 订单归因」。
- 冒烟产生的 `tsconfig.json` / `next-env.d.ts` 自动改写与 `.next-smoke/` 已还原 / 清理，未进提交。

### C6 ✅ EV-CMD：合回 master 后复跑

```text
$ git checkout master && git merge next-security
$ npm run typecheck   → exit 0
$ npm test            → 104 passed | 3 skipped; 1269 passed | 5 skipped
```

### C7 ✅ EV-FILE：文档

- `docs/05_CHANGELOG.md` 顶部「Next.js 16.4.3 → 16.4.6（安全公告修复）」。
- `HANDOFF_PROMPT.md` 第 2 节技术栈、当前状态与已知坑：版本号与「build 需重试」的旧说明同步更正。
- `docs/22_TODO.md` 第五节：安全升级条目改为已完成。

## 未做 / 风险

- `npm audit` 仍报 12 条（11 moderate / 1 critical），均不在 `next` 依赖链上：`cross-spawn@7.0.6` 来自 `eslint@9.39.5`，其余为 `drizzle-kit` / `esbuild` / `minimatch` / `@typescript-eslint` 传递依赖。这些是既有 dev 依赖，升级它们超出本任务范围，未处理。
- 只验证本地 dev server 冒烟，未做生产 `next start` 长跑；业务行为由全量测试与构建覆盖。
- 旧 worktree `D:/projects/pakp-security-upgrade` 未动，是否删除由主人决定。
