# 2026-12-07 桥接接管空闲空间 + 跳过不耗额度（ADR-085）

- 任务：桥接空间自动接管 + 跳过不耗额度（自闭环关键修复）
- 结论：succeeded
- 环境：Windows 11、本机 `data/app.db`、`master` 分支；未 push。
- 边界：未在真实 `media-publish` Space 上跑发布 / 抓取测试；只改 ownership 接管与记账规则。

## 成功标准与证据

### C1 ownership=user 时走 claimTaskSpace，六处分支一致

✅ EV-FILE：`src/modules/media/logic/space-ownership.ts` 32–34 行 `ownership: "user"` → `task = await claimTaskSpace(entry.id);`；39–47 行 `spaceOwnershipAction`；71 行起 `spaceOwnershipSource` 生成同一段分支。
✅ EV-FILE：`scripts/media-bridge.mts` 219、376、592、1234、1414、1645 行六处调用 `spaceOwnershipSource(...)`：小红书发布、抖音发布、公众号填写、评论读取、作品数据、选题雷达。`agent` → `taskSpace(entry.id)`，`agentDelegatedToUser` → `takeOverTaskSpace(entry.id)`，未知值才 `process.exit(0)` 并带上实际 ownership；公众号 / 小红书原有编辑区忙保护保留（226、601 行）。
✅ EV-CMD：生成片段语法自检（6 个变体）→ 退出码 0：

```bash
node node_modules/tsx/dist/cli.mjs -e "import { spaceOwnershipSource } from './src/modules/media/logic/space-ownership.ts'; ... new Function(...);"
# variant 0 ok true
# variant 1 ok true
# variant 2 ok true
# variant 3 ok true
# variant 4 ok true
# variant 5 ok true
```

### C2 skipped 不算今天已尝试，30 分钟后可重试，每天每作品最多 3 次

✅ EV-FILE：`src/modules/media/logic/metrics-auto.ts`
- 41 行 `METRICS_SKIP_RETRY_MS = 30 * 60 * 1000`；43 行 `METRICS_AUTO_MAX_ATTEMPTS_PER_DAY = 3`。
- 303 行 `if (row.status !== "skipped") attemptedToday.add(row.copyId);`（skipped 行保留，不参与「今天已尝试」）。
- 312 行按当天尝试次数（含 skipped）过滤；317–320 行只对「最近一次 skipped」应用 30 分钟冷却。
- 752–760 行 `runAutoMetricCollectTick` 在整轮 `skipped` 时 `releaseMetricsRun`，不占 `metrics:last_run`。

✅ EV-FILE：`src/modules/radar/logic/collect.ts`
- 135–156 行 `roundsToday` 只统计 `ok` / `failed`，skipped 不消耗每天 ≤3 轮。
- 158–190 行 `lastAttemptAt` 从最近一次真正尝试算 30 秒，`not like '距上次抓取不到 30 秒%'` 排除限速跳过本身。
✅ EV-FILE：`src/modules/radar/logic/schedule.ts` 127–151 行 `reportWorthRetry`；181–183 行整轮没有真正尝试时 `releaseRadarRun`（已达 3 轮 / 只有无公开入口来源时不释放）。
✅ EV-FILE：`src/modules/media/logic/comment-service.ts` 227–245 行 `ranToday` 只认 `ok`；247–262 行 failed / skipped 统一 30 分钟退避；328 行提示改为「上一轮失败或跳过」。

### C3 测试补齐，真实抓取不在测试里跑

✅ EV-CMD：`node node_modules/vitest/vitest.mjs run tests/modules/media-space-ownership.test.ts tests/modules/media-metrics-auto.test.ts tests/modules/radar.test.ts tests/modules/media-comments.test.ts` → 退出码 0；`Test Files 4 passed (4)`、`Tests 44 passed (44)`。
- 新增 `tests/modules/media-space-ownership.test.ts` 6 条：null→create、agent→task、delegated→takeover、user→claim、未知→skip、生成片段含 claim / 顺序 / declareTask 行为。
- `tests/modules/media-metrics-auto.test.ts` 新增 3 条：skipped 不算当天已尝试且 30 分钟后可重试、每天最多 3 次、整轮 skipped 释放 `metrics:last_run` 后当天可再跑。
- `tests/modules/radar.test.ts` 新增 2 条：4 轮 skipped 不触发「每天 3 轮」上限且 30 秒间隔仍在、整轮 skipped 释放 `radar:last_run`。
- `tests/modules/media-comments.test.ts` 新增 1 条：skipped 只退避 30 分钟，之后可自动重试，成功后当天不再重读。

