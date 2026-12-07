# 2026-12-07 · 内容自动排期（ready 期自动排到每天 20:00）

- 契约：本任务派单（内容自动排期，ADR-081）。
- 结论：succeeded；未 push。代码、迁移、页面设置、测试与文档已交付。
- 未做：未启动浏览器逐项点选页面；未在真实运营循环里等一个 20:00 观察发布；公众号仍停在发表前，由主人点。

## 一、做了什么

1. **迁移 `0030_auto_schedule.sql`**
   - `media_settings` 新增 `auto_schedule_enabled INTEGER NOT NULL DEFAULT 1`，约束 `0/1`。
   - 新增 `auto_schedule_time TEXT NOT NULL DEFAULT '20:00'`，CHECK 限制 `HH:mm`、00:00–23:59。
   - `drizzle/meta/_journal.json` 增加 idx 30。
2. **设置项**
   - `MediaSettingsView` 增加 `autoScheduleEnabled`（默认 `true`）与 `autoScheduleTime`（默认 `20:00`）。
   - `saveMediaSettings` 支持两个字段；非法时间抛 `ValidationError`，审计详情包含新字段。
   - `/admin/media` 的「运营规则」新增开关与时间输入；`status.json` 写 `autoScheduleEnabled` / `autoScheduleTime`。
3. **纯函数与服务 `src/modules/media/logic/auto-schedule.ts`**
   - `nextScheduleSlot(now, HH:mm, occupiedLocalDates)`：本机本地日历；当天未到取今天、已到/正好到取次日；已占用本地日期顺延；跨零点 / 月末由 `Date` 进位。
   - `autoScheduleEpisodes`：只取本人 `publishAt IS NULL` 且状态 `draft` / `ready` 的期；按创建时间升序；每天最多 1 期；已有 `publishAt` 不覆盖。
   - 写入：期 `publishAt` + `scheduled`，该期 `draft` 文案转 `queued`，审计 `media.episode.auto_schedule`；更新语句再带 `publishAt IS NULL`，避免覆盖并发写入。
4. **接入**
   - `runMediaTick` 先自动排期、再 `dispatchDueEpisodes`，避免 ready 且无 `publishAt` 的期被 auto 立即发走。
   - `runDailyDemandAssembly` 在 `prepareCopies` 后只给新生一期补排期；排期异常不否定装配结果，下一轮 tick 兜底。
   - 发布仍走既有 `dispatchDueEpisodes` / `publishEpisode`；没有新增桥接调用，没有点公众号「发表」。
5. **文档**
   - `docs/03_DECISIONS.md` ADR-081（显式取代 ADR-079 第 6 条「不设 `publishAt`」在自动排期开启时的表述）。
   - `docs/modules/media.md`、`src/modules/media/policy.md`、`src/modules/media/README.md`、`docs/05_CHANGELOG.md`、`docs/06_API.md`、`HANDOFF_PROMPT.md`、`plan.md`。
   - 本文件。

## 二、证据

### EV-CMD

```text
$ npm run typecheck
> node node_modules/typescript/bin/tsc --noEmit
EXIT:0
```

```text
$ npm run lint
✖ 19 problems (0 errors, 19 warnings)
```

```text
$ npm run build
...
○  (Static)   prerendered as static content
ƒ  (Dynamic)  server-rendered on demand
EXIT:0
```

```text
$ npm test
Test Files  109 passed | 3 skipped (112)
     Tests  1304 passed | 5 skipped (1309)
```

```text
$ node node_modules/vitest/vitest.mjs run tests/modules/media-auto-schedule.test.ts
Test Files  1 passed (1)
     Tests  9 passed (9)
```

迁移只读校验（用 better-sqlite3 backup 把 `data/app.db` 复制到临时目录后执行迁移，源库未写）：

```text
BEFORE [{"owner_sub":"gdv8t04dw4ca","publish_mode":"auto","daily_limit":3,"comments_enabled":1}]
AFTER [{"owner_sub":"gdv8t04dw4ca","publish_mode":"auto","daily_limit":3,"comments_enabled":1,"auto_schedule_enabled":1,"auto_schedule_time":"20:00"}]
MIGRATIONS {"n":31}
FK_CHECK []
HAS_COLUMNS true true
EXIT:0
```

说明：真实库设置行原样保留，新列默认开启 / 20:00，`foreign_key_check` 为空。

### EV-FILE

| 路径 | 看什么 |
|------|--------|
| `docs/03_DECISIONS.md`（ADR-081） | 默认开启、可关可改、每天 1 期、已有排期不覆盖、与 ADR-079 / 发布链路的关系 |
| `drizzle/0030_auto_schedule.sql:9` | `auto_schedule_enabled` 默认 1 |
| `drizzle/0030_auto_schedule.sql:12` | `auto_schedule_time` 默认 `20:00` 与 `HH:mm` CHECK |
| `drizzle/meta/_journal.json` | idx 30 已登记 |
| `src/modules/media/logic/settings-service.ts:33` | 设置视图新增两个字段 |
| `src/modules/media/logic/settings-service.ts:70` | 无记录时默认开启 / 20:00 |
| `src/modules/media/logic/auto-schedule.ts:54` | `nextScheduleSlot` 本地日历与占用日期顺延 |
| `src/modules/media/logic/auto-schedule.ts:87` | `autoScheduleEpisodes` 开关门禁、候选筛选、每天 1 期 |
| `src/modules/media/logic/auto-schedule.ts:159` | 期写入 `publishAt` + `scheduled` |
| `src/modules/media/logic/auto-schedule.ts:178` | 文案 `draft → queued` |
| `src/modules/media/logic/loop.ts:112` | tick 先排期、后调度 |
| `src/modules/media/logic/assembly-service.ts:313` | 装配后给新生一期补排期 |
| `src/components/media-controls.tsx:211` | 页面开关与时间输入 |
| `scripts/ops-loop.mts:216` | 每轮记录排期结果 |
| `scripts/ops-loop.mts:368` | `status.json` 写自动排期开关与时间 |
| `tests/modules/media-auto-schedule.test.ts` | 9 条：默认值 / 非法时间 / 当天 / 次日 / 跨零点 / 占用顺延 / 关闭零写入 / 每天 1 期 / 已有排期不覆盖 / tick 联动 |
| `tests/modules/media-demand-assembly.test.ts:127` | 装配出的期断言改为 `scheduled` 且文案 `queued` |
| `tests/server/import-migration.test.ts:266` | 迁移条数断言 30 → 31 |

## 三、没做 / 风险

- **未做真实 20:00 等待**：单测用假时钟覆盖「先排期、到点才发」；没有让真实循环在 20:00 等一轮。真实库 `publish_mode` 已是 `auto`，下一次循环会按新规则排期。
- **未逐项点页面**：页面只沿用现有「运营规则」表单加一个下拉与时间输入，未启动浏览器点击验证；类型检查与构建通过。
- **每天 1 期的口径**：按「本地日期」占用，不按 tick。多期积压会按天铺开（第一期今天、第二期明天），当天不会连发；如果主人更希望「一次只排一期、后续 tick 慢慢补」，需要再改一版。
- **默认开启的历史影响**：升级后已有的 `draft` / `ready` 且无 `publishAt` 的期会被排到未来日期；只改 `publishAt` 与状态，不删数据、不改正文。若主人想先从关闭状态开始，在 `/admin/media` 关掉即可。
- **未 push**：只提交本任务相关文件；未提交 `.env.local`、数据库、临时脚本与下载包。