### C4 四个质量闸门

✅ EV-CMD：

```text
npm run typecheck  → 退出码 0，无输出
npm run lint       → 退出码 0，0 errors / 20 warnings（均为既有 warning）
npm run build      → 退出码 0
npm test           → 退出码 0；Test Files 115 passed | 3 skipped (118)；Tests 1348 passed | 5 skipped (1353)
```

### C5 文档同步

✅ EV-FILE：
- `docs/modules/media.md`「发布空间接管与跳过重试（ADR-085）」；作品数据 / 评论 / 边界 / 相关 ADR 列表同步。
- `docs/modules/radar.md` 限速条目补 skipped 不耗额度与调度标记释放。
- `docs/03_DECISIONS.md` 新增 ADR-085。
- `docs/05_CHANGELOG.md` 顶部新增本次条目。
- `HANDOFF_PROMPT.md`「当前状态」新增 ADR-085 条目；「已知坑」新增 ownership=user 是空闲、skipped 不算额度两条。
- `plan.md`「后续工作 → 已完成」追加一条。

### C6 重启桥接与运营循环

✅ EV-CMD：先确认 pid / 端口，再停旧进程并用 `scripts/autostart.ps1` 拉起。

```text
旧 bridge pid 48912（9400 listener）、旧 loop pid 51716；watchdog 40632 保留。
Stop-Process 48912,51716 → 两者 dead，9400 down。
powershell -ExecutionPolicy Bypass -File scripts/autostart.ps1
新 bridge pid 21392，9400 owner 21392；新 loop pid 44716。
data/ops/bridge.out.log：自媒体桥接已启动：http://127.0.0.1:9400（2026-12-07T15:36:39Z）
data/ops/loop.out.log：运营循环启动，主人：gdv8t04dw4ca，每 10 分钟一轮（2026-12-07 15:36:44）
data/ops/status.json：bridge.up=true，lastTickAt=2026-12-07 15:36:44，metricsCollect=null，radar=null
```

未触发任何发布 / 抓取：重启后首轮 tick 时 `metrics:last_run` 与 `radar:last_run` 仍是 `2026-12-07`，按每日窗口返回 null；库内无到期的 `ready/scheduled` 期或待发布文案。

## 不可接受结果

- 未删除数据 / 文件；未删除已有 2 条 skipped 采集记录（仅不再参与判定）。
- 未执行 `docker compose down -v`；未删除 `node_modules`。
- 未写入密钥 / token / Cookie / `.env.local`；未打印 Cookie。
- 未绕过验证码 / 风控；未做多账号；公众号仍停在发表前，未自动点「发表」。
- 未改首页入口、上传 / 解析 / 检索 / 图谱 / 打分 / 归档 / 导出、六维 / 五维评分、收入口径。
- 未 push；未提交临时文件与数据库文件。

## 残留风险 / 下一步

1. 真实 Space 接管未在本轮验证：桥接只在只读路径上运行；下一次真实发布 / 采集时若 ego lite 的 `claimTaskSpace` 在业务上拒绝接管，会返回 `skipped` 并写原因，不会卡死。需要在真实自动轮次观察一次。
2. 今天（本地 2026-12-07）的 `metrics:last_run` 仍是 `2026-12-07`，当天不再自动跑；明天 05:20 的轮次会重试那条小红书作品。由于库内有一条本地 2026-12-08 05:21 的 skipped 行，30 分钟冷却会把实际重试推到约 05:51 之后；整轮 skipped 不再占用当天额度，后续循环会接上。
3. 跳过重试会让运营循环在环境持续不可用时按冷却周期尝试（作品数据 30 分钟 / 每天 3 次；雷达每轮 1 次且 30 秒间隔；评论 30 分钟），不会每 10 分钟开浏览器。
