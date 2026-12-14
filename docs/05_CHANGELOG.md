## 2026-12-14（bootstrap 默认生产模式：`next build` + `next start` / ADR-138）

- 事故驱动：Next dev 长跑 1~2 小时后渲染子进程反复崩溃，`/workspace` 500，日志出现 `Jest worker encountered 2 child process exceptions` 与 EPIPE；临时切到 `next build` + `next start` 后页面从 700~1800ms 降到 5~80ms 并保持稳定。
- `scripts/bootstrap.ps1` 应用步骤改为生产模式：先 `next build`，成功后再 `next start -p <端口>`；`.next/BUILD_ID` 存在且 `src/`、`public/`、`drizzle/`、根配置与 `.env.local` 未更新时跳过构建。新增 `-Dev`（不构建、直接 `next dev`，仅改代码用）、`-SkipBuild`（复用现有产物，没有 `.next` 会直接失败）、`-AppPort`（换端口验证，不写 `.env.local`）。构建失败只记录 FAIL、不启动新进程、不停已在运行的服务。
- 幂等：应用端口已在监听且 `/api/health` 正常时，不构建、不重复启动；重复执行只做检查与汇总。构建日志写 `data/ops/next-build.log`，生产服务日志写 `data/ops/prod.*.log`。
- `package.json` 新增 `npm run bootstrap:dev`；README 与 `docs/ONBOARDING_AGENT.md` 同步“生产模式是默认，dev 只用于改代码”，§4.1 补记本次事故，新增 §4.13 生产构建失败排障。
- 真机验收：`-AppPort 3005` 跑通一次完整 `next build` + `next start`，`/api/health` 200、`GET /` 200；第二次执行显示「源码未变，复用现有构建」并复用同一 pid；注入临时 TypeScript 语法错误后构建失败、无新进程，:3000 生产服务保持 200；删除探针后重新构建并启动成功。验证结束已停掉 3005 测试进程，:3000 未动。
- 验证：`npm run typecheck` 通过；`npm run lint` 0 error / 21 条既有 warning；全量 Vitest 167 文件通过 / 3 跳过（1828 条通过 / 5 跳过）。不改产品功能、不碰媒体发布、不启动闲鱼、不删数据。

## 2026-12-14（新电脑一键自举：`npm run bootstrap` / ADR-137）

- 新增 `scripts/bootstrap.ps1`：在全新 Windows 机器上按「前置检查 → npm 依赖 → `.env.local` → `infra/*/.env` → Docker(Logto/RAGFlow) → LightRAG venv/模型 → 数据库 → dev server / 媒体桥 / 运营循环 / 看门狗 → 自检」一条命令完成。支持 `-Check` / `-DryRun` / 各 `-Skip*`；端口已在监听时跳过，不重复起进程。
- 新增 `scripts/bootstrap-db-check.mjs` 与 `npm run bootstrap:db-check`：只读检查迁移条数、drizzle journal、关键表与 `quick_check`；不迁移、不写库。`package.json` 补 `engines`（Node >=20.9、npm >=10）和 bootstrap 三个 npm 脚本。
- 重写 `infra/lightrag/start.ps1`：端口已监听时跳过；设置 `PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8`；日志统一写 `data/ops/`；缺 venv / 模型时给出明确提示而不是整段中止。新增 `infra/lightrag/requirements.txt`（`lightrag-hku[api]==1.5.7`、fastapi、uvicorn、sentence-transformers、numpy）。
- 重写 / 补全 `docs/ONBOARDING_AGENT.md`：新增 §0 新电脑一键初始化（系统软件下载入口、bootstrap 行为、三种模式、安全边界）、§8 换电脑时不在仓库里的东西、§9 本机绝对路径与历史文档；§2 保留手动路径并补 bootstrap 对照，§4 新增 §4.10–4.12（bootstrap 失败、GBK 编码、Docker 引擎）。README 的本地运行段同步更新。
- 清理可执行脚本里的本机绝对路径：`scripts/verify-operation-panels.mjs` 的 `SOURCE_DB` 默认改为仓库内 `data/app.db`；`HANDOFF_PROMPT.md` 与 `agents/README.md` 不再写死 `D:\projects\...`；测试夹具里的旧路径改为占位符。历史实录文档中的旧路径不改写，已在 §9 注明。
- 验证：见本条目对应的 PR / 交接说明（PowerShell 语法检查、全量 typecheck / lint / Vitest、临时目录模拟新机的 check / dry-run / 幂等复跑）。不改产品功能、不改媒体发布逻辑、不启动闲鱼、不执行 `docker compose down -v`、不提交任何密钥或数据库文件。

## 2026-12-13（内容入库：历史草稿受审计修复 `--repair-drafts`）

- 问题：新分类 / 标签规则上线前已落库的草稿留有旧值——GitHub 赞助位标题仍是 `Sponsor`、HF 论文分类仍是 `article`、部分标签为空。直接改库不可回溯，也不符合「只动入库草稿」的边界。
- 新增 `npm run ingest:run -- --repair-drafts --owner SUB [--repo owner/repo]`：只扫描该 owner 下 `status=draft / destination=asset / draft_object_id` 非空的入库记录；只修标题是 `Sponsor` 或不是 `owner/repo` 的赞助位、分类命中旧形态、对象或条目标签为空这三类；其余只计未变。分类与标签复用与新建草稿完全相同的 `classifyIngestItemForDraft`（真实大类、复用优先、每篇最多 3 个新标签）。
- 赞助位通过 GitHub Trending 公开源按摘要解析真实仓库；解析不唯一时失败并保留原值，`--repo` 可显式兜底。目标仓库 URL 已被另一条独立入库记录占用时，不抢占唯一键、不改那条记录：旧草稿保留原赞助 URL，只改标题 / 分类 / 标签，审计记 `duplicateOf`；标题已是 `owner/repo` 后不再重复解析。
- 每条修复写 `ingest.repair` 审计（before / after、变更字段、`undo` 撤销值），整轮写 `trigger=manual` 的 `ingest_runs` 与 `ingest.run` 审计，状态与检查 / 修复 / 未变 / 失败计数可见；不删行、不碰非草稿资产、词表或生命周期任务。
- 真实库验证：备份 `data/app.db.bak-2026-12-12T17-49-05-201Z-repair`。第一轮 `partial`，修复 HF「Preserving Task Principles in Recursive Self-Play」：分类 `article` → `c-pjnm64qj`（知识库），标签 `[]` → 强化学习 / 模型训练 / 多智能体协作；Sponsor 因目标仓库已有独立条目失败。第二轮 `ok`：检查 7、修复 1、未变 6、失败 0，Sponsor 对象与入库条目标题 `Sponsor` → `mksglu/context-mode`、分类 `github` → `c-qz1mn23n`（工具）、标签重判后仍为编码代理 / 上下文优化 / 本地插件（顺序归一），URL 保留 `https://github.com/sponsors/mksglu`，审计 `duplicateOf=01M9NNPA8N7WMX7PJX7KS6NHJ1`。前后快照对比：objects / ingest_items 各只变这两条对应行，object_tags、tags、categories、sync_jobs、lifecycle_jobs 无变化，新增 1 条 ingest_runs 与 2 条审计。
- 验证：`tsc --noEmit` 通过；`tests/modules/ingest-repair.test.ts` 3 条通过（含 URL 冲突与二次幂等）；全量 Vitest 167 文件 / 1827 条通过（3 文件 / 6 条 skipped），lint 0 error（21 条既有 warning）。不发布、不碰闲鱼、不删数据、不新增常驻进程、不开始阶段 6。

## 2026-12-13（内容入库 P1：三源只读采集 → 新闻 / 常青分流 → 资产草稿 / ADR-136）

- 新增独立模块 `src/modules/ingest/` 与迁移 `0054_ingest_pipeline.sql`：`ingest_items` 存三个固定源的公开条目、初判结果与去向（`asset / news / archive`），`ingest_runs` 存每源抓取 / 去重 / 通过 / 新闻池 / 转草稿计数；只增不删，不存 HTML、Cookie、登录态或账号编号。
- AI Hot 复用现有公开 JSON 接口；GitHub Trending 与 HF Papers 走本机桥接新增的 `POST /ingest/collect`，在独立只读 Space `read-ingest` 用 ego 浏览器打开公开页，不登录、不互动、不发布。桥接不可用时如实跳过并写原因。
- AI 初判增加 `contentKind`（`news / evergreen`）与判断依据：新闻只进新闻池，分数再高也不转资产；只有 evergreen 且达到阈值才转外库资产草稿，再进入既有生命周期评分队列。
- 大类与标签可新增：分类只从工作台真实大类里选，排除 `article` / `github` 等旧内容形态；标签先按 normalized / 相似度复用现有词条，模型没给标签时从正文命中的现有标签兜底回写。新建上限为一次运行最多 1 个分类、每个草稿最多 3 个新标签（整轮安全上限 12 个）；新建分类后按共同标签回溯仍为未分类的入库草稿；`ingest.vocabulary` / `ingest.category.sync` 审计保留旧值，`/admin/ingest` 可查词表变更。GitHub Trending 解析跳过 `/sponsors/...` 赞助位，标题统一用 `owner/repo`。
- `ops-loop` 每天默认 07:00 后跑一次，开关在 `settings.ingest:daily_enabled`；手工 `npm run ingest:run -- --dry-run` 只抓取与统计。新增 `/admin/ingest` 页与 `GET/POST /api/admin/ingest`，不改首页入口。
- 真实验证：用临时桥接 9401（不复用主桥接进程）跑一次只读 dry-run，AI Hot / GitHub Trending / HF Papers 各取到 3 条；主人用主桥接 9400 跑 `--limit 3 --owner gdv8t04dw4ca`，抓取 9、新增 7、去重 2、新闻池 5、草稿 2。复核修复后 `tests/modules/ingest.test.ts` 17 条通过（新增旧分类排除、两篇标签预算、normalized 复用、正文标签兜底）；全量 166 文件 / 1824 条通过（6 skipped），lint 0 error，typecheck 通过。
- 不发布、不操作发布页、不碰闲鱼、不改 media 发布逻辑、不新增常驻进程。

## 2026-12-11（发布前统一内容管理：选对合集、补齐字段、小红书真选话题）

- 问题：主人要求所有内容发布（含草稿模式）都先做内容管理——按主题选对账号里的合集、主动补齐必填 / 推荐项，素材没有的信息不编造；并点名小红书草稿必须真的选上合集与话题，结果里要能读回。见 ADR-135。
- 服务端：新增 `content-management.ts` 纯逻辑，按标题 / 一期主题 / 话题与已登记合集名称 / 简介做词面匹配（阈值 0.32），同分或缺失不猜；合集缺失时 auto 也降级为草稿、停在发布按钮前，文案记 `manual` 并写清 `POST /api/admin/media/collections` 登记入口。
- 桥接：小红书 / 抖音在正文填完后逐条选真实话题、按「合集」入口选同名合集，并从页面读回合集名与话题数；选不上就停手并在提示里写明缺项。公众号补作者（`WECHAT_MP_AUTHOR` 且页面为空时），原创声明不自动勾选，仍停在「发表」前。草稿提示统一带「合集已选：X；已补：Y；留空：Z」。
- 记录与 UI：`media_copies` 新增 `content_management`（迁移 `0053`，只增不删），`PublishResult` / `CopyView` / 最近发布记录接口带 `contentManagement`；「最近发布记录」新增「内容管理」列，显示合集、已补字段、话题数与留空项。
- 验证：`tsc --noEmit` 通过；`tests/modules/media-publish.test.ts` 20 条通过（含合集匹配、缺失不编造、无关合集不硬选、字段映射、页面未选中不冒充）；连同 `ego-pages`、`media-bridge-scripts` 共 3 个文件 26 条通过，其中桥接测试对全部生成脚本跑 `node --check`。全量 Vitest 165 文件通过 / 3 跳过（1799 条通过 / 6 跳过）。主人 2026-12-11 明确暂停浏览器自动化，本 worktree 也无 `.env.local` / `data/app.db`，未做真机 dry-run；恢复后的验证步骤见 PR / 交接说明。
- 未做：不自动创建平台合集（公众号沿用原同名创建）；不编造地点 / 作者 / 原创声明；不新增站外引流词；不发布任何内容；不碰闲鱼；不启动 bridge。

## 2026-12-11（重启后 ops 自恢复：任务计划 + 幂等健康检查 / ADR-132）

- 问题：2026-12-11 14:04:38 重启后，Startup 里的 `pakp-autostart.cmd` 没把媒体桥 / 运营循环 / 看门狗拉起来；`status.json` 停在 14:00:58，20:00 自动发布未执行，20:23 手工启动才恢复。
- 取证：14:04:50 交互登录、14:04:54 Explorer 启动、14:04:58 进入 DesktopStartupApps；同目录的 `ExtraBrainCompanionBot.vbs` 在 14:06:25 正常拉起 PowerShell，说明 Startup 文件夹本身可用。本项目的 `.cmd` 没有留下任何 cmd / powershell 进程或日志；旧脚本没有日志，且 `infra/lightrag/start.ps1` 的 `$ErrorActionPreference = "Stop"` 会在可选依赖失败时终止整个 `autostart.ps1`（已用最小脚本复现），三条 ops 服务会被一起带走。旧机制也没有健康检查、重试、幂等兜底。
- 新增 `scripts/ops-autostart.ps1`：只负责三条 ops 服务；等 node / 仓库就绪；按端口与 pid 文件幂等启动；启动后自检桥接 `/health`（带 token，不打印）、两个进程、`status.json` 心跳（启动本轮 5 分钟内）；3 轮 × 15 秒重试；单实例互斥；日志 `data/ops/autostart.log`；支持 `-CheckOnly` / `-Stop`。
- 重写 `scripts/install-autostart.ps1`：优先注册登录触发的任务计划 `PAKP Ops Autostart`（延迟 30 秒、隐藏、失败重试 3 次 / 间隔 1 分钟、15 分钟上限、单实例）；非管理员时安装 Startup 隐藏 `.vbs` 兜底，`-UseScheduledTask` 可触发 UAC；`-Remove` 清理。旧 `.cmd` 保留给 Docker / LightRAG / 应用。
- `scripts/autostart.ps1`：Docker / LightRAG 改为 try/catch + 日志，失败不再中止；ops 段统一委托 `ops-autostart.ps1`。
- `scripts/doctor.mts` 新增「服务 → 自启动机制」：检查任务状态 / 动作 / 上次结果 / 本次开机后是否有 `autostart.log`；无任务但有 Startup 兜底为警告，两者都没有为失败。
- 实测（2026-12-11 20:40，主人暂停要求之前）：杀掉三条服务（bridge 17644 / loop 36120 / watchdog 15280）并立即用安装好的 Startup `.vbs`（模拟登录触发）拉起，24.8 秒后 bridge `/health`、loop、watchdog、`status.json` 全部恢复；`-Stop` 后 `ops-autostart.ps1` 重启 23 秒恢复。本机非提权 shell 无法注册任务计划（拒绝访问），实测时用 Startup 兜底完成。
- 暂停与当前状态：主人 2026-12-11 20:47 要求停止全部浏览器自动化、明天再推；本机已停止 bridge / ops-loop / watchdog，并开启 `ops:platform-pause` 全局暂停。按该要求，本机安装的 Startup 兜底 `.vbs` 已撤下，也没有注册任务计划；代码与安装器保留在本次 PR，等主人同意恢复后按 `docs/ONBOARDING_AGENT.md` §2.4 / §4.9 安装并复测。
- 验证：`typecheck`、`eslint`（0 error）通过；rebase 到最新 master 后全量 Vitest 164 文件 / 1782 条通过（6 跳过）；doctor 实跑显示「任务计划未注册；Startup 兜底已安装 · 日志 2 分钟前」（暂停前的现场）。不改发布 / 抓取业务逻辑，不动闲鱼路径，不重启本机。

## 2026-12-11（修复：ego 页面登记漏掉 stderr，发布记录没有 copyId / mode）

- 问题：ADR-131 真机验证发现 `data/ops/media-pages.json` 只有 `login-status` 记录，没有 `publish:xiaohongshu` / `publish:douyin` 记录。用不碰浏览器的 ego 探针确认 ego lite 把脚本 `console.log`（含 `MEDIA_PAGES:`）全部写到 stderr，stdout 为空；桥接只解析 stdout，所以发布页登记一直为空，草稿新增的 `copyId` / `mode` 也落不下来。`MEDIA_RESULT` 因同时解析 stdout + stderr 不受影响。
- 修复：页面解析与落盘抽到 `src/modules/media/logic/ego-pages.ts`（`parseEgoPages` / `buildEgoPageRegistryPayload` / `writeEgoPageRegistry`）；`scripts/media-bridge.mts` 两处发布调用改为 `parseEgoPages(result.stdout, result.stderr)`，落盘仍只写平台、URL、标签页与是否复用，不写正文或登录态。
- 验证：新增 `tests/modules/ego-pages.test.ts`，覆盖「页面记录只在 stderr 时也能解析」「只读 stdout 仍为空」「两个发布来源落盘带 `copyId` 与 `mode=draft`」「空页面不覆盖旧记录」；桥接脚本测试补两处调用断言。`tsc --noEmit`、ESLint 通过；全量 Vitest 164 文件 / 1782 条通过（6 跳过）。

## 2026-12-11（发布改为「推到草稿」模式 + ego 浏览器访问串行化）- 问题：主人要求以后所有内容先推到平台草稿 / 填好，由本人审核后自己点发布；小红书、抖音原来会在工单里直接点最终发布。20:25 实测登录态检测与发布同时到达时，两个 ego lite 进程并发操作同一浏览器，发布工单以「ego lite 没有返回结果（exit 0）」失败。见 ADR-131。
- 发布模式：`publishEpisode` 新增 `auto / draft / manual` 执行模式；设置 `publish_mode=manual` 默认映射为 `draft`，`auto` 映射为 `auto`。draft 下小红书 / 抖音上传图片、填标题 / 正文 / 标签 / 封面、滚到最终发布按钮可见处但不点击，页面保留，文案记 `manual` 并写「已填好，停在发布按钮前，请在页面里点发布；发完回来点「登记已发布」填链接」；公众号 draft 只走页面填写，即使有官方凭据也不调 `freepublish`。草稿不占每日发布额度，即使桥接回了成功信号也不写 `publishedAt`。
- 串行队列：新增 `src/modules/media/logic/ego-queue.ts`，桥接 `egoRun`（登录检测、发布、评论、作品数据、雷达、结构样本、公众号读取、费用读取、闲鱼页面登录）统一排队，一次只跑一个；排队上限默认 10 分钟（`MEDIA_BRIDGE_QUEUE_TIMEOUT_MS`），排队与等待时长写日志；平台侧请求超时提高到 11 分钟（`MEDIA_BRIDGE_TIMEOUT_MS`），登录预检超时提高到 10 分钟。
- 页面：发布页顶部写明「手动发布模式：内容推到草稿后由我自己点发布」；最近发布记录与期文案行新增「推送到草稿」（`POST /api/admin/media/copies/{id}/draft`），「重发」保留；manual 设置下期发布按钮显示「推送到草稿」。
- 验证：新增 `tests/modules/ego-queue.test.ts`（串行、顺序、等待日志、排队超时不运行且不堵队列）与 `media-publish` 的 draft 分支测试（默认 manual→draft、草稿不冒充已发布、无桥接降级、manual 下调度不调桥接）；桥接脚本语法测试补草稿提示断言。`tsc --noEmit`、ESLint 通过；全量 Vitest 163 文件 / 1777 条通过（6 跳过，`--testTimeout=20000`），相关 7 个文件 56 条单独先跑过。本 worktree 无 `.env.local` / `data/app.db`，未做真实 ego 登录与 dry-run，详见交接报告。

## 2026-12-11（进入 / 返回手感与构图：pointerdown 预热、30% 恒星落点、河系上移与落点覆层淡入）

- 问题：负责人 2026-12-11 录屏仍反馈进入星系卡顿且落点恒星太小、返回河系也卡、河系整体偏低导致底部星系与标签被视口下缘裁掉。见 ADR-130。
- 录屏逐帧差分：飞行段相邻帧差连续（2–16），每次落点后有一帧差值 9–16 的突变，内容正是词云 / 标签 / 工具栏整块出现；返回卡顿的主因是覆层瞬现，不是单帧耗时超标。
- 冷启动：预热从「悬停 90ms」提前到节点 `pointerdown`，并在河系首帧后下一轮渲染预编译一个星系（program 跨星系共享）；灯光改为常驻 PointLight 跟随恒星，避免预热时灯光数 0→1 触发全场景 PBR program 重编；生产环境关闭 shader 错误同步读取。冷首进最大帧间隔从 41.6ms（1 帧 >33ms）降到 16.7 / 16.7 / 24.8 / 25.0 / 16.8ms、0 帧 >33ms、0 帧 >80ms，点击窗口无 longtask（未加首帧预编译的中间构建曾出现一次 33.4ms）。
- 落点：`starScreenFill = 0.3` + 最近拉近上限 `fitDistance × 0.62`（移动端 0.8），100% 缩放下恒星直径占视口高 30.0%（修复前运行时统计 18.8%），录屏里的 87% 记忆缩放下 26.1%，均在 26%–32%；1 节点轨道溢出受上限约束，恒星中心 dx 23.2px / dy 4px。
- 河系：`centerY 0.5 → 0.42`、`RIVER_VERTICAL_FILL 0.47`，并用 `camera.setViewOffset` 把河系画面整体上移约 0.08×视口高，进入时随飞行淡出、返回时淡入，星系落点保持居中。127% 自转 16s 扫描：1440×900 834.5 / 764.9、1440×1000 913.4 / 956.6、1920×1080 1001.3 / 1044.5、390×844 475.0 / 510.8，底部节点与标签均未出视口。
- 返回瞬现：落点后新增 `is-settling` 260ms 窗口，覆层 200ms 淡入；修复前首个可见采样 opacity=1，修复后 16 个中间值从 0 平滑到 1。返回帧间隔 8.5ms / p95 8.4ms。减少动态时不进入 settle，直接切层；无动画落点与飞行落点恒星占比差 0.0005、相机距离差 0。
- 验收：新增 `scripts/verify-operations-item72.mjs`；截图 `docs/screenshots/item72-*`。全量 Vitest 162 文件 / 1771 条通过，typecheck / lint（0 error）/ `NEXT_DIST_DIR=.next-item72 build` 通过。不改路由、导航、业务规则与相机交互语义，不重置缩放偏好，不 push。

## 2026-12-10（河系 ⇄ 星系转场：预热、真实落点、去白点与连续返回）

- 问题：ADR-128 的 780ms 转场在真实录屏里仍有进入停顿、落点 60% 偏左下且留白、恒星中心白点、返回先缩后瞬切并带旧 tooltip 四个问题。见 ADR-129。
- 预热：悬停节点 90ms 后在空闲帧建好目标星系，点击时再同步兜底；预热把**整个场景**交给 `renderer.compile(scene, camera)` 并 `initTexture` 上传自有贴图。只编译星系根节点会漏掉恒星 PointLight 带来的灯光数量变化，系统出现的第一帧仍要重编所有 PBR 材质（实测 100ms+）。进入最大帧间隔从 116.6ms 降到 8.7–24.9ms。
- 落点：飞行不再用点击时的静态快照，而是每帧用 `system.root.getWorldPosition()` + `resolveSystemCameraDistance` + 系统相机 rig 重算终点，`easeInOutCubic` 插值并在进度 1 时保持到 React 提交层级；层级切换由场景回调驱动，不再用 `setTimeout`。暂停自转下与无动画进入的恒星屏幕差 0.09px、相机偏移差 0.00039；记忆缩放 60% 时姿态差 0.0007、恒星差 0.1px 且居中。
- 白点：河系同一节点进入后仍停在恒星位置，只被 `riverFade` 缩到 0.03 倍，加法光晕形成白点。新增 `hiddenNodeIndex()`，系统可见时把对应节点 `root.visible = false`；进入（动画 / 无动画）与地月视图的恒星中心近白像素均为 0。
- 返回：相机到终点才提交层级，河系在飞行中渐显，星系只隐藏不销毁、同节点复用；返回 264 帧最大间隔 8.5ms，终点相机与黑洞屏幕位置差 0，无残留 hover。hover 在飞行开始时解除，真实指针移动后才恢复。
- 验收：新增 `scripts/verify-operations-level-flight.mjs`（CDP、临时库、mock 登录、自带 Chrome），覆盖帧间隔、落点对比、白点像素、返回终点、60% 记忆缩放与减少动态效果；截图 `docs/screenshots/item71-*`。全量 Vitest 162 文件 / 1771 条通过，typecheck / lint（0 error）/ `NEXT_DIST_DIR=.next-build build` 通过。不改路由、业务规则与相机交互语义，不重置缩放记忆，不 push。

## 2026-12-10（运营列表对齐自媒体页、二级导航减负与河系连续转场）

- 问题：列表视图下的需求主题、AI 热点、内容抓取、生成知识包、交付与经营与 `/admin/media` 的页面节奏不一致；二级导航顶部大标题 / 描述 / 分组标签冗余；运营菜单顺序需要按「来源 → 需求 → 生成 → 交付 → 自媒体」调整；河系点击节点瞬切到星系，缺连续空间转场。见 ADR-128。
- 对比结论：列表行、meta chips、词云、空状态已与自媒体页一致（15px / 650 标题、14px×16px 行距、12px chips、21.5px 词），按原样保留；只补差异——五个页面统一 `operations-list-dashboard`（主区 / 分区间距 `--sp-8`、一级标题 `--fs-20`）、AI 热点与内容抓取补右侧目录卡（≥1400px 212px）、统计卡 `auto-fit / minmax(170px, 1fr)` 消除 3 + 1 孤行、≤800px 头部操作区换行修掉 390px 溢出。
- 导航：`OperationsDirectory` / `AdminDirectory` 删除大标题、描述与分组标签，条目去缩进与圆点，当前项高亮与路由不变；`ADMIN_OPERATIONS` 改为 AI 热点 → 内容抓取 → 需求主题 → 生成知识包 → 交付与经营 → 自媒体运营，河系视图仍固定在最前。`/admin/system`、`/admin/users` 实测多余头部 0、标签 0。
- 转场：新增 `OPERATIONS_LEVEL_FLIGHT_MS = 780`；`operations-scene.ts` 在同一 Three.js 场景内按 `easeInOutCubic` 把相机从当前机位插值到目标层真实机位（星系层按节点世界坐标与取景距离计算），DOM 覆层 200ms 淡出，780ms 后才提交层级；返回反向播放。`prefers-reduced-motion` / 静态 / 无 WebGL 直接切层；飞行期间禁用滚轮 / 键盘 / 拖拽 / 双击，原「拖动 >6px 不算点击」保留。
- 验证：CDP 实测点击后 35ms 仍 `river / flight:in`，258ms 首节点宽 140→154px，690ms 228px，914ms 才 `system`；返回 31–704ms `flight:out`，815ms 回 `river`；减弱动效 120ms 已 `system`。截图 `docs/screenshots/item70-before-*`、`item70-after-*`（五页 1440 / 390、导航、系统目录）、`item70-flight-0..6-*.png`。`tests/lib/operations-galaxy.test.ts` 增加 600–900ms 断言；typecheck、lint、主题、对比度、`NEXT_DIST_DIR=.next-build build` 通过，全量 Vitest 1771 条通过（`--testTimeout=20000`）。不改路由、业务规则与列表行样式；不 push。

## 2026-12-10（自动发布内容剥离公开链接 + 统一引流词过滤）

- 问题：ADR-125 审计发现知识包正文的「- 公开链接：<sourceUrl>」会随一期进入 `media_copies.body` 自动发到小红书 / 抖音 / 公众号；闲鱼商品描述含「下载链接」；模型提示与桥接工单没有统一引流词过滤。主人拍板「立即过滤（推荐）」。见 ADR-126 / `docs/INCIDENTS.md` 第一条「进展」。
- 源头：`renderGeneratedPackMarkdown` 不再渲染公开链接行，`sourceUrl` 只留在 `generated_packs.source_url` 与生成入参；其它「链接 / 网址 / 来源」行检查后未发现新的外泄点。
- 统一过滤：新增 `src/lib/outbound-sanitizer.ts`，集中定义链接整行标签、裸域名后缀、微信号 / 加 V / vx / VX / QQ / 二维码 / 公众号后台回复 / 私聊引导词表，可覆盖标签与追加规则。生成文案（标题 / 正文 / 标签）、发布前最后一关、`stripGenerationMeta`、闲鱼商品描述共用同一 sanitizer；过滤后清理空段与连续空行，正文删空时转人工不硬发。
- 审计：`media.copies.sanitized`（生成时）、`media.publish.sanitized`（发布前）、`commerce.listing.sanitized`（闲鱼上架）记录 copy id、移除字符数与类别；不静默删内容。
- 提示词：知识包、小红书、抖音、公众号四套系统提示与轻度润色规则追加「不写站外联系方式 / 链接、不引导站外或私聊」，既有风格与事实要求不变。
- 误伤防护：不删单独的「公众号」「私信」「链接」，保留「程序」「链接数据」「公众号运营」与 Markdown 本地图片 / `{{flow}}` 占位。
- 只读统计（正式库副本）：`media_copies` 13 条中 4 条命中（3 条同一知识包的 B 站公开链接行，1 条「公众号后台回复」）；`generated_packs` 10 条中 1 条正文带公开链接行。抽样过滤前后见 ADR-126；未改正式库文案。
- 验证：新增 sanitizer / 忠实模式 / 发布前过滤 / 知识包渲染 / 闲鱼描述单测；全量测试、lint、typecheck、`NEXT_DIST_DIR=.next-build build` 通过。未连接平台、未打开 ego、未发布内容。不 push。

## 2026-12-10（闲鱼永久停用范围化：按平台组暂停 + 其他渠道恢复自动化）

- 问题：主人提供闲鱼官方处罚通知，确认账号被永久限制（商品留言风险信息 + 注册 / 使用环境安全风险；删除个人主页信息，禁止发布 / 购买 / 私聊 / 留言）。ADR-124 的单一全局开关无法既停闲鱼又恢复其他渠道。见 ADR-125 / `docs/INCIDENTS.md` 第一条「进展」。
- 开关：`settings.ops:platform-pause` 升级为 `{active, reason, since, by, scopes}`，`scopes` 含 `xianyu` / `media` / `metrics` / `radar` / `news` / `cost`。默认全局关、闲鱼永久暂停、其余运行；旧版 `{active:true}` 行读取时收窄为只停闲鱼；行缺失按默认值，JSON 损坏 / 读取失败按全部范围暂停。仍是明文 JSON。
- 命令：`npm run ops:pause -- --status` 输出全局与各范围生效状态；`--on/--off` 不传 `--scope` 操作全局总开关，`--scope <范围>` 只改该范围；原因必填；恢复闲鱼会打印处罚期风险提示。
- 运营循环：全局总开关打开时保持整轮停摆；否则按范围跳过——闲鱼 token 续期 / 订单同步 / 排名快照、媒体发布 / 排期 / 登录检测 / 评论、指标 / 视频指标、雷达 / 需求采集 / 内容抓取、AI 热点、费用采集各自独立。`status.json` 新增 `platformPause`、`platformScopes` 与 `run.skipped`，`paused` 只表示全局总开关。
- 媒体桥：暂停门按工单路径判范围，`/xianyu/page-login` 只受闲鱼范围约束，发布 / 登录检测 / 评论 / 视频草稿 / 结构样本受媒体范围约束，指标 / 雷达 / 内容抓取 / 费用各自独立；`/health` 与 `--check` 返回 `platformScopes`；`--login` 走媒体范围，`--xianyu-page-login` 走闲鱼范围；数据库读不到时全部拒绝。
- 应用侧：订单同步、闲鱼上架、闲鱼重新登录、在售列表走 `xianyu`；发布 / 重发 / 登录检测 / 评论 / 视频草稿 / 结构样本走 `media`；雷达 / 需求采集 / 内容抓取走 `radar`；AI 热点走 `news`；费用采集走 `cost`。`syncOrders` 与 `fetchListingAssetOverview` 在闲鱼暂停时也直接降级，不调用本机闲鱼工具。
- 看门狗：只认全局总开关；范围暂停时循环仍跑、心跳照常，不误报。
- 文案审计（只读，未改）：`src/lib/generated-pack.ts` 把 `- 公开链接：<sourceUrl>` 写进知识包正文，`stripGenerationMeta` 未过滤该行，会随 `media_copies.body` 自动发到小红书 / 抖音 / 公众号；闲鱼商品描述含「下载链接」字样；模型提示与桥接工单没有统一引流词过滤。清单与建议写入 `docs/INCIDENTS.md`，由主人拍板。
- 文档：新增 ADR-125；ADR-124 标注范围化修订；`docs/INCIDENTS.md` 追加上述进展与审计表；`docs/ONBOARDING_AGENT.md` §1.2 / §5 / §6 与 `plan.md`「后续工作」同步。
- 验证：`VACUUM INTO` 副本库跑 `ops:pause` 全部范围切换，`--status` 显示闲鱼暂停 / 其余运行；副本上 `syncOrders` 返回 skipped 且未调用底层 fetch，桥接 `/xianyu/page-login` 503、`/publish` / `/radar/collect` / `/model-cost/usage` 放行。未连接任何第三方平台、未打开 ego 页面、未恢复媒体 / 闲鱼进程、未改正式库。单测新增 / 更新 4 个文件，`typecheck`、`lint`（0 error）、全量测试与 `NEXT_DIST_DIR=.next-build build` 通过。不 push。

## 2026-12-10（平台账号永久禁用事件：全局自动化暂停开关 + 重大失误文档）

- 问题：一个平台账号被永久禁用（平台与通知原文待主人补充）。此前系统在自动发布、自动排期、评论收集、登录态检测、多平台雷达、闲鱼 token 续期与 ego 自动填表发布上都有无人值守动作，功能跑通不能替代账号安全判断。见 ADR-124 / `docs/INCIDENTS.md`。
- 开关：新增 `settings.ops:platform-pause`（`{active,reason,since,by}`，明文 JSON，故意不加密）。默认暂停；行缺失 / JSON 损坏 / 读取失败都按暂停处理。新增 `npm run ops:pause -- --status | --on --reason "..." | --off --reason "..."`，原因必填，`--db` / `DATABASE_PATH` 可指向副本；恢复只由主人明确同意后执行。
- 运营循环：每个 tick 先读开关；暂停时只写本地 `status.json`（`paused: true`、`platformPause`、`run.outcome="platform paused"` 与跳过项），不调桥接 / 闲鱼 / 抖音 / X / AIHOT / DeepSeek 用量，也不做快照与登录检测。`ops-loop` 不再在代码里写死主人 sub：缺 `OPS_OWNER_SUB` 时读上一轮 `status.json.ownerSub`，两处都没有就启动报错。
- 媒体桥：每个请求重读开关；暂停时所有 POST 工单在入口返回 503 与中文文案，不校验字段、不调 ego、不打开平台页面；`GET /health` 保持 200 并返回 `platformPaused` / 原因 / 时间；`--login`、`--xianyu-page-login` 同样拒绝；数据库读不到按暂停处理。
- 应用侧：发布、按渠道重发、登录检测、闲鱼重新登录、评论采集、视频草稿上传、雷达立即采集、结构样本 / 文章、内容抓取、AI 热点刷新、需求采集、费用采集、闲鱼上架入口抛 `PLATFORM_PAUSED`，统一映射 503 中文提示；`GET /listing-assets`、交付页与河系抽屉在暂停时跳过在售列表读取，只用订单商品与已关联记录降级展示。进程内需求采集 worker 同受开关约束。
- 看门狗：暂停时以数据库开关为准（读不到退回 `status.json.paused`），把心跳视为正常，不因主人主动停循环而误报。
- 文档：新增 `docs/INCIDENTS.md`（顶部写用法，第一条记录本次事件的事实、此前自动化清单、应急处置、初判根因、恢复条件与三条长期规则）；`docs/ONBOARDING_AGENT.md` §1.2 / §1.3 / §5.13–15 / §6.11 同步；`plan.md`「后续工作」记录进度。
- 验证：用 `VACUUM INTO` 生成数据库副本（不改正式库），`ops:pause` 默认暂停、`--off` / `--on` 写读正常；暂停状态下 `ops-loop` 只输出 `platform paused` 并写 `status.json`；媒体桥对 `/publish`、`/login-status` 返回 503，`/health` 200 且 `platformPaused: true`。全程未连接任何第三方平台、未恢复媒体 / 闲鱼进程。全量 160 文件 / 1737 条通过，3 文件 / 5 条跳过；`lint` 0 error（24 条既有 warning）、`tsc --noEmit`、`NEXT_DIST_DIR=.next-build npm run build` 通过。不 push。
## 2026-12-10（列表与抽屉：词云筛选 + 标题优先减负）

- 问题：运营列表全是文字表格，没有按兴趣筛选的入口；负责人要求词云筛选、标题优先、功能不减。见 ADR-127。
- 词云：从当前列表真实数据抽词（显式标签权重 2、标题 / 摘要词权重 1，同义词合并，数字过滤），最多 20 词，字号随频次；多选固定 OR（任一命中），选中高亮 / 计数 / 清空；数据不足显示空状态。精确状态下拉保留为「更多筛选」。
- 列表：粗体标题 + 时间 / 状态 / 来源 chips + 可展开详情 + 右侧操作；按状态分组带计数；移动 390 下 chips 换行、操作落到行尾。拒绝需求、忽略雷达候选、忽略线索改为行内二次确认。
- 覆盖：需求队列（待审核 / 记录 / 全部）、AI 热点、内容抓取、生成知识包、交付与经营列表；五类运营抽屉与自媒体 12 颗卫星中所有带列表的分区。新增 `src/lib/list-filter.ts`、`src/components/filter-cloud.tsx`、`src/components/list-views.tsx`，写操作与业务规则未动。
- 验证：`docs/screenshots/item68-*` 含桌面 1440、移动 390、列表筛选前后与 5 个抽屉；typecheck、lint、主题、对比度、生产构建通过；全量 Vitest 1730 条通过（`--testTimeout=20000`；默认 5 秒下 `media-bridge-scripts` 并发冷启动会超时，单独重跑通过，与本改动无关）。不新增迁移、不 push。

## 2026-12-10（doctor：cua-driver 支持已知安装路径与 MCP 注册检查）

- 问题：cua-driver 已安装在 `%LOCALAPPDATA%\Programs\Cua\cua-driver\bin\cua-driver.exe`，未加入 PATH；doctor 只查 PATH，所以显示「跳过：未发现」，但 Claude Code 的 `claude mcp list` 已显示 `cua-driver Connected`。
- 修复：`scripts/doctor.mts` 新增 `locateCommand`，先查 PATH，找不到再按已知安装路径探测（`%LOCALAPPDATA%\Programs\Cua\cua-driver\bin`、`%LOCALAPPDATA%\Programs\cua-driver\bin`、`%USERPROFILE%\.local\bin`、`%USERPROFILE%\.cargo\bin`、`%ProgramFiles%\Cua\cua-driver\bin`，非 Windows 查 `/usr/local/bin`、`/opt/homebrew/bin`、`~/.local/bin`）；找到后运行 `cua-driver --version`，输出完整路径与版本。PATH 命中时用 `where` / `which` 解析成绝对路径。
- MCP：新增只读「cua-driver MCP」行，执行 `claude mcp list`；出现 `cua-driver ... Connected` 为通过，未注册 / 连接失败为警告，claude CLI 缺失为跳过。Windows 上 claude 是 `.cmd` shim，spawn 带 `shell` 才能解析。该项不影响 cua-driver 可用性判定与退出码。
- 手册：`docs/ONBOARDING_AGENT.md` §2.1、§4.8、§7 同步探测方式与判定。
- 验证：本机正常 PATH 与剥离 Cua 路径两种跑法，`npm run doctor` 都是 29 项通过、0 警告、0 跳过、退出码 0；cua-driver 行显示 `0.73.7（C:\Users\...\cua-driver.exe）`，MCP 行显示 `✔ Connected`。不 push。

## 2026-12-10（迁移与 AI 快速上手包：ONBOARDING 手册 + doctor 自检）

- 问题：换电脑时，服务启动顺序、`.env.local` 键名、本机登录态、迁移到哪一步、哪些错误是环境问题，散在多个文档与本机日志里；新接手的 AI 很难在短时间内判断这台机器能不能跑。见 ADR-118。
- 手册：新增 `docs/ONBOARDING_AGENT.md`，七部分——§1 业务闭环与服务清单；§2 30 分钟从零启动（依赖、`.env.local` 键名与获取方式、迁移、启动顺序、逐项验证）；§3 登录态清单（Logto owner sub、闲鱼工具、ego 平台、DeepSeek）；§4 故障手册（dev 编译 worker 崩溃、迁移落后、localhost 与 127.0.0.1 的 Cookie、闲鱼 token、公众号 robots、端口占用、原生模块、可选工具、循环停摆）；§5 铁律；§6 给下一个 AI 的 10 条最短指令；§7 doctor 对照表。全文只有占位符，不含真实密钥、token、账号。
- 命令：`scripts/doctor.mts` + `package.json` 的 `doctor`；五类只读检查（环境 / 配置 / 数据 / 服务 / 功能），中文表格，通过 / 警告 / 失败 / 跳过四级，失败退出码 1。`package.json` 另加 `ops:loop`，`.env.example` 补 `OPS_OWNER_SUB` 与 `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD` 键名。
- 判定：应用 3000、Logto（`AUTH_MODE=logto`）、better-sqlite3、ego、必需配置、闲鱼真实商品读取失败 → 失败；RAGFlow / LightRAG / embedding / 9000 / 9400 未起、心跳偏旧、费用超过 24 小时 → 警告；cua-driver 缺失 → 跳过。不自动刷新 token、不自动登录、不修复、不打印值。
- 本机验证：`npm run doctor` 28 项全通过、0 警告、0 跳过、退出码 0；真实读数包括迁移 53 / 53（最新 `0052_publish_divergence`）、六个端口在线、Logto OIDC 可达、运营循环心跳 4 分钟前、闲鱼真实 9 条在售商品、DeepSeek 余额 ¥47.25 / 2 小时前。
- 真实缺口：换机会丢 `data/`、`.env.local` 与 Docker 命名卷（RAGFlow / Logto）；ego 平台登录态、闲鱼 token、公众号人工发表不会跟着代码走。手册已按症状与恢复步骤写明。
- 测试：全量 Vitest、`lint`、`typecheck`、`build`、主题与对比度结果见回归清单本轮记录。不 push。

## 2026-12-10（发布桥接自愈：复用页面、元素自找、失败不硬卡）

- 问题：小红书 `.creator-tab` 按 nth 会点错、抖音图片上传入口随版本变化、登录检测的定位权限弹窗会把 task space 交给用户、抖音点发布后 6 秒没读到文案就误判失败，单渠道还容易拖住整条队列。见 ADR-123。
- 页面复用：新增 `paGetPlatformPage`，按 host 先找 `task.pages()`，再按 URL 从 `task.tabs()` 接管被 `finish({keep:"all"})` 保留的标签页，空白页次之、最后才新开；页面被关则新开后重新判登录。登录检测与发布把实际用到的页面写入 `pages`，桥接合并到 `data/ops/media-pages.json`，只作观测与排查，不把过期文件当唯一复用依据。
- 权限与弹层：用 `page.cdp("Browser.setPermission", …)` 对定位 / 通知 / 相机 / 麦克风设 `denied`（当前 origin 再覆盖一次）；页内「允许访问位置」类弹层只点「不允许 / 拒绝 / 禁止 / 以后再说 / 暂不」，原生 dialog 直接 dismiss；处理失败只记录并继续，不 `handOff`。
- 找元素：`browserFindSource` 按文案（归一化 + 相似度，默认阈值 0.6 / 填写 0.55）→ role + accessible name → CSS 候选 → 兜底扫描打分依次尝试；叶子优先、原生 value setter、contenteditable 用 `execCommand`；`paStep` 最多 3 轮，每轮关弹层 / Escape / 滚动 / 等渲染后换策略，操作后按输入值、可编辑区长度、文案、选择器、图片数确认页面真的变化；单步 60 秒、单渠道 290 秒，失败返回轮次 / 策略 / 原因。
- 四处修复：小红书「上传图文」按文案选中（多个同名节点取 1.0 命中），视频专用 file input 跳过，切 tab 后等「图片编辑」再传图；抖音按「发布图文」→ 页内「上传图文 / 上传图片 / 添加图片 / 点击上传」→ 隐藏 file input 多入口尝试，全失败时截图 + 页面摘要；成功判定改为成功 toast / 内容管理 URL / 同标题列表多信号轮询 60 秒，失败文案优先；无信号时返回 `publishState:"unknown"`。
- 未知态：服务层把该渠道记 `manual`，`media_copies.error` 写固定前缀「结果未知（待确认）」，审计 `media.publish.unknown`；不新增状态、不做迁移、不改发布页 UI。按渠道重发识别该前缀后带 `precheckExisting`，桥接先查笔记 / 作品管理里的同标题内容，已存在按已发布登记、不重复上传。
- 渠道隔离：单渠道失败只写该渠道的步骤、策略与快照，其他渠道继续；桥接 `/publish` 与 `dispatchDueEpisodes` 各自捕获异常并写审计，进程不因单个工单退出；健康检查增加 `publishSelfHealing / publishPageReuse / publishUnknownState / publishStepTimeoutMs / publishChannelBudgetMs / elementStrategies`。
- 验证：真实页面只读实测小红书跨进程 `reused:true`、权限 `denied` 且 `getCurrentPosition` 错误码 1、「上传图文」`strategy:"text", score:0.9`、上传 / 标题 / 正文成功；抖音「发布图文」取到图片 input、标题正文填写成功，内容管理对已发布作品判 `published`（URL + 列表），不存在标题未命中；权限弹层自动 `denied:true`；找不到元素走满 3 轮并落快照。均未点最终「发布」，最终提交后的确认需主人第一次真实发布验证。
- 测试：全量 160 文件（157 通过 / 3 跳过）、1730 条（1725 通过 / 5 跳过）；`lint` 0 error（24 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 8 块 130 个名称（32 几何 + 98 主题）、对比度 41/41 通过。不 push。

## 2026-12-10（河系词云重做：分层密度、统一色系与可读标注）

- 问题：河系词云只显示 36 个词、按分类给五种颜色、没有来源说明，悬停看不到词频，点词不能带词去选题雷达。见 ADR-121。
- 数据：取消客户端 36 词截断，直接显示 `keyword_cloud_snapshots` 前 80 个真实词（`weight / rank / sourceCount / sourceStats / lastSeenAt` 原样读取）；只有快照为空或接口失败才用 10 个内置示例词，并明确标注「示例」。
- 分层：桌面 8 核心词（字号 2.5–2.9 倍）+ 最多 72 次级词，核心词按屏幕投影椭圆的最远点采样散开（手机 4 个固定在节点角度空档 0° / 120° / 180° / 300°），次级词黄金角 + 平方根半径 0.365–0.54 铺成旋臂带，20 轮最小间距松弛（桌面 0.045 / 手机 0.05）；保留随盘旋转、近大远小、远侧降透明、黑洞与节点避让。
- 色系：所有词默认 `--cosmic-accent`，仅前两名核心词用 `--galaxy-from`，悬停 / 聚焦变 `--cosmic-ink`；删除按分类的五种词色，分类移到提示与读屏标签。
- 标注与交互：词云下方加「领域关键词 · 来自选题雷达 · 近 7 天 · N 词」与「选题雷达 →」；悬停 / 聚焦显示词、分类、权重、出现条数与来源拆分；点词跳 `/admin/demand-topics?keyword=<词>#demand-radar`，预填 `#radar-keywords` 并滚到选题雷达，只预填不自动保存。
- 响应式：手机 4 核心 / 26 词（核心环 0.46、字号 1.95–2.2 倍，次级 0.72 透明度），平板 6 核心 / 56 词；手机实测核心重叠 0、词出画布 0、横向溢出 0。
- 验证：验收脚本实测桌面 67 词（8+59）、核心重叠 0、压黑洞 0、旋转位移 53.6px/3.6s、120 rAF/秒；悬停提示含「权重 100 · 出现 7 条来源」；点「简历」后 URL 与输入框预填正确；1920 / 1440 节点与标签检查保持 0；reduced-motion 首帧核心词不再叠列；console error 0。
- 测试：全量 156 / 159 文件通过、3 跳过，1708 / 1713 条通过、5 跳过；`lint` 0 error（24 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 8 块 98 token、对比度 41/41 通过；顺手把 4 个迁移测试的 `__drizzle_migrations=52` 过期断言更新为 53。截图 `docs/screenshots/operations-galaxy-v4-*.png`。不 push。



- 问题：V7.1 发到抖音 / 公众号 / 小红书后，最近提交表状态混排、抖音列名被挤成竖排；提交后页面不自动更新；失败渠道不能单条重发；知识型内容被整段改写。见 ADR-119。
- 布局：发布 Tab 固定为登录状态 → 最近发布记录 → 选资产发布，复用原 `media-asset-publish` 锚点，不新增卫星；平台列 74px 不换行，长错误 2 行截断可展开，状态彩色徽标；1440 表格不横向滚动，≤800px 改卡片布局并用 `data-label` 保留字段名与重发按钮。
- 自动刷新：新增只读 `GET /api/admin/media/asset-publish/recent`；排队 / 发布中 5 秒、空闲 20 秒轮询，页面隐藏暂停，显示「x 秒前更新」；提交或重发后即时刷新。
- 按渠道重发：新增 `POST /api/admin/media/asset-publish/republish`，支持单条 `{copyId, channel}` 与 `{allFailed: true}`（≤20 条）；只接受失败 / 暂停 / 等你点；先置 `queued` 并写审计 `media.copy.republish`，再用 `publishEpisode` 的 `copyIds` 走原规则，不新建期、不重新生成、不动其他渠道。
- 发散度：新增 `faithful` 忠实整理（资产发布默认）/ `polish` 轻度润色 / `creative` 发散创作，持久化到 `media_copies.divergence`（迁移 `0052`，`0051` 留给并行分支）。忠实模式完全不调用模型，公众号保留原文去重复标题，小红书 / 抖音用完整纯文本、生成阶段不截断；润色走共用规则并检查原句 / 段落 / 数字 / 步骤，不合格回退；创作路径不变。
- 真实库：`0052` 已应用（备份 `data/app.db.bak-2026-12-09T15-32-43-385Z`，`__drizzle_migrations=52`）。
- 验证：`scripts/verify-media-publish.mjs` 用真实库副本 + mock 身份 + 独立端口 + 空桥接；顺序 111 < 833 < 1213、平台列 74px nowrap、1440 不横向滚动、发布中 → 已发布自动刷新、重发后数据库 `failed → manual` 且审计存在、忠实模式 4/4 要点且无新增词、移动端 7 个字段标签齐全、console error 0；截图 `docs/screenshots/media-publish-*.png`。
- 测试：全量 155 文件 / 1695 条通过、5 跳过；lint 0 error（24 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 / 对比度通过。不 push。
## 2026-12-09（运营河系全节点卫星抽屉：每颗卫星都有真实功能面板）

- 问题：五个非自媒体节点的卫星仍是只读摘要；待审核只显示 4 条且下方大片空白，审核记录全空，领域词云 / 刷新快照 / 关键词设置 / 自己补一条 / 每日收集打开没内容。见 ADR-120。
- 注册表：新增 `src/lib/operation-panels.ts`，需求主题 8 + AI 热点 4 + 内容抓取 3 + 生成知识包 3 + 交付与经营 8 = 26 个运营面板 id；媒体 12 个沿用 ADR-115；全河系 38 颗卫星都填 `panel`，不再有只读空壳。
- 一套接口按节点取数：新增只读 `GET /api/admin/operations/panel?node=`（`system:read`），`operation-panel-service.ts` 复用列表页原有的需求 / 雷达 / 词云 / AI 热点 / 抓取 / 知识包 / 交付 / 费用服务，不新增表、迁移或写接口；写操作仍走原接口。
- 抽屉区块：新增 `operation-satellite-panel.tsx` 与 5 个节点面板组件；打开才加载，写成功后经可选 `onChanged` 重读当前节点，抽屉即时更新；列表页不传时仍走 `router.refresh()`。
- 修掉空壳：待审核完整列出全部 8 条并自然滚动（去掉 4 条截断）；审核记录显示已通过 / 已拒绝、审核时间与审核人，`DemandTopicView` 补 `reviewedBy`；领域词云复用 `KeywordCloud` 点词加 / 取消关键词；刷新快照显示快照统计与词表并保留 5 分钟冷却；关键词设置可视化增删；自己补一条复用 `DemandTopicForm`；每日收集显示状态与结果并可立即收集。
- 合并空壳：内容抓取的「边界说明」并入待处理素材，知识包的「怎么用」并入生成列表，交付与经营的「销售渠道 / 交付方式」并入收支概览；删除对应行星 / 卫星（交付 7→5、抓取 3→2、知识包 4→3）。媒体运行状态 / 平台补只读重读按钮。
- 真实操作：验收脚本在主库 `VACUUM INTO` 副本上通过 / 拒绝需求各一条，`demand_topics` 状态变化、`audit_events` 记录 `demand.topic.review`；加入「验收关键词62」，`radar_settings.keywords` 与 `audit_events` 的 `radar.settings.update` 同步更新；审核记录出现两种结果与审核人。
- 验证：`scripts/verify-operation-panels.mjs` 用真实库副本 + mock 身份 + 3147 端口 + `.next-item62`，逐颗打开 38 颗卫星并截图 `docs/screenshots/operations-item62-*.png`；每颗抽屉宽 691、头部 sticky、无横向溢出、都有可操作控件；待审核 8 条与数据库一致且滚动；移动端 390 整屏；xl 无溢出；console error 0。
- 测试：全量 155 / 158 文件通过、3 跳过，1692 / 1698 条通过、6 跳过；`lint` 0 error（20 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 8 块 98 token、对比度 41/41 通过。不 push。

## 2026-12-09（运营河系：自媒体卫星抽屉变成可操作功能面板）

- 问题：地月视角点开自媒体卫星，抽屉只有标题、一句描述和只读摘要，「进入功能」「打开所属页面」两个按钮都跳回列表，等于在抽屉里什么都做不了。见 ADR-115。
- 注册表：`src/lib/media-panels.ts` 把 12 个面板 id 与 `MEDIA_GROUPS` 锚点一一对应；`GalaxySatellite` 新增可选 `panel`，自媒体运营的每颗卫星都填自己的锚点，其他五个节点不填、保持原摘要与快捷审核。
- 一套区块两处渲染：把 `/admin/media` 的 12 个区块抽成 `src/components/media-sections.tsx` 客户端组件；列表页服务端传数据、抽屉从新接口取同形状数据，两边渲染同一组件。写操作、校验与权限仍在原交互控件和服务层，没有第二套业务规则。
- 只读面板接口：`GET /api/admin/media/panel`（`system:read`）由 `buildMediaPanelData()` 复用页面原本的 `mediaOverview / listEpisodes / listCopies / metricReminder / listMetricsWindow / listStructure* / listVideo* / latestLoginStatuses` 等服务函数组装；不新增表、迁移或写接口，本机 status / alerts 读不到时返回空值。
- 抽屉升级：桌面 `clamp(560px, 48vw, 760px)`（1440 实测 691px），全屏 / 还原；头部吸顶（节点 · 行星、卫星名、单一兜底链接、关闭），正文独立滚动；移动端 ≤720px 整屏 sheet（390 实测 390×844）；焦点进入关闭按钮、关闭回到触发卫星，ESC 逐层返回不变。
- 按钮收敛：删除「进入功能」「打开所属页面」，只留「在列表视图中打开」，深链 `/admin/media#<锚点>`，最近列表地址仍走 `pakp.operations-last-href`。
- 按需加载与即时刷新：面板 `next/dynamic`（`ssr:false`）打开才加载；交互控件加可选 `onChanged`，写成功后抽屉重读面板接口，不用关闭重开；3D canvas 不卸载，实测 116 rAF/秒。
- 真实操作：验收脚本把「作品数据自动采集」改为关闭并保存，数据库 `media_settings.metrics_auto_enabled=0`、`audit_events` 留痕 `media.settings.update`、面板接口即时返回 `false`。
- 验证：`scripts/verify-media-panels.mjs` 用真实库副本 + mock 身份逐颗打开 12 颗卫星，抽屉宽 691、无横向溢出、无旧按钮、有兜底链接、WebGL 存活、console error 0；xl 字号无溢出；截图 `docs/screenshots/operations-media-*.png` 与事实 `operations-media-panels-facts.json`。
- 测试：全量 155 文件 / 1686 条通过、5 跳过；`lint` 0 error（23 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 / 对比度通过。不 push。

## 2026-12-08（AIHOT 热点源接入：精选 / 热榜只读入库 + 极简热点页）

- 数据源：只用 aihot.news 公开只读 JSON 接口（`/api/v1/items?mode=selected&window=24h` 与 `/api/v1/hot-topics`），匿名访问、带 gzip 与署名、ETag 条件请求；每次采集固定 2 个请求，手动刷新 5 分钟冷却。不用浏览器、不登录、不抓 HTML、不绕频率限制。见 ADR-102。
- 迁移 `0044_ai_news.sql`：`demand_topics` 的 channel 增加 `aihot`（重建表、旧行原样复制）；新建 `ai_news_items`（唯一 `url`、`title_hash` 同题去重、精选 / 热榜标记、评分 / 名次 / 信号数、原始单条）与 `ai_news_runs`（每次抓取的条数、分类统计、HTTP 状态与原因）。只增不删。
- 采集服务：`src/modules/ai-news/`。精选与热榜分别解析，一个失败记 `partial`、两个失败记 `failed`，不写假条目；同题按 `external_id / url / title_hash` 合并，热榜只补名次与信号数；分类优先站点 slug，缺失才按关键词粗分并标「推断」。
- 调度：运营循环每轮调用，本机 07:10 后每天一次（`AI_NEWS_COLLECT_TIME` 可改），当天已跑跳过，不新增常驻进程。
- 入口：运营第二列新增「AI 热点」→ `/admin/ai-news`。顶部一行今日条数 / 上次抓取 / 分类分布；下面按时间倒序显示标题（新窗口打开原文）、来源、分类、时间、热度；右上角「去 aihot.news」与「立即刷新」。不做无限滚动、搜索筛选、全文阅读或发文。需求主题页保留「AI 热点候选」一键通过，只生成 pending 需求。
- 接口：`GET /api/admin/ai-news`（列表 / 分类 / 日期）；`POST /api/admin/ai-news/refresh`；`POST /api/admin/ai-news/{id}`（`action=approve`）。
- 真实结果：`0044` 已按 `openDatabase` 路径应用到真实库（备份 `data/app.db.bak-2026-12-08T15-53-28-203Z`，`__drizzle_migrations=45`）；真实抓取一次精选 19 条 + 热榜 10 条，新增 29 条，分类为行业 7 / 产品 6 / 其他 5 / 教程 5 / 论文 4 / 模型 2。
- 测试：新增 2 个测试文件（模块 9 条、迁移 2 条，含真实库只读副本演练）；全量 141 文件 / 1544 条通过 / 5 跳过，`lint` 0 error，`tsc --noEmit`、`npm run build`、主题 / 对比度通过。迁移计数断言由 44 更新为 45。

## 2026-12-08（自媒体视频 V2：视频指标回流 + 视频分桶反馈）

- 发布登记：`video_jobs` 只增 `published_at` / `published_title` / `external_url`；人工在平台发布后回填，只允许 `reviewed / exported`，不改状态、不发布、不删除。见 ADR-101。
- 视频指标：新增 `video_metrics`（播放 / 点赞 / 评论 / 分享 / 收藏 / 完播率 / 粉丝增长，全部可空；同日 `(job_id, collected_at)` upsert）与 `video_metric_collect_runs`（每次尝试留 `ok / skipped / failed` 与原因）。复用图文指标框架：每天 05:20 窗口、每轮最多 5 条、30 分钟冷却、每作品每天 3 次、跳过不耗额度；运营循环调用，不新增守护进程。
- 平台路径：抖音按已登记实际标题只读创作中心内容管理列表；小红书有公开链接时按链接读取；视频号 / B站本期无只读指标通道，如实 `skipped`。完播率只读字面「完播率」百分数，划走率不算、不反推；读不到存 NULL。
- 页面：视频工位列表加「最新数据」，详情加「发布与数据」区（发布信息、最新指标、最近一次采集原因、登记发布表单）；数据不可用时显示原因。
- 视频分桶：反馈分析新增结构模板 / 钩子类型 / 时长档 / 发布时段四类视频桶，单桶 ≥3 条且平台观测 ≥7 天才下结论；图文与视频分开计数、分开建议（`feedback_insights.kind`），页面先图文后视频，不混算。
- 迁移：`0043_video_metrics.sql` 已按既有 `openDatabase` 路径应用到真实库（先 `VACUUM INTO` 备份 `data/app.db.bak-2026-12-08T15-38-06-022Z`），`__drizzle_migrations=44`，`foreign_key_check=0`，`integrity_check=ok`。
- 真实状态：`video_jobs` 仅 2 条 `reviewed`、均未登记发布；`video_metrics` / 采集尝试 / 视频模板 / 反馈分析均为 0。抖音创作中心真实列表可见播放 / 点赞 / 评论 / 分享 / 收藏与划走率 / 文案展开率，未见完播率；没有真实视频样本，未把图文列表结论当成视频结论。
- 测试：新增 3 个测试文件（视频指标 9 条、视频反馈 3 条、迁移 3 条）并补 2 条抖音完播率用例；全量 139 文件 / 1533 条通过 / 5 跳过，lint 0 error，`tsc --noEmit`、`npm run build`、主题 / 对比度通过。迁移计数断言由 43 更新为 44。

## 2026-12-08（闲鱼工具登录态自动续期：token 落本地文件，不再每天重登）

- 背景：`XIANYU_BRIDGE_TOKEN` 是 24 小时 JWT，过期后订单同步与在售列表一起降级；原实现启动时读环境变量，续期必须改 `.env.local` 并重启。
- 机制（ADR-098）：token 存 `data/xianyu-auth.json`（`/data/` 已 gitignore），平台运行时读取并做 30 秒缓存；文件不存在才回落 `XIANYU_BRIDGE_TOKEN`。请求遇 401（含工具 HTTP 200 + `code:401` 的业务响应）用 refresh token 换新、写回文件并重试一次；并发刷新合并成一个请求。`scripts/ops-loop.mts` 每轮检查剩余有效期，< 6 小时自动续期；`npm run xianyu:auth` 用于首次或 refresh token 也过期后的重新初始化。
- 真实结果：本机工具初始化成功（access 24 小时 / refresh 7 天），之后密码从 `.env.local` 删除；`/api/v1/items` 返回 9 条；真实 refresh 延后有效期并写回文件；把文件里的 access token 改坏后，401 触发刷新并重试，仍返回 9 条。
- 边界：不改商品 ↔ 资产、订单归因、交付、发布、评分与收入口径；不把 token / refresh token / 密码写进仓库、数据库、审计或日志；不做多账号、不绕风控、不改工具容器。
- 测试：新增 `tests/modules/xianyu-auth.test.ts` 7 条；全量 134 文件 / 1478 通过 / 5 跳过，`tsc --noEmit` 与 lint 0 error。

## 2026-12-08（闲鱼商品 ↔ 资产关联：卖的就是资产）

- 口径：主人拍板「闲鱼商品就是资产的延伸，卖的就是资产」，按「商品 ↔ 资产」关联登记，不另建商品主数据 / 商品 CRUD。见 ADR-097。
- 迁移 `0040_listing_asset_links.sql`：新建 `listing_asset_links`（`xianyu_item_id` 主键、`owner_sub`、`xianyu_item_title`、`asset_object_id → objects.id`、`note`、时间）；`revenue_entries` 只增 `xianyu_item_id` 与索引。只增不删、不写死数据。
- 服务：`src/modules/delivery/logic/listing-asset-service.ts`。商品列表 = 本机工具在售（只读 `GET /api/v1/items`，3 秒超时）∪ 订单里出现过的商品 ∪ 已关联记录；在售读不到时明确降级。关联幂等 upsert、可改挂；解除只清空资产列，不删商品记录。订单按 `xianyu_item_id` 归到资产；历史订单只在标题完全一致且唯一时匹配，否则保持未关联。
- 订单同步：新订单写入 `revenue_entries.xianyu_item_id`，并自动登记商品为未关联。未改金额、日期、订单号与收入口径。
- 接口：`GET/POST /api/admin/listing-assets`（`system:read` / `settings:write`），支持 link / unlink / register（手动登记商品 ID + 标题）；资产选择复用 `/api/objects`。
- 页面：`/admin/delivery` 新增「商品 ↔ 资产」区与目录锚点；「订单归因」增加「按资产」表。首页入口、交付流程与其他功能不变。
- 真实库（只读）：`revenue_entries` 0 条、`commerce_listings` 1 条 `skipped`，订单侧可关联商品 0；本机 9000 端口存活但 `XIANYU_BRIDGE_TOKEN` 失效（`/api/v1/items` 401），在售列表读不到，当前真实可关联商品总数为 0。迁移 0039/0040 已于 2026-12-08 按既有路径应用到真实库（先 `VACUUM INTO` 备份），`__drizzle_migrations=41`。
- 测试：新增 `tests/modules/listing-assets.test.ts` 5 条；全量 130 文件 / 1470 通过 / 5 跳过。迁移计数断言从 40 更新到 41。

## 2026-12-09（数据反馈与内容迭代 v1：模板归属 + 分桶门槛 + 每周建议）

- 模板归属：`media_copies.structure_template_ids` 记录生成文案时实际注入的结构模板 id；结构关闭或无 active 模板时为 `[]`。见 ADR-096。
- 归因：新增 `src/modules/media/logic/feedback-service.ts`，读近 90 天已发布作品与 `media_metrics`，按小红书 / 抖音 / 公众号分开，按模板、标题长度、正文长度、话题数、配图数、发布时段分桶；同作品取最新累计快照，不按天相加。
- 门槛：单桶 ≥3 条且平台观测期 ≥7 天才下结论；不足写「样本不足，不下结论」，不调用模型。达到门槛才让现有模型给 ≤5 条建议，带置信度与依据样本数；模型不可用只出统计表。
- 落表与调度：迁移 `0039_feedback_loop.sql` 新增 `feedback_analysis_runs` / `feedback_insights`，`media_settings` 新增每周开关、星期与时间（默认周一 06:30）。同一天只保留一份结果；运营循环每周窗口跑一次。
- 展示：`/admin/media` 新增「数据反馈」区与目录锚点，含统计表、建议、样本提示、上次分析时间与「立即分析」。只给人看，不改模板、评分与发布流程。
- 真实数据（2026-12-08 库副本）：样本 2 条（小红书 1 / 抖音 1 / 公众号 0），0 个平台达标，状态 `insufficient`，未生成建议、未写假数字。
- 测试：新增 `tests/modules/media-feedback.test.ts` 10 条；全量 132 文件 / 1470 条（1465 通过 / 5 跳过），typecheck / lint 0 error / build / 主题 / 对比度全过。证据 `docs/reviews/2026-12-09-feedback-loop.md`。

## 2026-12-09（ego 采集不依赖系统代理：探活 + 本机直连中继）

- 背景：本机代理客户端没开时，ego lite 报 `ERR_PROXY_CONNECTION_FAILED`，作品数据 / 雷达 / 结构样本 / 模型用量整轮落空；自动化不能开关主人的系统代理。
- 机制：ego lite 0.6.4.31 没有代理开关（CLI / daemon / UI / `profiles()` 均无，CDP 没有 `Network.setProxyOverride`）。桥接每次调 ego 前只读 WinINET 代理并 TCP 探活；系统代理是本机回环且端口没监听时，临时在同一端口起纯转发中继（HTTP CONNECT / 绝对 URI / SOCKS5），ego 跑完立即关闭；不改系统代理、不重启浏览器、不做 TLS 中间人。
- 记录与降级：桥接结果新增 `proxy: system | direct | none | unavailable | unknown`。代理不可用又兜底不了时不启动 ego，直接返回 `proxy: unavailable`；只读采集按 `skipped` 处理并保留当天额度，不写假数据。
- 验证（2026-12-09 本机）：系统代理实际未监听时，抖音作品数据真实采集成功（播放 7、点赞 / 评论 / 分享 / 收藏 0），`proxy: direct`；同端口可连时再跑一次，`proxy: system` 且结果不变。中继到 `www.baidu.com:443` 的 HTTPS 请求返回 200。
- 测试：新增 `tests/modules/ego-proxy.test.ts` 19 条；全量 128 文件 / 1455 通过 / 5 跳过，typecheck / lint 0 error / build / 主题 / 对比度全过。
- 文档：`docs/03_DECISIONS.md` ADR-095、`docs/modules/media.md`、`HANDOFF_PROMPT.md`、`plan.md`；证据 `docs/reviews/2026-12-09-ego-proxy.md`。

## 2026-12-09（作品数据采集扩到抖音：只读创作中心内容管理列表）

- 采集范围：小红书维持原规则；新增抖音 `platform=douyin` + `status=published`，**不要求 `external_url`**。两个平台每轮各最多 5 条，每作品每天一次、跳过 30 分钟后可重试、每天 3 次、同日单行 upsert 的规则不变。见 ADR-094。
- 桥接：`POST /metrics/collect` 按 `platform` 分支。抖音工单带 `{id,title}`，在 `media-publish` Space 打开 `https://creator.douyin.com/creator-micro/content/manage`，按 ADR-085 接管空闲空间，只读列表并滚动加载；不点开详情、不点赞 / 评论 / 关注、不改设置。
- 解析与匹配：新增 `src/modules/media/logic/douyin-metrics.ts`。计数支持千分位与 `万` / `亿` / `w`；列表标题按「完全相同或以库内标题开头且边界是标点 / 空白 / 话题符号」匹配；0 命中、多条同名、一行对多作品、五项全空都 `skipped` 并写原因，不猜、不写全 0 假数据。
- 写库：抖音数据写同一 `media_metrics`，`source=auto`，`note` 带「抖音创作中心」；列表未显示的字段写 0 并注明。迁移 `0038_douyin_metrics.sql` 重建 `media_metric_collect_runs`，平台 CHECK 扩到 `('xiaohongshu','douyin')`，旧记录原样保留。
- 展示：`/admin/media` 作品数据表沿用平台列；自动采集记录逐条加平台名，说明文字覆盖抖音。
- 真实一轮（2026-12-08 本机）：库内已发布抖音作品「应届生转行简历初筛通过法」匹配成功，播放 7、点赞 0、评论 0、分享 0、收藏 0，发布日期 2026-12-08，已写入 `media_metrics`。抓取期间系统代理未监听，临时关闭代理，结束后已恢复。截图 `docs/reviews/assets/2026-12-09-douyin-metrics/creator-manage.png`。
- 测试：新增 `tests/modules/douyin-metrics.test.ts` 与 `tests/server/douyin-metrics-migration.test.ts`，扩展 `media-metrics-auto` 与桥接脚本用例；全量 130 文件 / 1441 条（1436 通过 / 5 跳过），typecheck / lint 0 error / build / 主题 / 对比度全过。证据 `docs/reviews/2026-12-09-douyin-metrics.md`。

## 2026-12-09（DeepSeek 模型费用自动归集：余额 + 每日用量）

- 新增 `model-cost` 模块与迁移 `0037_model_cost.sql`：`model_cost_snapshots`（每个本地日期一行，owner + provider + date 唯一）、`model_cost_sync_runs`（每次采集的余额 / 用量状态与原因）、`model_cost_settings`（默认开启、06:00）。同日重复采集 upsert，新值为 null 时保留旧值，来源合并为 `api+page`。见 ADR-093。
- 余额：用现有 `llm` 设置里加密保存的 DeepSeek Key 调 `GET https://api.deepseek.com/user/balance`，元字符串换算成「分」；只接受 DeepSeek 配置，不拿别的供应商 Key 调用。真实账号返回 CNY 余额 **¥13.80**，已入库。
- 每日用量：桥接新增 `POST /model-cost/usage`，在 `media-publish` Space 只读打开 `https://platform.deepseek.com/usage`，返回表格行 / 文本行交服务端解析；选择器集中在 `logic/usage-page.ts`，改版或需要登录记 `skipped`。本次真实调用因 ego 浏览器 `ERR_PROXY_CONNECTION_FAILED` 记 `skipped`，未写假数。
- 调度：运营循环默认本地 06:00 后每天一轮，整轮 skipped 释放当天额度、失败保留；结果写 `status.json` 的 `modelCost`。页面可开关、改小时、手动采集一次。
- 展示：`/admin/delivery` 新增「模型成本」区（锚点 `delivery-model-cost`，进页内目录），显示当前余额、本月合计、最后更新时间与来源、最近 7 天费用 / token、上次采集原因；**不进入收入看板，也不自动写经营开支**。
- 接口：`GET/POST /api/admin/model-cost/settings`、`POST /api/admin/model-cost/sync`；权限沿用 `system:read` / `settings:write`。
- 测试：新增 `tests/modules/model-cost.test.ts` 12 条；更新桥接脚本、平台模块清单与迁移条数断言。四项闸门与主题 / 对比度全绿（typecheck、lint 0 error、build、125 文件 / 1418 条通过）。
- 文档：`docs/03_DECISIONS.md` ADR-093、`docs/modules/model-cost.md`、`docs/modules/delivery.md`、`docs/06_API.md` 7.16、`plan.md`、`HANDOFF_PROMPT.md`；证据 `docs/reviews/2026-12-09-model-cost.md`。

## 2026-12-09（第一列新增「运营」入口，四项运营页配齐页内目录）

- 一级图标栏在「系统」之后新增管理员入口「运营」（`NavKey = operations`，喇叭图标）；首页左侧仍只显示工作台 / 检索 / 图谱 / 系统四项，通过新增的 `homeNavItemsFor` 过滤。
- 四个运营页共用 `OperationsDirectory` 作第二列：需求主题、生成知识包、交付与经营、自媒体运营；`AdminDirectory` 移除原「运营」分组，只留概览 / 分类与标签 / 账号 / 运维。系统 / 运营的路径判定收敛为 `ADMIN_OPERATIONS` 与 `isAdminOperationsPath`，权限拒绝页也按同一路径显示。
- `/admin/demand-topics` 补页内目录「收集状态 / 自己补一条（只读账号不显示）/ 选题雷达 / 需求队列」；`/admin/generated-packs` 补「已通过题目 / 怎么用 / 生成物列表」。锚点、平滑滚动与当前区块高亮沿用 ADR-088；窄屏目录条在支持时使用毛玻璃，不支持回落实底；页面滚到底时高亮最后一个区块，末项不再永远点不亮。
- 不改四个页面的数据表、查询、权限判断、发布 / 采集 / 审核逻辑与收入口径；收入看板仍只从菜单移除。见 ADR-092。
- mock 身份 + 临时库实跑：图标栏顺序为工作台 / 检索 / 图谱 / 系统 / 运营，四页第三列目录可见，锚点可跳转；截图 `docs/reviews/assets/2026-12-09-nav-ops/`。四项闸门全过。

## 2026-12-08（内容结构模板库 v1：公开样本拆结构，按平台注入文案生成）

- 新增 `structure` 模块与迁移 `0036_structure_templates.sql`：`structure_templates` / `structure_samples` / `structure_runs`，平台与状态用 CHECK，指纹 `(owner_sub, fingerprint)` 唯一；真实库升级前自动备份，旧数据不动。见 ADR-091。
- 采集：小红书 / 抖音 / B站复用选题雷达的公开搜索页与关键词轮换，按列表点赞 / 播放阈值取每源 ≤3 条；公众号走粘贴公开文章链接或 Bing `site:mp.weixin.qq.com <词>`。同源 60 秒、每天 3 轮，跳过不耗额度；不登录微信后台、不抓私域、不绕验证码。
- 拆解：桥接在页面内把 DOM 收敛成结构统计（标题层级 / 段落数与长度 / 短段比例 / 图片数量与首中尾位置 / 清单 / 开头结尾类型），只返回统计，不存正文、不下图、不存作者。
- 模板：每平台把待归纳样本交给现有模型，最多生成 3 条 `draft` 模板；运营页可改名、启用 / 停用，只有 `active` 参与生成。公众号 / 抖音把骨架作为「组织要求」注入 prompt，小红书只在有 active 模板时结构化改写；没有模板时路径与原来一致。
- 页面：`/admin/media` 新增「结构模板」区（锚点 `media-structures`，进页内目录），不新增首页入口；含开关 / 阈值、立即采集、粘贴公众号链接、最近采集记录、样本表与模板表。
- 真实一轮（2026-12-08，owner `gdv8t04dw4ca`）：小红书 3 条、公众号 3 条、B站 3 条写入样本并生成 3 条/平台草稿模板；激活公众号「通知式短段密集排版」与小红书「简历干货图集短句模板」。抖音搜索页未读到公开条目，如实记 `skipped`。B站视频页只有简介，结构统计偏少，未补造。
- 测试：新增 `structure-features`（7）、`structure-samples`（6）、`structure-collect`（6）、`structure-copy-injection`（3）、`structure-migration`（1），加桥接脚本用例更新，共 24 项通过；四项闸门全过。证据 `docs/reviews/2026-12-09-structure-templates.md`，截图在 `docs/reviews/assets/`。
- 文档：`docs/03_DECISIONS.md` ADR-091、`docs/modules/structure.md`、`docs/06_API.md` 7.15、`plan.md`、`HANDOFF_PROMPT.md`。

## 2026-12-08（公众号页面填写：修封面「确认」超时，按真实弹窗状态走）

- 现象：「选资产直接发布」真实提交时，公众号桥接卡在封面，`waitForSelector('role=button[name="确认"]')` 15 秒超时，文案记 `failed`、未点发表、未写假链接。
- 真实页面检查：图片库未选中图片时「下一步」是 `disabled`，旧代码选图后立即点，点击落在 disabled 按钮上，弹窗停在第一步；裁剪页的「确认」要等裁剪图加载后才可见。图片项查找也没限定在当前可见弹窗里。
- 修 `scripts/media-bridge.mts`：图片库项 / 标题 / 按钮 / 上传 input 只在可见的「选择图片」弹窗内取；选图后等 `selected` 与「下一步」可用再点；裁剪页 15 秒短轮询找可见、可用的 `确认 / 完成 / 确定` 并用坐标点击；封面任一步失败只记 `coverDone=false`，关闭残留弹窗后继续填正文 / 合集，最终返回 `manual` 并写明封面未设置。合集确认复用同一判定；`发表 / 发布` 显式排除。
- 新增 `src/modules/media/logic/wechat-page-selectors.ts`：确认键与图片标题匹配纯函数、`wechatPageHelperSource()` 把同一份源码注入 ego lite 脚本；新增 `tests/modules/wechat-page-selectors.test.ts` 10 条。
- 真实验证：用失败前的同一份已确认文案（2 张正文图 + 封面 + 合集「简历与求职」）跑桥接，返回 `ok:true / manual:true / externalUrl:null`；编辑页标题、1061 字正文、2 张 mmbiz 图、封面预览、合集与可点的「发表」都在，**未点发表**，产物留在编辑器。截图 `docs/reviews/assets/2026-12-08-wechat-page/`，证据 `docs/reviews/2026-12-08-wechat-selector.md`。
- 文档：`docs/03_DECISIONS.md` ADR-090、`docs/modules/media.md`、`plan.md`、`HANDOFF_PROMPT.md`。四项闸门全过。

## 2026-12-08（选资产直接发布：多平台同时发，可立即或排期）

- `/admin/media` 顶部新增「选资产发布」区（锚点 `media-asset-publish`，已进页内目录）：可按关键字 / 内外库筛选并勾选多条资产，选小红书 / 公众号 / 抖音图文，选择立即发或排期；下方「最近提交」直接读 `media_copies` 的资产来源记录（资产、平台、状态、链接），不另建提交表。
- 新增 `src/modules/media/logic/asset-publish.ts` 适配层：每条资产用现有 `createEpisode({ sourceKind: "asset" })` 建一期，再走 `prepareCopies`；立即发走 `publishEpisode`（沿用 auto / manual、每平台每日上限、缺图与桥接失败降级），排期只写现有 `publishAt` 并转 `queued` / `scheduled`，到点仍由 `dispatchDueEpisodes`。多选 = 多条各发一篇，不合并；单条失败只记该条，不影响其它资产。
- 新增 `GET/POST /api/admin/media/asset-publish`：GET 查本人内外库资产（`?q=`、`?library=`），POST 批量提交（一次最多 20 条）。权限沿用 `system:read` / `settings:write`。没有新表、新迁移、新发布器或新调度器；公众号仍停在发表前。
- 测试：新增 `tests/modules/media-asset-publish.test.ts` 9 条，覆盖资产→一期适配、多资产批量多平台、排期分支、桥接失败、无桥接降级 manual、公众号停在发表前、单条失败隔离、输入校验、内外库筛选与最近提交。四项闸门全过。
- 文档：`docs/modules/media.md`、`docs/06_API.md` 7.13、`docs/03_DECISIONS.md` ADR-089、`plan.md`、`HANDOFF_PROMPT.md`；证据 `docs/reviews/2026-12-08-asset-publish.md`。

## 2026-12-08（交付与经营 / 自媒体运营页加页内目录与分区）

- `AdminPageShell` 增加可选 `toc` 参数，新增客户端 `src/components/admin-toc.tsx`：锚点、平滑滚动、当前区块高亮、写回 `#id`；监听 `.detail-scroll`，尊重减少动态效果设置。不传 `toc` 的后台页面版式不变。视口 ≥1400px 目录常驻右侧 176px，窄屏变成顶部 sticky 横向条；`scroll-margin-top` 避开目录条。见 ADR-088。
- `/admin/delivery` 重排为「本月概览（含本月目标）/ 销售渠道 / 交付方式 / 订单归因 / 经营开支 / 本月每日」；订单归因的最近订单表和本月每日明细收进 `<details>`。
- `/admin/media` 重排为「今日概览 / 运行状态 / 内容与发布（待发表 + 起一期 + 内容期）/ 作品数据 / 线索与需求 / 运营规则（规则 + 评论读取 + 自动装配记录）/ 平台」；每期多平台文案表可折叠，已发布期默认收起。操作表单跟随它作用的区块。
- 只改页面呈现与页内导航：未改数据表、迁移、查询、评分、收入口径、发布 / 采集 / 审核逻辑、权限判断与首页入口。四项闸门全过；证据 `docs/reviews/2026-12-08-admin-delivery-media.md`。

## 2026-12-08（生成知识包草稿过滤流程 / 系统标签）

- 生成知识包路径不再把「批量导入」这类导入流程标签写进草稿：`pack-draft.ts` 维护一份流程 / 系统标签排除清单（默认 `["批量导入"]`），`tagging-service.ts` 在返回最终标签前按归一化过滤，只影响写进对象的标签，不删词表、不改批量导入本身。
- 分类 prompt 追加「不要用导入方式、系统、流程类词作标签」，并提示用内容主题词；只有生成知识包路径传这条额外规则，批量导入提示词不变。
- 补测试：模型返回 `["批量导入", "复盘"]` 时草稿只写「复盘」，并断言分类 prompt 含上述规则。
- 文档：`docs/03_DECISIONS.md` ADR-087 第 4 条、`docs/modules/studio.md`；四项闸门全过。

## 2026-12-08（生成知识包自动进外库草稿，带 AI 大类 / 标签）

- 生成知识包成功后自动建一条外库作品草稿：`type=work / library=external / status=draft / source=ai_extracted / origin=self`，`source_type` 对作品恒为 NULL；不打分、不自动进内库，`draft → finished → published → practiced` 流水线原样可用。
- 新增可复用分类打标服务 `src/server/services/tagging-service.ts`（`classifyAndTag`）：批量导入的分类阶段改调它，行为不变；生成知识包也调用它，但只复用现有分类与标签，不新建词条。
- 大类由 AI 从现有 `categories` 选（不新建）；小类按仓库惯例体现为 AI 选的主题标签（多选），未知标签丢弃并记日志。分类模型不可用 / 置信度 < 0.7 时草稿照常创建：分类「未分类」、标签空、写 `console.warn`。
- 迁移 `0035_pack_object.sql`：`generated_packs` 增加 `object_id`；生成详情页显示「打开草稿」。人工「存进知识库」（`pack_asset_links` + 外库资产）不变。
- 新增测试覆盖草稿创建、分类 / 标签写入、未知标签不新建、低置信度与模型异常降级、星系查询取到分类标签；更新生成与自动装配的既有断言。
- 真实生成：题目「应届生和转行的人，简历怎么过初筛」→ pack `01M9A58S45Y3MWD6NS6MSCJWSJ`、草稿 `01M9A58ST8KWFNPRSY0XH05QCM`，分类「知识库」、标签「学习方法 / 批量导入 / 经验分享」；截图 2 张。
- 文档：`docs/modules/studio.md`、`docs/06_API.md` 7.12、`docs/03_DECISIONS.md` ADR-087、`plan.md`、`HANDOFF_PROMPT.md`；证据 `docs/reviews/2026-12-08-pack-external.md`。

## 2026-12-08（后台「运营」分组 + 需求主题页三区重排 + 已通过区迁到生成知识包页）

- 后台目录新增「运营」分组：需求主题、生成知识包、交付与经营、自媒体运营移到该组；系统状态、大模型、审计日志留在「运维」。收入看板只从菜单移除，`/admin/revenue` 页面与接口保留，直接访问仍可用。
- `/admin/demand-topics` 重排为「收集状态 / 自己补一条 / 选题雷达」三区，长说明收进可展开的 `<details>`，三区之间加间距；下方保留需求队列。状态筛选改为客户端 `GET /api/admin/demand-topics?status=` 局部刷新，去掉「查看」按钮，`history.replaceState` 保留 `?status=` 可分享状态，不整页重载、不跳回顶部。雷达候选标题改为 `target="_blank"`，保留 `rel="noreferrer"`。
- 「已通过（N）」列表连同每行「生成知识包」按钮整体迁到 `/admin/generated-packs` 顶部；下方原生成物列表不变，形成「上面选题目 / 生成，下面看生成物」。需求主题页此后以待审核题目与雷达候选为主。
- 未改数据表、评分、收入口径与首页入口；没有新增迁移。
- 文档：`docs/modules/admin.md`、`docs/modules/demand.md`、`docs/modules/studio.md`、`HANDOFF_PROMPT.md`、`plan.md`；证据 `docs/reviews/2026-12-08-admin-nav-demand.md`。

## 2026-12-08（抖音图文首次真实发布：修生成脚本的 module 语法与成功判定）

- 现象：`publishEpisode(..., { mode: "auto" })` 发抖音图文，桥接返回 `ego lite 没有返回结果（exit 1）：SyntaxError: Illegal return statement`。根因是 `DOUYIN_SCRIPT` 生成的 `.mjs` 被 ego lite 当 ES module 加载，脚本顶层却写了 `return finish(...)`，module 顶层不允许 `return`；抖音分支此前从未真实跑过，所以一直没暴露。
- 修 `scripts/media-bridge.mts`：`DOUYIN_SCRIPT` 的 9 处顶层 `return finish(...)` 改成 `await finish(...)`；抖音与小红书的 4 处 `task.finish({ keep: true })` 改成合法的 `{ keep: "all" }`；两处生成脚本不再调用宿主侧的 `absolute()`，图片路径在生成时转成绝对路径（ego lite 运行时只注入 TaskSpace 助手，没有这个函数）；`finish` 与抖音 catch 在 `process.exit` 前留 200ms，避免 stdout 走管道时丢掉最后一行结果。
- 成功判定：抖音点发布后会跳到 `/content/manage`，成功 toast 一闪而过。改为「跳到内容管理且列表出现本标题」也算成功，避免把真实发布记成 `failed`。
- 回归测试：新增 `scripts/media-bridge.mts --dump-scripts`，把小红书 / 抖音 / 公众号页面 / 评论 / 指标 / 雷达六类生成脚本文本输出；`tests/scripts/media-bridge-scripts.test.ts` 逐个落地成 `.mjs` 跑 `node --check`，并断言没有顶层 `return finish`、没有 `keep: true`、没有宿主侧 `absolute()`。
- 真实发布：episode `01M95BNJCGDTFNE03SRH5XDD9G` 的抖音 copy `01M99J1K2ZZYBR2947P79S6D6J`（3 张图、标题「应届生转行简历初筛通过法」、5 个话题）已发出；创作者中心「作品 (20)」首条可见，发布日期 2026-12-08 09:12，状态「审核中」。平台列表不暴露公开链接，`external_url` 记 `null`；DB 已按平台事实补登记为 `published` 并写审计。
- 文档：`docs/modules/media.md` 抖音段、`HANDOFF_PROMPT.md` 已知坑；证据 `docs/reviews/2026-12-08-douyin-u4.md`（含截图）。

## 2026-12-08（选题雷达：落库前过滤搜索页 UI 噪声 URL）

- 真实一轮里混进 2 条非条目页候选（小红书「大家都在搜」指向 `https://www.xiaohongshu.com/`，抖音一条指向 `https://www.douyin.com/`）。新增 `src/modules/radar/logic/url-policy.ts`，按平台只放行条目页：
  - 小红书 `^/explore/<id>` 或 `^/discovery/item/<id>`；
  - 抖音 `^/video/<id>` 或 `^/note/<id>`；
  - B站 `^/video/BV…` 或 `^/cheese/play/…`；
  - 公众号 / 视频号没有采集入口，任何 URL 都不收。
- `insertRadarCandidates` 在落库前调用 `isRadarItemUrl`；不匹配的条目不写候选，返回并记录 `filtered` 数。关键词轮换、限速与跳过不耗额度逻辑不变；`ok` 轮即使条目全被过滤仍会前进关键词。
- 新增迁移 `0034_radar_filtered.sql`：`radar_collect_runs.filtered`（默认 0）；页面「最近采集」列改为「读到 / 过滤 / 新增 / 重复」，审计 `radar.collect` 也带 `filtered`。
- 测试：`tests/modules/radar.test.ts` 新增 2 条——噪声 URL 被过滤并计数（读到 3 / 过滤 1 / 新增 2）、三平台条目页规则表；`tests/server/radar-migration.test.ts` 增加 `filtered` 列断言；迁移数断言 34 → 35。真实抓取不在测试里跑。
- 文档：`docs/modules/radar.md` 边界 / 数据 / 失败降级；`docs/06_API.md` 7.14 运行记录字段；`plan.md` v1.1 条目补一句。

## 2026-12-08（选题雷达 v1.1：按领域关键词搜索，每源每轮一个词）

- 新增 ADR-086：雷达从「只读首页 feed」扩展为按领域关键词搜索，优先抓简历 / 求职 / 转行 / 面试 / 应届相关选题；其余边界不变——只读公开页、限速、可一键关、不搬正文、不存身份。
- 新增迁移 `0033_radar_keywords.sql`：`radar_settings` 增加 `keywords`（JSON 数组，默认五个领域词），只加列、不重建表；已有行保留并拿到默认词。轮换索引存通用 `settings` 表的 `radar:keyword_index:<platform>`，不新增表。
- `src/modules/radar/logic/adapters.ts`：每个来源增加 `search` 配置（URL 模板 + 选择器 + 条数上限）。小红书 `search_result?keyword=`、B站 `search.bilibili.com/all?keyword=`、抖音 `douyin.com/search/<kw>`；公众号 / 视频号仍无公开搜索入口。关键词留空时退回 v1 的 feed。
- `src/modules/radar/logic/keywords.ts`：关键词解析（数组或逗号 / 空格分隔、去重、限长、最多 20 个）、默认值、按 `index % 长度` 取值、成功读到一页后索引 +1。`settings.ts` / `collect.ts` 接入；`skipped` 不前进关键词，登录恢复后从同一个词继续。
- 搜索候选在 `signals` 写 `信号源=搜索:<词>`；指纹仍只按标题，跨关键词重复标题只计 `duplicates`。限速不变：每源每轮 1 页、同源 ≥30 秒、每天每源 ≤3 轮；`skipped` 轮不消耗额度（ADR-085 不回退）。
- 桥接 `scripts/media-bridge.mts` 的 `POST /radar/collect` 接受可选 `keyword`，按 `resolveRadarTarget` 构造搜索 URL；只改入口与选择器，不点翻页、不进正文。`--check` / `/health` 的 `radarSources` 增加 `search` 标记。
- 审核区 `/admin/demand-topics` 增加关键词编辑（逗号 / 空格分隔，留空回退 feed）与当前关键词展示；不新增首页入口、不改审核与装配链路。
- 测试：`tests/modules/radar.test.ts` 新增 6 条（关键词默认值与解析、轮换顺序、四源搜索 URL、空词回退 feed、命中词信号与指纹去重、搜索 skipped 不前进且不耗额度）；`tests/server/radar-migration.test.ts` 增加 `keywords` 列与默认值断言。真实抓取不在测试里跑。
- 文档：`docs/modules/radar.md`、`docs/06_API.md` 7.14、`docs/03_DECISIONS.md` ADR-086、`HANDOFF_PROMPT.md`、`plan.md`；证据 `docs/reviews/2026-12-08-radar-v11.md`。



- 新增 ADR-085：ego lite 的 `task.finish()` 后 `media-publish` Space 回到 `user`（空闲）不是「主人正在用」；桥接必须 `claimTaskSpace` 接管，否则每次自动运行结束都会锁死下一次自动运行。被跳过的一轮也不再消耗当天额度。
- `scripts/media-bridge.mts` 六处 ownership 分支统一：无 Space → `taskSpace(SPACE)`；`agent` → `taskSpace(entry.id)`；`agentDelegatedToUser` → `takeOverTaskSpace(entry.id)`（保留公众号 / 小红书编辑区忙保护）；`user` → `claimTaskSpace(entry.id)` 接管后继续；未知值才跳过并写明实际 ownership。分支判定与脚本片段抽到 `src/modules/media/logic/space-ownership.ts`，六处共用，新增单测覆盖 user → claim。
- 作品数据（ADR-084 修订）：整轮 `skipped` 时 `releaseMetricsRun`，不占 `metrics:last_run`；`eligibleWorks()` 只把 `status != 'skipped'` 的行视为「今天已尝试」，skipped 行保留作历史；同一作品 skipped 后至少隔 30 分钟再试，每天最多尝试 3 次（含 skipped）。解决「今天 15:24 / 21:21 两次跳过后唯一一条小红书作品当天再也采不到」。
- 选题雷达（ADR-083 修订）：每日 ≤3 轮只统计 `ok` / `failed`；整轮没有真正尝试（且不是已达上限 / 只有无公开入口来源）时释放 `radar:last_run`，当天后续循环可重试；同源 30 秒间隔从最近一次真正尝试算起，限速跳过本身不计入冷却。
- 评论读取（ADR-074 修订）：`ranToday` 只把 `ok` 当作「今天已经读过」；failed / skipped 统一退避 30 分钟后可再试，不再因为一次 skipped 停摆整天。
- 测试：新增 `tests/modules/media-space-ownership.test.ts` 6 条；`media-metrics-auto` 增加 skipped 不计当天已尝试、30 分钟冷却、每天 3 次上限、整轮 skipped 释放 last_run 4 条；`radar` 增加 skipped 不耗 3 轮额度与整轮 skipped 释放调度标记 2 条；`media-comments` 增加 skipped 只退避 30 分钟、当天可重试 1 条。真实抓取 / 发布不在测试里跑。
- 文档：`docs/modules/media.md`、`docs/modules/radar.md`、`docs/03_DECISIONS.md` ADR-085、`HANDOFF_PROMPT.md`、`plan.md`；证据 `docs/reviews/2026-12-07-bridge-claim.md`。改完需重启桥接与运营循环才生效。

## 2026-12-07（作品数据自动采集 v1：只读自己已发布的小红书作品公开页）

- 新增 ADR-084：主人要求作品数据不再人工登记，用 ego lite 定时读取自己已发布作品的公开页，写进现有 `media_metrics`，人工补录保留为兜底；先只做小红书。只读自己作品、不采集他人、不绕过验证码、不写假数据。
- 新增迁移 `0032_metrics_auto.sql`：`media_metrics` 增加 `collects`（收藏数）与 `source`（`manual` / `auto`）；`media_settings` 增加 `metrics_auto_enabled`（默认 `1`）；新表 `media_metric_collect_runs` 记录每个作品每天的采集尝试（成功 / 跳过 / 失败与原因）。
- 新增 `src/modules/media/logic/metrics-auto.ts`：候选只取本人已发布、有公开链接的小红书作品；每次最多 5 个，按最久没读排序，每个作品每天最多试一次；当天已有数据（人工或自动）不覆盖；同表同字段写入，唯一键仍是作品 + 日期。开关关闭、桥接 / 登录不可用、页面改版都不写假数据。
- 指标映射：点赞 → `likes`，收藏 → `collects`，评论 → `comments`；浏览能读就读，读不到桥接返回 `null`、库内记 0 并在 `note` 写「浏览未公开」；分享 / 涨粉公开页不提供，记 0。
- 桥接 `scripts/media-bridge.mts` 新增 `POST /metrics/collect`：只接受 1–5 条小红书公开笔记链接，复用 `media-publish` Space 从自己的主页点开笔记，只滚动与读取点赞 / 收藏 / 评论数；不点赞、不收藏、不评论、不关注。`--check` / `/health` 增加 `metricsReadOnly` / `metricsMaxWorks`。
- 调度与开关：运营循环每天固定窗口（默认 `05:20` 后，`METRICS_COLLECT_HOUR` 可改）跑一轮，`status.json` 增加 `metricsAutoEnabled` 与 `metricsCollect`；`/admin/media` 的「运营规则」可开关，页面列出最近采集记录。
- 页面：作品数据表增加「收藏」与「来源」列，手动登记表单增加收藏字段；自动采集失败 / 跳过可在「作品数据自动采集」区看到原因。
- 新增 `tests/modules/media-metrics-auto.test.ts` 11 条与 `tests/server/metrics-migration.test.ts`；`tests/server/import-migration.test.ts` 迁移数更新为 33。
- 文档：`docs/modules/media.md`、`docs/06_API.md` 7.13、`HANDOFF_PROMPT.md`、`plan.md`、`docs/22_TODO.md` P0-3；证据见 `docs/reviews/2026-12-07-metrics-auto.md`。真实抓取未在本轮执行，需要主人保持小红书登录态后跑一轮验证。

## 2026-12-07（选题雷达 v1：只读公开列表 / 热点页，候选进待审核需求）

- 新增 ADR-083：允许 ego lite 只读抓公开页面做选题雷达；只存标题、公开链接、列表信号与 ≤120 字摘要，不搬正文、不下图、不存作者账号；限速为每源每轮 1 次列表页、同源间隔 ≥30 秒、每源每天 ≤3 轮；登录缺失或页面异常一律 `skipped` 并记原因；总开关可一键关。
- 新增迁移 `0031_radar.sql`：`radar_settings`（总开关 + 每源开关，默认全开）、`radar_candidates`（标题 / URL / 信号 JSON / ≤120 字摘要 / 指纹 / 首见时间 / 状态 / promoted_topic_id / 批次；`(owner_sub, fingerprint)` 唯一）、`radar_collect_runs`；重建 `demand_topics` 扩展渠道 CHECK 为 `manual / douyin / x / lead / xiaohongshu / wechat_mp / bilibili / wechat_channels`，原有行与索引保留。
- 新增 `src/modules/radar/`：来源适配器集中在 `logic/adapters.ts`（选择器、入口、可访问性）；指纹与需求指纹同口径（NFKC、小写、去空白与标点）；摘要截到 120 字并去身份；采集服务按同源 30 秒间隔与每天 3 轮限速；页面异常、登录缺失、桥接不可用都记 `skipped`，桥接抛错记 `failed`，不报 500。
- 桥接 `scripts/media-bridge.mts` 新增 `POST /radar/collect`：只接受平台名，不接受任意 URL；复用 `media-publish` Space 打开公开列表 / 热点页，只滚动首屏、读取标题 / 链接 / 列表信号，不点任何按钮、不翻页、不进主页。`--check` / `/health` 增加 `radarSources`。
- 来源可访问性：小红书公开发现页、抖音公开热点页、B站公开热门页尝试采集；公众号与视频号没有公开的列表 / 热点 / 搜索页，适配器登记但固定 `skipped` 并写明原因，不读登录后台。真实抓取需要对应平台在 `media-publish` Space 的登录态。
- 调度与开关：总开关与每源开关默认开启；运营循环每天固定窗口（默认 04:40 后，`RADAR_COLLECT_HOUR` 可改小时）调用 `runRadarCollectTick`，每轮每源只抓 1 次；关闭后不抓、不写候选。
- 审核入口：`/admin/demand-topics` 新增「选题雷达」区（不新增首页入口），列出待审核候选、支持「通过，生成需求」与「忽略」；通过调用 demand 的 `createRadarDemandTopic` 生成一条 `pending` 需求主题，渠道按平台记录，`source_topic_id = radar:<候选 id>`，候选转 `promoted`；不自动 `approved`、不送自动审核白名单、不自动装配。
- 新增 API：`GET/PATCH /api/admin/radar`、`POST /api/admin/radar/collect`、`POST /api/admin/radar/candidates/{id}`；`core/register.ts` 登记第 9 个模块 `radar`，无首页导航。
- 新增 `tests/modules/radar.test.ts` 12 条（指纹去重、摘要截断、30 秒间隔与每天 3 轮、开关关闭不抓、登录失效 skipped、公众号 / 视频号固定跳过、通过生成 pending 不 approved、忽略不建需求、离奇字段清洗、每日窗口、默认开关）与 `tests/server/radar-migration.test.ts`（旧库重建无损、新渠道可写、未知渠道拒绝、雷达三表存在、重复打开幂等）；`tests/core/platform.test.ts` 与 `tests/server/import-migration.test.ts` 的模块数 / 迁移数同步更新。
- 文档：`docs/modules/radar.md`、`docs/modules/demand.md`、`docs/06_API.md` 7.14、`HANDOFF_PROMPT.md`、`plan.md`；证据见 `docs/reviews/2026-12-07-radar.md`。真实抓取未在本轮执行，需要主人保持小红书 / 抖音登录态后手动点一次「立即采集」验证。



- 新增 ADR-082：抖音从 `planned` 改为可发布的图文平台（不做视频），发布沿用「本机 ego lite 专用 Space + 现有个人账号」的既有边界，失败降级 `manual`、不伪造成功。
- `src/modules/media/logic/platforms.ts`：`douyin` 改为 `contentKind=image-text`、`state=active`、`driver=bridge`；限制按保守值——标题 20 字、正文 1000 字、话题最多 5 个、图片最多 12 张且至少 1 张、封面 3:4。新增 `imageMin` 字段，小红书 / 抖音为 1，公众号为 0。
- 新增 `src/modules/media/logic/douyin-copy.ts`：复用公众号去 AI 味规则的口语化改写，正文 200–500 字，末尾解析 3–5 个话题；模型不可用或输出不合格时退回纯文本。`prepareCopies` 为抖音生成短标题、口语正文和 3–5 个话题；模型少给话题时用同一套确定性抽取补齐，不为凑数造无关标签。
- 配图：`applyVisualsToCopies` 让抖音复用每期 1080×1440 的 3:4 封面、流程图和数据 / 金句卡，封面单独写 `coverPath`。
- 发布前检查：`publishEpisode` 的自动分支把抖音纳入「必须有封面和至少 1 张正文图」，缺图停在 `manual` 并写原因，不调用桥接；到点自动发布与小红书同规则。
- 桥接 `scripts/media-bridge.mts` 新增抖音图文分支：同一个 `media-publish` Space 打开创作中心「发布图文」，上传图片、填短标题 / 口语正文 / 3–5 个话题后点发布。登录态失效、找不到图片入口 / 标题 / 正文编辑框 / 发布按钮、ego lite 无结果都返回 `manual` 并说明原因，不点发布、不写假 URL。`--check` / `/health` 返回 `douyinMode=image-text`；`--login` 同时打开抖音创作中心。
- 页面文案与模块说明：`/admin/media` 描述、`manifest.ts`、`policy.md`、`README.md` 补上抖音图文；视频号仍为 `planned`。
- 新增 `tests/modules/media-douyin.test.ts` 7 条：平台登记与限制、短标题 / 口语正文 / 3–5 话题、超限拒绝、缺图不调桥接、桥接 `manual` 不写假链接、停在 `manual` 后下一轮 tick 不重发、与自动排期串联的假桥接发布。既有默认平台数从 2 改为 3 的断言同步更新。
- `dispatchDueEpisodes` 跳过「未发布文案全部是 `manual`」的期：`manual` 是人工确认位，避免自动模式每 10 分钟重复开浏览器；修好登录 / 桥接后在页面点发布或重新排期。
- 文档：`docs/modules/media.md`、`docs/06_API.md` 7.13、`HANDOFF_PROMPT.md`、`plan.md`、`docs/22_TODO.md` P1-1；证据见 `docs/reviews/2026-12-07-douyin.md`。真实发布未验证，需要主人先在 ego lite 的 `media-publish` Space 扫码登录抖音。


## 2026-12-07（内容自动排期：ready 期自动排到每天 20:00）

- 新增 ADR-081：新一期生成后自动排到每天 20:00（本机时区）；规则默认开启、页面可关可改时间。只排 `publishAt` 为空且状态 `draft` / `ready` 的期，已有排期不覆盖。
- `media_settings` 新增 `auto_schedule_enabled`（默认 `1`）与 `auto_schedule_time`（默认 `20:00`），迁移 `0030_auto_schedule.sql`；时间格式 `HH:mm`（00:00–23:59），API 与迁移层双重校验。
- 新增 `src/modules/media/logic/auto-schedule.ts`：纯函数 `nextScheduleSlot(now, HH:mm, occupiedLocalDates)` 按本机本地日历算下一个可用发布日；当天时间已过取次日；已有任何一期 `publishAt` 落在某本地日期就占位并顺延，因此每天最多排 1 期。
- 排期写入：期 `publishAt` + 状态 `scheduled`，该期 `draft` 文案改 `queued`，审计 `media.episode.auto_schedule`；不直接调桥接，到期仍走既有 `dispatchDueEpisodes` / `publishEpisode`。
- 接入：`runMediaTick` 先自动排期、再调度到期发布，避免 ready 且无 `publishAt` 的期被 auto 立即发走；`runDailyDemandAssembly` 生成一期并 `prepareCopies` 后补排期，失败不否定装配结果、下一轮 tick 兜底。`scripts/ops-loop.mts` 的 `status.json` 增加 `autoScheduleEnabled` / `autoScheduleTime` 与本轮排期数。
- `/admin/media` 的「运营规则」新增「内容自动排期」开关与时间；关闭后行为回到人工设发布时间。
- 新增 `tests/modules/media-auto-schedule.test.ts` 9 条：默认值、非法时间、纯函数当天/次日/跨零点/占用日期顺延、关闭零写入、开启后 `scheduled` + `queued`、每天 1 期、已有 `publishAt` 不覆盖、tick 先排期后发布的联动；`media-demand-assembly` 的断言同步改为装配后自动排期。证据见 `docs/reviews/2026-12-07-auto-schedule.md`。

## 2026-12-07（本机弹窗 + 公众号待发表提醒，自闭环 4 收尾）

- 主人选定通知渠道为本机弹窗。`src/modules/media/logic/ops-health.ts` 新增 `LocalToastNotifier`（实现 `OpsNotifier`）：Windows 上用 `powershell.exe -EncodedCommand` 调 WinRT toast，失败回退托盘气泡；默认启用，`OPS_TOAST_DISABLED=1` 关闭；spawn 同步抛错和子进程 `error` 都吞掉，不影响主 tick，日志不打印通知正文。
- `createOpsNotifiersFromEnv` 默认通知链改为「文件 + 本机弹窗（仅 Windows）」；webhook 仍只在 `OPS_ALERT_WEBHOOK_URL` 合法时追加，配置写坏当作没配。
- 新增 `src/modules/media/logic/pending-publish.ts`：纯函数 `isPendingWechatCopy` 判定公众号文案是否停在发表前（`wechat_mp`、`draft` / `queued` / `manual`、正文非空、无 `externalUrl` 与 `publishedAt`）；`listPendingWechatCopies` 供页面查清单。
- 提醒去重：`data/ops/pending-publish.json` 按本机本地日记录 copyId；每份文案每天最多提醒一次，多篇合并成一条 toast。运营循环每轮调用 `runPendingPublishReminder`，不新增轮询；标记已发布后不再提醒，旧记录保留 14 天。
- `scripts/ops-loop.mts` 把 `pendingPublish` 写进 `status.json`；`ops-status.ts` 解析；`/admin/media` 新增「待发表 N 篇」列表和今天已提醒数。
- 新增 `tests/modules/media-ops-toast.test.ts` 4 条与 `tests/modules/media-pending-publish.test.ts` 6 条；既有保活状态机测试只把通知器装配的平台参数显式设为 linux，避免测试依赖运行机器。
- 证据见 `docs/reviews/2026-12-07-self-loop-4b.md`。

## 2026-12-07（线索按规则自动转待审核需求，自闭环 5b）

- 新增 ADR-080：显式收紧 ADR-074「读取结果不自动转需求」这一条，只允许默认关闭、只做 `pending`、7 天同指纹去重、每天最多 3 条的线索自动转需求；ADR-074 其余边界与原文不变。
- `media_settings` 新增 `lead_auto_demand`（页面 `leadAutoDemand`），默认 `0`；`/admin/media` 的「运营规则」可开可关。关闭时不读候选、不写业务表，行为与以前一致。
- 新增 `src/modules/media/logic/lead-auto-demand.ts`：文本 NFKC + 收敛空白后，去掉空白 / 标点 / 符号的有效字符 ≥ 8 才处理，纯表情、纯链接、过短文本忽略；标题取规范化摘要（最多 80 字），不存评论者身份。
- 指纹复用 `topic-fingerprint.ts` 的 `NFKC + 小写 + 去空白与标点`；近 7 天内同指纹需求主题（任何状态，含人工创建）就跳过。每天最多自动创建 3 条（本机本地日历），重复与超限写 `media_lead_demand_runs.skipped` 与原因。
- 来源可回溯：`demand_topics.channel` 增加 `lead`，`source_topic_id = lead:<leadId>`；线索行回填 `demand_topic_id` 并转 `converted`；审计 `media.lead.auto_demand`。迁移 `0029` 同时新增运行记录表并重建 `demand_topics` 的渠道约束。
- 接入点：`importLeads`（粘贴导入）、`collectOwnComments`（评论采集）、`addLead`（单条新增）同步调用；不新增长轮询。导入接口响应增加 `autoDemand: { created, skipped, ignored }`。
- 只创建 `pending`：自动转出的需求不送自动审核、不自动 `approved`；自动审核渠道白名单仍只有 `manual` / `douyin` / `x`。
- 新增 `tests/modules/media-lead-auto-demand.test.ts` 10 条：默认关闭零写入、合格线索生成 pending 且可回溯、短文本 / 纯表情 / 纯链接忽略、纯函数阈值与摘要、7 天去重与第 8 天可再建、每天 3 条上限、绝不自动 approved、单条新增与评论采集接入、直接调用关闭开关零写入。证据见 `docs/reviews/2026-12-07-self-loop-5b.md`。

## 2026-12-07（已通过需求自动装配知识包与一期，自闭环第 2 项）

- 新增 ADR-079：显式取代 ADR-069「不因自动通过而自动生成」这一条，只允许默认关闭、每天最多 1 条、7 天去重、只处理 `approved` 的每日装配；ADR-069 其余边界与原文不变。
- `media_settings` 新增 `demand_daily_assembly`（页面 `demandDailyAssembly`），默认 `0`；`/admin/media` 的「运营规则」可开可关，下方只读显示最近装配记录（完成 / 失败原因 / 原题目）。
- 新增 `src/modules/media/logic/assembly-service.ts`：按本机本地日期限制每天 1 次；题目指纹为 `NFKC + 小写 + 去空白与标点`；近 7 天内同指纹已有成功记录或已生成知识包就跳过；只取 `approved`，按通过时间升序先消积压。
- 复用人工路径 `generateKnowledgePack → createEpisode({ sourceKind: 'pack' }) → prepareCopies`；不设 `publishAt`，一期停在 `ready`，不会进入自动发布队列。`generated_packs` 新增 `generated_by`，自动装配写 `auto-assembly`，人工默认 `manual`；关联保留 `demand_topic_id`，一期用 `sourceId=packId`。
- 新增 `demand_assembly_runs`（迁移 `0028`）：成功写 `done`，失败写 `failed` + 截断原因，当天不再重试，次日重新经 7 天去重判断；审计 `media.demand.auto_assembly`。`scripts/ops-loop.mts` 每轮调用，`status.json` 增加 `demandDailyAssembly` 与 `assembly` 结果。
- 不自动发布、不自动打分、不写 `objects`、不排 `lifecycle_jobs`、不进内库；`pending` / `rejected` 不动。
- 新增 `tests/modules/media-demand-assembly.test.ts` 5 条：默认关闭零写入、只处理 approved 且产物带标记、每天 1 条 + 次日换题 + 第 8 天同题可再来、同指纹跨需求去重、失败当天不重试次日可恢复。证据见 `docs/reviews/2026-12-07-self-loop-2.md`。



- `npm run build` 在 16.4.3 上首次运行会以 `SecurityFatalError`（exit 1）停下，公告要求升级。npm 安全库对 16.4.3 返回 7 条 moderate，漏洞区间全部止于 `<=16.4.4`（含 root params 缓存泄漏、图片优化 SVG 绕过、Edge runtime HttpOnly Cookie 暴露等）；`16.4.5` / `16.4.6` 查询均为空。
- 只升同一 minor 的最新补丁：`next` 与 `eslint-config-next` 从 16.4.3 升到 16.4.6（`--save-exact --ignore-scripts`），不跳大版本、不动其它依赖、不删 / 不重装 `node_modules`，避免 better-sqlite3 原生重编。锁文件只改 12 处 `@next/*` 版本行。
- 验证：`npm run typecheck` exit 0；`npm run lint` 0 error / 19 条既有 warning；`npm run build` 首次运行 exit 0，无 SecurityFatalError；全量 Vitest 104 文件通过 / 3 跳过，1269 条通过 / 5 跳过。
- 冒烟：`AUTH_MODE=mock`、临时端口 3100、独立构建目录 `.next-smoke`，`/`、`/admin/media`、`/admin/delivery` 均 200，服务端无报错；未操作 ego lite、未做真实发布。冒烟产物已清理。
- 已合回 `master` 并复跑 typecheck 与全量测试；未 push。`npm audit` 余下 12 条均来自既有 dev 传递依赖（`eslint` → `cross-spawn`、`drizzle-kit` → `esbuild` 等），不在本次范围。证据见 `docs/reviews/2026-12-07-next-security.md`。

## 2026-12-07（订单按商品映射回填 listingId，自闭环 5a）

- 新增 `src/modules/delivery/logic/order-mapping.ts`：纯函数三级匹配——平台商品 ID → 规范化标题精确 → 较短标题 ≥ 6 字符的包含。同级命中多条、或只满足低置信包含，返回 `pending`，不做模糊 / 概率匹配；备注能区分本机工具同步与手工记账。
- 新增 `src/modules/delivery/logic/order-attribution.ts`：只取本人 `listed` / `delisted` listing 作候选；同步时自动归因，历史订单支持一次性回填；只填空 `listing_id`，已有归因不覆盖；回填写同一事务审计 `commerce.revenue.attribution_backfill`。
- `order-sync.ts` 现在读本机工具返回的 `item_id`，新订单按商品 ID / 标题匹配后把 `listingId` 交给 `addRevenueEntry`；返回体新增 `attributed` / `pending` / `unmatched`。金额、日期、订单号防重与收入口径不变。
- 新增 `scripts/map-orders.mts` 与 `npm run delivery:map-orders`：默认 dry-run，只打印命中 / 实际写入 / 待确认 / 未匹配 / 已归因 / 手工跳过；`-- --apply` 才写库。
- `/admin/delivery` 新增只读「订单归因」区：已归因 / 待确认 / 未匹配计数、待人工确认清单与最近记录；不改收入看板汇总，不新开入口。
- 新增 `tests/modules/order-mapping.test.ts` 10 条与 `tests/modules/order-attribution.test.ts` 6 条：ID / 精确 / 包含、阈值边界、多候选不猜、已有 `listingId` 不覆盖、同步后自动映射、dry-run 不写库。
- 真实库只读核对：`commerce_listings` 仍只有 1 条 `skipped`、`revenue_entries` 为 0，所以 dry-run 输出全 0；真实商品尚未进平台 listing 表，本次只把未匹配如实列出，不伪造归因。证据见 `docs/reviews/2026-12-07-self-loop-5a.md`。



- 新增 `src/modules/media/logic/ops-health.ts`：四项检查（心跳 25 分钟、桥接 `/health`、平台登录态、应用 3000 端口）、连续 2 次失败的告警状态机、`data/ops/alerts.json` 持久化与 `alerts.jsonl` 历史。登录态只在桥接明确返回平台标志时判定，桥接不可用记 `unknown`，不误报「没登录」。
- 新增 `OpsNotifier` 适配器：默认 `FileOpsNotifier` 只写本机；`WebhookOpsNotifier` 仅由 `OPS_ALERT_WEBHOOK_URL` 开启，仓库无默认 URL，日志不打印 URL / token；桌面通知等渠道留同一接口，待主人选定。
- `scripts/ops-loop.mts` 每轮调用 `safeRunOpsHealthCheck`，失败只记录，不影响主 tick；结果写 `status.json` 的 `checks` 与 `health`，心跳告警交给独立看门狗避免重复。
- 新增 `scripts/ops-watchdog.mts` 与 `npm run ops:watchdog`：运营循环停掉后按 `lastTickAt` 发现，状态单独存 `data/ops/watchdog-alerts.json`；`scripts/autostart.ps1` 会拉起。
- `/admin/media` 新增「保活检查」区：每项状态、失败原因、下一步、当前故障和最近告警；时间改为本机本地显示。工作台「今日运营」卡显示心跳不新鲜或当前故障数。
- 新增 `tests/modules/media-ops-health.test.ts` 11 条：连续失败阈值与去重、恢复清零、心跳新鲜度、登录态区分、桥接 401、应用不可达、通知器抛错不影响主流程、看门狗 PID 原因、页面数据字段与 webhook 注入。证据见 `docs/reviews/2026-12-07-self-loop-4.md`，决策见 ADR-078。

## 2026-12-07（每期自动封面与配图）

- 新增 `src/modules/media/logic/visual-templates.ts`：深色底 + 橙色重点的 HTML 模板，固定产出小红书 3:4 封面 1080×1440、公众号封面 1080×460、流程图 1080×1620、数据卡 / 金句卡 1080×1080。流程图从「第 N 步」标题、列表或自然段抽步骤；数据卡按标点切短句取数字附近的文字，避免四个格子写同一句话。模板自检不含 Markdown 记号、方块字符，`<h2>` 不超过 2 个。
- 新增 `src/modules/media/logic/visuals.ts`：本机 Chrome headless 截图、manifest 内容 hash 幂等、写回各平台文案、Chrome 缺失降级。产物落在 `data/ops/media-assets/episodes/<episodeId>/`，`data/` 不入库。公众号封面文件名带 hash 前缀，避免编辑器图片库命中旧图。
- 接入点：`prepareCopies` 落库后生成；`publishEpisode` 发布前再确认。自动模式缺封面、小红书缺正文图、公众号正文残留图片占位或配图失败时，文案改记 `manual` 并写原因，不调用桥接。小红书 `images = [封面, 流程图, 数据/金句]`；公众号 `images = [流程图, 数据/金句]`、`coverPath` 用 2.35:1 封面，正文占位替换成真实本地路径。
- 新增命令行 `scripts/build-episode-visuals.mts` 与 `npm run media:visuals -- --episode <id> [--force] [--chrome <path>]`；支持 `CHROME_PATH`。公众号平台登记的最多图片数从 1 改为 6（前两张正文图）。
- 新增 `tests/modules/media-visuals.test.ts` 8 条：模板自检、去 Markdown / 方块、占位替换、Chrome 缺失降级、内容 hash 幂等、写回两个平台、自动发布缺图停 manual，以及本机 Chrome 真实渲染尺寸。`media-episode` 的公众号图片上限断言同步改为 6。
- 真实一期 `01M95BNJCGDTFNE03SRH5XDD9G` 生成 4 张图：1080×1440 / 1080×460 / 1080×1620 / 1080×1080；第二次运行 `unchanged`、`rendered=0`。证据见 `docs/reviews/2026-12-07-self-loop-3.md`，决策见 ADR-077。

## 2026-12-07（运营循环身份与幂等）

- `scripts/ops-loop.mts` 启动时用 `OPS_OWNER_SUB`（默认 `gdv8t04dw4ca`）校验 `users` 表；sub 不存在或停用就报错退出，不跑 tick。每轮 `runMediaTick` 显式传主人 actor，自动审核与到期发布不再回落到 `system:media-loop`。
- `data/ops/status.json` 增加 `ownerSub`、`publishMode`、`autoReviewEnabled`、`commentsEnabled`、`lastTickAt`，能直接看出循环以谁的身份、用什么开关运行。
- tick 增加进程内重入锁，上一轮未结束时跳过并记日志。自动发布跳过 30 分钟内的 `publishing` 文案，超时视为中断并重试；审计与 `reason` 记 `staleRetried`。新增常量 `PUBLISHING_STALE_MS`。
- 每日口径统一成本机本地日历：`publishedToday`、`ranToday`、今日运营汇总改用 `localDateKey` + `localDayRange`，23:59 与 00:01 分属不同日期。
- 新增 `tests/modules/media-ops-loop.test.ts`：主人缺失、连续两次 tick 只发一次、主人身份自动审核、publishing 跳过与超时重试、跨零点日期边界。证据见 `docs/reviews/2026-12-07-self-loop-1.md`。

## 2026-12-07（P0-4 真实验证）

- 首次真实读取先暴露两个问题：评论脚本用 `task.finish({ keep: true })` 报 `keep must be "all" or an array`，改为 `{ keep: "all" }`；随后发现直接打开笔记链接 `https://www.xiaohongshu.com/explore/<id>` 在网页端返回「当前笔记暂时无法浏览」并跳到 `/404`，原因是缺 `xsec_token`，桥接却把它当成「读到 0 条」记成 `ok`。
- `XHS_COMMENT_SCRIPT` 改为先从导航「我」取自己的主页链接，再从主页点开对应笔记卡片（浏览器自动带上 `xsec_token`），只打开和滚动，不点赞、不回复、不关注。打不开的作品计入失败；全部打不开时返回 `skipped`，不再伪造 `ok`。
- 真实库验证（所有者 `gdv8t04dw4ca`，已发布小红书文案 `01M95BNJCKAZ9JN1TC2Y7ENN9T`）：同步 `01M970BJ5FT8FCB38F4JZMJZD9` 状态 `ok`，扫描 1 条作品、读到 1 条评论、写入 1 条线索、重复 0；线索来源链接为该作品，身份泄漏检查 0。该条评论是作者自己发的「有简历问题也可以咨询，免费看」，因此只有 1 条线索，没有读者提问。
- 截图：`data/ops/media-assets/p04-own-note-comment-2026-12-07.png`（自己的笔记页，评论区显示 1 条）。桥接日志 `data/ops/bridge.out.log`：`收到评论采集 1 条作品` → `评论采集结果 true false 1`。
- 验证：typecheck、lint（0 error，19 个既有 warning）、build（首次 Next.js 安全提示 exit 1，原命令重试 exit 0）、Vitest（99 个文件通过 / 3 个跳过；1229 通过 / 5 跳过）通过。见 ADR-074。

## 2026-12-07（公众号首篇真实发表并登记）

- 使用者确认后执行真实发表：微信后台「发表记录」显示今天 08:52 已发表，稳定链接 `https://mp.weixin.qq.com/s/Y99g2igoVKQQyg0cwM-YxQ`；发布过程没有要求手机确认、验证码、实名或资料补全。
- 打开文章链接逐项校验：标题「应届生转行简历初筛通过法」；正文 884 个可见字符；3 张正文图实际加载为 1080×1620、1080×1080、1080×1080；底部显示「收录于 简历与求职」，对应 `album_id=4815225507602595843`。
- 平台登记：文案 `01M95BNJCMKZAQD05MNZD2MF05` 从 `manual` 改为 `published`，`externalUrl` 写入上述稳定链接，`publishedAt` 为 2026-12-07T00:55:16.077Z；期 `01M95BNJCGDTFNE03SRH5XDD9G` 状态转 `published`。
- 审计事件 `media.copy.mark_published` 记录 `platform=wechat_mp`、`collectionId=01M96XG6V1DAJB6WP0ERVJ0D6P`、`collectionName=简历与求职`。
- 登记说明：本机 ego 浏览器没有 `/admin/media` 的 Logto 登录态，为避免索要账号密码，登记调用的是 `POST /api/admin/media/copies/[id]` 背后的同一服务函数 `markCopyPublished`，使用所有者 `sub=gdv8t04dw4ca` 写入；页面刷新即可看到 `published`。
- 截图：`data/ops/media-assets/published-article-stable-2026-12-07.png`（文章页）、`publish-records-published-2026-12-07.png`（发表记录）。未 push。

## 2026-12-07（公众号合集接入）

- 合集沿用已有 `media_collections` 与 `media_copies.collection_id`，不新增表、不改迁移；公众号文案现在也能在 `/admin/media` 的「图片 / 合集」列选择该平台合集。
- `collection-service.ts` 新增 `findCollectionByPlatformName` 与 `resolveCollectionForPlatform`：先按同名找合集，找不到且该平台只有一个合集时用它，有多个同名以外的不猜。
- `copy-service.ts` 在新建公众号文案时默认归集：先看同一期其它平台文案挂的合集名，在公众号找同名合集；没有时只有唯一公众号合集才默认使用。刷新草稿时补上缺失的合集链接，不覆盖人已经选的合集。`markCopyPublished` 审计写入 `collectionId` 与 `collectionName`。
- `publish-service.ts` 的 `PublishJob` 增加 `collectionId` / `collectionName` / `collectionDescription`；发布前若公众号文案缺合集且该平台只有一个合集，自动补写回文案，再交给桥接。
- `media-bridge.mts` 在标题 / 正文 / 图片 / 封面之后处理合集：点右侧「合集」区域，展开「请选择合集」，按名称选中后点可见的「确认」；没有同名合集时点「创建新合集」，在新标签页填名称 / 简介并发布，关闭后重新打开选择。最后核对右侧行内确实出现合集名；没选上就停在 `manual` 并说明原因，不硬造成功。
- 真实库：公众号合集「简历与求职」已建（0 篇），本期公众号文案 `01M95BNJCMKZAQD05MNZD2MF05` 已挂上该合集；p6 显示「合集 简历与求职」，标题、884 个可见字符、3 张图、封面与发表按钮都在，未点发表、未新建同名草稿。截图 `data/ops/media-assets/p6-collection-row-2026-12-07.png`、`p6-collection-verified-2026-12-07.png`。
- 测试：`media-episode` 新增「公众号新文案默认归入同名合集」；`media-publish` 新增「公众号发布带上合集名，并补写文案的合集链接」。
- 验证：typecheck、lint（0 error）、build、全量 Vitest（99 个文件 / 1229 通过 / 5 跳过）通过。桥接已用新代码重启，`/health` 正常。见 ADR-076。

## 2026-12-07（公众号第三轮：流程图 + 配图）

- 新增 `data/ops/media-assets/build-wechat-visuals.mjs`：沿用本机 Chrome headless 的 HTML → PNG 流水线，生成 3 张与封面同风格的图——6 步流程图 1080×1620、关键数据卡 1080×1080、提醒卡 1080×1080。不接外部图片服务、不调付费 API。
- `wechat-html.ts` 新增图片指令 `![说明](src)`：正文按图片占位拆成文本段 / 图片段；`{{flow}}` / `{{data}}` / `{{quote}}` 交给发布侧上传，HTML 只给 `http(s)` 图片输出 `<img>`，纯文本回退删掉整行图片指令。
- `wechat-article.ts` 提示词加入「每篇至少 2 张图」；新稿自动补 `{{flow}}`（开头步骤介绍之后）和 `{{data}}`（自查之前），模型失败退回原稿时同样补占位，保证不会因为没有配图而阻塞。
- `media-bridge.mts` 正文填写改为按块处理：文本段用干净纯文本 + 内联样式 HTML 粘贴，图片段走公众号编辑器「图片 → 本地上传」，选图后点可见的「确定」把图插到光标处。插图后校验正文图片数量、Markdown 残留、`.md-chip-wrap`、封面、小标题与发表按钮；缺图时停在 `manual` 并说明缺哪张。
- 修掉图片弹窗里两个「确定」的坑：一个隐藏、一个可见，选择器容易点不中；改为取可见按钮中心坐标点击。旧桥接进程已重启，`/health` 正常。
- 复用 p6 重填「应届生转行简历初筛通过法」：840 个可见字符（编辑器显示 834 字），3 张 `mmbiz.qpic.cn` 真实图片，2 个小标题，无 Markdown 残留；点进正文敲字后内容与「发表」按钮都在，封面沿用 `resume-cover-v2.png`，状态仍为 `manual`，没有点发表、没有新建同名草稿。截图在 `data/ops/media-assets/p6-image-{1,2,3}-2026-12-07.png`。
- 新增 / 更新 `tests/modules/media-wechat-article.test.ts`：图片占位拆分、缺图补齐顺序、HTML 外链与占位渲染、纯文本去图片指令、生成侧自动补图。
- 验证：typecheck、lint（0 error）、build、全量 Vitest（99 个文件 / 1227 通过 / 5 跳过）通过。见 ADR-075。

## 2026-12-07（P0-4：评论收件箱 v1）

- `/admin/media` 的线索表单改为多行粘贴导入：一行一条，最多 100 条；入库前去掉账号、邮箱、@ 与链接，重复行跳过并计数；可勾选「导入后直接转成需求主题」，转出的仍是待审核，不直接进知识库。新增 `POST /api/admin/media/leads/import`。
- 新增 `media_settings.comments_enabled`（默认 0）与 `media_comment_syncs` 表（迁移 `0027_media_comment_inbox.sql`）：每轮只记状态、作品数、评论数、新增线索数、重复数与原因，不存评论原文或评论者身份。
- 新增只读评论采集：只把当前账号已发布且有公开链接的小红书作品交给本机桥接；每次最多 5 条作品 / 50 条评论，作品间至少 2.5 秒，失败退避 30 分钟；当天已成功或已跳过时自动循环不再跑。桥接没起、登录失效、页面打不开记 `skipped`，桥接失败记 `failed`，接口不报 500。
- 桥接新增 `POST /comments/collect`，只接受 `xiaohongshu.com` 的 `/explore/`、`/discovery/item/` 链接；在 `media-publish` Space 里只滚动读取，不回复、不点赞、不关注、不发私信，不存 Cookie。
- 新增 `POST /api/admin/media/comments/collect`、`GET /api/admin/media/comments`；`/admin/media` 显示上一轮状态与「立即读一次」按钮，开关没开时按钮不可用。
- 新增 `tests/modules/media-comments.test.ts` 9 条：粘贴去身份 / 去重、转需求、坏行计数、开关关闭不读账号、桥接缺失记 skipped、桥接连不上记 skipped、只读自己作品与来源链接、当天不重复、强制重读计重复、失败退避与密钥脱敏。迁移计数与技能列表测试同步到 0027 / `media.comments`。
- 验证：typecheck、lint（0 error）、build、全量 Vitest（99 个文件 / 1224 通过 / 5 跳过）通过。真实评论读取需要 ego lite 登录态，尚未实测。见 ADR-074。

## 2026-12-07（公众号一期再改：去方框、去 Markdown 残留、少小标题）

- `wechat-html.ts` 收敛排版：全篇最多 2 个色条小标题；多出来的二级标题和所有三级标题并进下一段，改写成段首粗体。列表、自查项、引用块、分隔线都不再画圆点、方框或底色，`□` / `■` / `▪` 一个不留。
- 新增 `markdownToWechatPlainText` 与 `hasWechatMarkdownResidue`：剪贴板的 `text/plain` 回退不再放原始 Markdown。公众号编辑器看到纯文本里的 `##` / `**` / `- [ ]` 会弹出「检测到 Markdown 语法」，使用者点「替换格式」会清空 ProseMirror 正文；现在纯文本和 HTML 都是干净的。
- `media-bridge.mts` 改为 `keyboard.paste({ text: 纯文本, html })`；粘贴后校验正文无 Markdown 残留、`.md-chip-wrap` 不可见，不合格直接返回失败，不伪造成功。
- `wechat-article.ts` 提示词改为「最多 2 个 ##、不要 ###、步骤写在段落开头、自查项写成一段、不要列表 / 复选框 / 引用块 / 分隔线」；检查同步收紧，缺步骤、缺自查、数字丢失、小标题过多、方框或复选框残留都会退回重写。
- 重新生成并复填「应届生转行简历初筛通过法」同一篇编辑页 p6：820 字，2 个小标题，0 个 h3，0 个方框，0 个引用框；点进正文敲字后内容与「发表」按钮都在，状态仍为 `manual`，没有点发表、没有新建同名草稿。
- 验证：typecheck、lint（0 error）、build（安全提示后重试通过）、全量 Vitest（98 个文件 / 1215 通过 / 5 跳过）通过。见 ADR-073。

## 2026-12-06（公众号文案：真人语气与视觉排版）

- 新增 `src/modules/media/logic/wechat-article.ts`：公众号正文先走已配置模型，按「去 AI 味」规则改写，保留全部步骤、自查项和数字；没配模型、超时或两次检查不合格时退回原稿，不阻塞发布。见 ADR-072。
- 新增 `src/modules/media/logic/wechat-html.ts`：公众号正文统一渲染内联样式 HTML，包含橙色标题条、步骤徽标、浅橙引用框、`□` / `■` 勾选框与 `· · ·` 分隔线；桥接页面填写与官方 API 共用。
- `prepareCopies` 改为异步：公众号正文先等模型改写，其余平台仍走确定性规则；已改过、已排期、已发布或 `manual` 的文案不重新生成。3 个调用点改为 `await`。
- 修复公众号编辑器删掉空 `span` 的问题：勾选框改用 `□` / `■` 字符，内联样式才留得住。
- 重新生成「应届生转行简历初筛通过法」公众号文案（约 1200 字），并复填同一篇编辑页 p6：5 个色条标题、6 个步骤徽标、2 个引用框、6 个勾选项、5 处重点色；封面沿用 `resume-cover-v2.png`；状态仍为 `manual`，没有点发表、没有写假链接。
- 新增 `tests/modules/media-wechat-article.test.ts` 5 条，并在 `media-episode` 增加 1 条生成器接入测试。
- 验证：typecheck、lint（0 error）、build、全量 Vitest（98 个文件 / 1212 通过 / 5 跳过）通过。

## 2026-12-06（P0-3：作品数据采集 v1）

- `/admin/media` 新增「登记作品数据」表单：选已发布作品、日期（默认今天，不能填未来）与阅读 / 播放、点赞、评论、分享、涨粉、备注；同一条作品同一天再记会覆盖，不累加。
- 新增「作品数据 · 近 7 天」表与合计，按日期倒序列出记录、作品、平台与五项指标。
- 新增每日提醒：已发布作品今天还没登记时，`/admin/media` 顶部与工作台「今日运营」卡提示还差几条，并可跳到登记区。提醒只读库内事实，不抓平台页面。
- 新增 `listMetricsWindow`、`metricReminder`、`shiftDateKey` 与对应类型；沿用 `media_metrics` 表，不加迁移。
- 新增 `tests/modules/media-metrics.test.ts` 8 条：日期跨月、同日覆盖、7 天窗口边界、提醒计数、本人隔离、非法输入、未发布作品不计入。
- 验证：typecheck、lint（0 error）、build、全量 Vitest（97 个文件 / 1206 通过 / 5 跳过）通过。未改评分、首页入口、收入口径与桥接发布行为。

## 2026-12-06（P0-2：统一分发）

- `/admin/media` 起一期时新增「目标平台」勾选（小红书 / 公众号）；提交后一次生成所选平台的文案，不再需要先建期、再逐平台点生成。见 ADR-071。
- `POST /api/admin/media/episodes` 支持 `platforms` 与 `prepare: false`：默认起好期就生成所选平台文案；`prepare: false` 只起期。
- `POST /api/admin/media/episodes/{id}/prepare` 可带 `platforms`；不带时沿用这一期已有文案的平台，一条文案都没有时才用全部已接入图文平台。
- 排期进入队列：期有 `publishAt` 时，新文案状态为 `queued`、期状态为 `scheduled`；没有排期时文案为 `draft`、期为 `ready`。手动「发布」和运营循环 auto 调度都从这份队列走，失败仍只记 `failed`。
- 期卡片里的「重新生成文案」同样按目标平台勾选，不会把没选的平台悄悄建出来；已改过或已发布的文案不覆盖。
- 新增 4 条测试：目标平台过滤、沿用已有平台、非法 / 空目标平台、排期后 queued / scheduled；另加 1 条 auto 调度排队文案的测试。
- 验证：`npm run typecheck`、`npm run lint`（0 error）、`npm run build`、全量 Vitest（96 个文件 / 1198 通过 / 5 跳过）通过。未改评分、首页入口、收入口径与桥接发布行为。


- `scripts/media-bridge.mts` 新增公众号页面填写分支：没有 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时，用 ego lite 在已登录的 `mp.weixin.qq.com` 新建文章，填标题、正文（Markdown→HTML 粘贴）和封面，停在「发表」前，返回 `manual: true`、`externalUrl: null`。
- 封面优先复用公众号图片库中同名图片，缺了才上传；封面选择走「从图片库选择 → 下一步 → 确认」。
- 本阶段不替使用者点发表；平台文案记 `manual`，真链接由人在 `/admin/media` 点「登记已发布」回填。见 ADR-070。
- 修正 `parseEgoResult` 只读 stdout 的问题：ego-browser 的 `console.log` 实际写到 stderr，导致桥接把已成功的小红书 / 公众号结果当成「没有返回结果」。现在合并 stdout 与 stderr 再解析。
- 公众号正文把 Markdown 任务列表 `- [ ]` 渲染成 `□`，不再把原始记号带进文章。
- 公众号页面填完后空间会变成 `agentDelegatedToUser`；小红书发布与 `media:login` 同步补上空间取回逻辑，避免公众号填过一次后小红书 / 登录命令失效。存在未处理的公众号编辑页时，小红书发布只返回 `manual`，不覆盖。
- 真实一期已跑通：公众号文案「应届生转行简历初筛通过法」标题、877 字正文、封面 `resume-cover-v2.png` 均已填好，平台状态 `manual`；真实发表与 URL 回填待使用者完成（`docs/22_TODO.md` U1）。本轮未改评分、首页入口、收入口径；typecheck、lint、全量测试与 build 结果见交接报告。

## 2026-12-06（待办清单与交接文档）

- 新增 `docs/22_TODO.md`：把 P0（公众号、统一分发、数据与评论、掉线提醒）、P1、P2 和「需要使用者参与」的 5 件事集中到一份清单，附验收标准与交接自检。
- `HANDOFF_PROMPT.md` 改写为当前状态版：指向 `docs/22_TODO.md`，写明小红书已发、桥接与循环已自启，以及下一步从 P0-1 开始。
- `INDEX.md`、`plan.md` 增加指针；`plan.md` 本节仍只记已完成进度。
- 本轮无功能改动；提交前 `npm run build`、全量测试与 typecheck 均已通过。

## 2026-12-06（自媒体：桥接与运营循环开机自启、状态可见）

- `scripts/autostart.ps1` 增加自媒体桥接（9400）与运营循环（pid 文件 `data/ops/loop.pid`）；开机快捷方式带 `-App`，登录后不再需要手动起进程。
- `scripts/ops-loop.mts` 每轮探一次桥接，写 `bridge`（是否在线、公众号 API 是否配置）、`tick_count`、`loop_started_at`；启动写 pid，退出清理。
- 工作台「今日运营」卡与 `/admin/media` 顶部新增心跳行：桥接在线 / 离线、上一轮时间、本轮错误数；读不到 `data/ops/status.json` 时显示「运营循环还没跑过」。
- 新增 `media` 模块只读心跳 `logic/ops-status.ts` 与 3 条测试；typecheck 通过，lint 0 error。

## 2026-12-06（自媒体：第一篇发布、轮播图与合集）

- 第一篇小红书图文已真实发布：`https://www.xiaohongshu.com/explore/6b153693000000001b028a05`，系统内文案标为 `published`。
- 新增迁移 `0026_media_copy_images`：`media_copies.images`（按顺序的轮播图）、`collection_id`、`media_collections` 表。
- `/admin/media` 文案行新增「图片 / 合集」编辑；小红书最多 18 张，公众号取第一张当封面。
- 发布工单改为携带多图；小红书桥接一次上传多张，并用页面内部的 `xhs-publish-btn._onPublish()` 触发发布。
- 正文与标签合并计算平台上限，小红书超过 1000 字会自动压缩，不再出现「正文能存、发出去被截断」。
- 已登记合集「简历与求职」，并挂到第一篇文案；合集在平台上的创建仍由人或桥接完成。
- 新增合集接口 2 个 `route.ts` / 4 条方法；`docs/06_API.md` 已同步。全量测试 1191 通过 / 5 跳过；`npm run build` 成功。

## 2026-12-06（自媒体运营独立成模块，需求规则自动通过）

- 新增模块 `media`：期、各平台文案、数据、线索与发布设置；页面 `/admin/media`，入口在「系统」，工作台概览加只读「今日运营」卡。见 ADR-068。
- 新增迁移 `0025_media_operations`：`media_episodes`、`media_copies`、`media_metrics`、`media_leads`、`media_settings`、`demand_auto_review_settings`。
- 新增本机桥接 `scripts/media-bridge.mts`：小红书走 ego lite 的 `media-publish` TaskSpace，公众号走官方 API；平台不存密码与 Cookie。桥接不可用时自动模式退回 `manual`。
- 小红书、公众号图文为可用；抖音、视频号登记为 `planned`，本轮不发布。
- 新增需求规则自动通过（ADR-069）：白名单渠道 + 关键词 + 去重 + 每日上限，留痕、可撤回；生成内容仍不自动打分、不自动入库。
- `scripts/ops-loop.mts` 增加需求收集与自媒体 tick，仍每 10 分钟一轮。
- 新增接口 12 个 `route.ts` / 19 条方法；`docs/06_API.md` 7.13 已同步。收入看板口径与首页入口未改。

## 2026-12-06（生成物回平台、订单回写进模块）

- 新增「生成知识包入库」：人工一次，写外库资产 + RAGFlow 正文，迁移 `0024` 记录去向。见 ADR-067。
- 新增订单回写 `delivery/logic/order-sync.ts` 与 `POST /api/admin/delivery/orders/sync`；桥接不可用时整轮跳过。
- 运营循环改为仓库内 `scripts/ops-loop.mts`，旧的 `_tools/ops/agent.py` 停用。

## 2026-12-06（交付与经营独立成模块）

- 新增模块 `delivery`：渠道与交付方式登记表、本月收支与回本分析；入口在「系统 → 交付与经营」。见 ADR-066。
- 新增迁移 `0023_operating_costs`：经营开支单独一张表，收入看板口径不变。
- 7 份已售资料回填 `generated_packs`（6 条新题 + 1 条第二版），此前它们只存在于仓库外的脚本产物里。
- 新增接口 3 个 `route.ts` / 4 条方法；`docs/06_API.md` 已同步。

## 2026-12-06（交付换成夸克网盘永久链接）

- 新增 ADR-065：交付介质从「聊天内全文」改为夸克网盘永久分享，7 份资料 + 1 份说明统一放进「知识包资料（7份PDF）」。
- 新增 `_tools/mkdelivery.py`：Markdown → 带排版的 HTML → Chrome 无头打印 PDF，7 份全部生成成功并肉眼验收过版式。
- 7 张自动发货卡券按 ADR-063 五段结构重写，领取方式改为「链接 + 提取码 + 本次对应文件名」。
- 平台侧代码、评分规则、首页入口、收入看板口径均未改动；本次未花钱。

## 2026-12-06（变现方法论定稿：对标 + 多角度 + 10 天复盘）

- 新增 ADR-061：采纳用户提供的虚拟资料变现方法论中可验证的部分，剔除「复刻爆款改排版规避版权」和「多注册小号轰炸发布」。
- 新增 `docs/21_MONETIZATION_PLAYBOOK.md`：五步流程、三角度文案模板、10 天复盘指标与停止规则、与现有流程的对应关系、明确拒绝的四类做法。
- 未改任何系统功能；上架与收入看板口径不变。
- 新增 ADR-062：发布、重发、换角度、删除旧商品全部由本机工具执行，人只保留扫码与花钱两类动作。
- 旧的两件商品（¥8、旧 ¥1）已确认在平台侧删除，当前只剩 `1103744031267` 一件在售。

## 2026-12-06（闲鱼真实上架跑通：开源工具路线，未花钱）

- 新增 ADR-060：闲鱼上架改走本机开源工具 `zhinianboke/xianyu-auto-reply`，不订购闲管家套餐。
- 本机 Docker Compose 部署该工具，六个容器健康；管理员默认密码已改，滑块验证仅在本机部署内关闭。
- 用户用闲鱼 App 扫码登录，账号 `2984312167` 入工具库。
- 真实发布第一件商品：知识包 `01M911F3M744Y8TB4RSV3CK3QR`，售价 1 元，无需邮寄。最终商品 ID `1103744031267`，标题按市场调研改写为「【秒发】把零散笔记变成能卖的知识包｜7步方法+模板」。
- 重写了买家内容第二版 `01M911F3M744Y8TB4RSV3CK3QR-v2.md`：去掉「生成依据（内库资产）」与「元数据」，补齐 7 步的完成标准、3 个模板、表格与常见坑。
- 生成提示词同步加约束：步骤必须写做什么/怎么做/完成标准，能写数字就不写形容词，面向买家不提内库等内部概念。
- 调研了闲鱼同类商品：价格多在 1–5 元，标题带【秒发】、数量词与具体格式，描述以「是什么/适合谁/你会拿到/怎么交付」为骨架。
- 自动发货：创建文字卡券并绑定该商品，付款后发送买家阅读页链接。
- 平台侧代码、评分规则、首页入口均未改动；这次上架不写平台 `listings` 表。
- 未付款、未订购任何套餐、未删除数据。

# 变更日志

## 2026-10-26
- 确立项目方向：RAGFlow + LightRAG + Logto，保留资产与四阶段工作流
- 创建文档体系（00~05）
- 采纳 ADR-001 ~ ADR-004
- **新增 ADR-005**：以 RAGFlow 为统一内容存储底座，资产与工作流作为业务层；不再以本地 Markdown 为内容唯一真相源
- 更新 00_SCOPE.md 以反映存储策略变更

## 2026-10-26
- 根据 ADR-005 重写 01_ARCHITECTURE.md
- 明确：RAGFlow 为统一内容底座；资产与工作流为业务层；内容与状态分离

## 2026-10-26
- 根据 ADR-005 重写 01_ARCHITECTURE.md 与 02_PHASES.md
- 明确当前处于 Phase 0，下一步为完成文档体系并启动 Logto / RAGFlow Docker

## 2026-10-26
- 完整重写 03_DECISIONS.md，固化 ADR-001 ~ ADR-005
- 明确 ADR-005 为统一内容存储的核心决策

## 2026-10-27
- 验证多 Agent 工具能力 - 只读检查通过，Docker 暂不可用，端口 3000/3001/9380 空闲

## 2026-10-27
- CrewAI 工具增强与写操作验证通过；Phase 0 文档治理能力就绪，等待 Docker 环境

## 2026-11-01
- 确认仓库全部内容仅为 docs/ + agents/（无 Next.js 业务代码）
- 新增并采纳 **ADR-006**：代码库为 greenfield，业务应用从零新建
- 更新 00_SCOPE（仓库现状）、02_PHASES、01_ARCHITECTURE 说明、AI_CONTINUE_DEV_GUIDE

## 2026-11-01
- 按 ADR-006 从零创建 Next.js App Router + TypeScript 骨架，加入 Mock 登录态 UI、`.env.example` 业务占位、`/api/health` 与健康检查测试；未连接任何外部服务
- 新增 Asset / Work 元数据、`content_ref` 映射、四阶段状态机与 Logto 接入 DRAFT；将 `04_INTEGRATION.md` 整理为待实测模板，并修复 `01_ARCHITECTURE.md` 的 Markdown 断裂
- 验证 lint、TypeScript、1 项单元测试、生产构建及首页 / health HTTP 200；生产依赖审计为 0，ESLint 9 开发依赖链仍有 16 个中等级别 minimatch 审计项，未执行强制修复
- 同步 00_SCOPE / 01_ARCHITECTURE / 02_PHASES / AI_CONTINUE_DEV_GUIDE 的当前实现状态，保留 ADR-006 的 greenfield 起点记录

## 2026-11-11
- 仓库纳入 Git 版本控制，基线提交 `ebe32e6`（此前无版本控制）
- 环境实测：Docker 29.9.2 运行中、Docker Compose v5.6.1、WSL 内有 Ubuntu 发行版；当前无容器运行，端口 3000 / 3001 / 9380 均空闲；本机内存 31.5 GB、D 盘可用 494 GB，满足 RAGFlow 资源要求
- 同步 `docs/02_PHASES.md` 与 `docs/archive/AI_CONTINUE_DEV_GUIDE.md`（当时在仓库根目录）：Docker / WSL 阻塞标记为解除，Phase 0 剩余项收敛为「拉起并验证 Logto 与 RAGFlow」；Logto 与 RAGFlow **仍未部署、未验证**
- 清理 `docs/05_CHANGELOG.md` 中 2026-10-26 的重复条目（保留含 ADR-005 的完整一条）

## 2026-11-11（补充）
- 新增 **ADR-007**（内容映射契约与 Dataset 粒度）、**ADR-008**（内库 / 外库定义与字段拆分）、**ADR-009**（业务元数据存储选型与分层结构），决策索引表同步
- `docs/02_PHASES.md`：Phase 1 完成标准扩展为「身份 + 最小持久化 CRUD」，依据 DATA-01 / DATA-05 / DATA-08，原「Phase 1 只做骨架」口径作废
- 清理 `agents/README.md` 重复内容：目录树重复的 `config/`、重复的「如何运行」小节

## 2026-11-11（提交 `e95d154`：业务数据层 + Logto 自托管）

- **落地业务数据层**（ADR-007 / 008 / 009）：建立 `domain` → `server.ports` → `server.repositories` → `server.db`、`server.http` 的分层；`server.adapters.ragflow` 与 `server.services` 本轮仅为占位目录
- 存储定为 SQLite + better-sqlite3 + Drizzle；迁移 `drizzle/0000_military_wasp.sql`，打开连接时执行，可重复应用；数据库文件默认 `data/app.db`（`DATABASE_PATH` 可覆盖），连接开启 WAL、外键与 `busy_timeout`
- **四张表**：`objects`（资产 / 作品同表，`type` 区分，作品才有 `format` / `status` / `source_note`，`revision` 乐观锁，软删除）、`content_refs`（对象 ↔ RAGFlow 文档映射，`content_key` 为幂等键、`document_id` 为可变指针，每对象至多一个有效主引用）、`library_events`（跨库迁移审计，`reason` 必填，与库别更新同事务）、`sync_jobs`（内容同步 outbox，只落队不投递）
- **两条 CHECK 约束**钉死领域规则：`objects_status_only_for_work`（资产无 `status`）与 `objects_external_not_practiced`（外库作品不得 `practiced`），与 `src/domain/objects.ts` 的类型约束、`src/domain/workflow.ts` 的状态机重复实现；约束失败翻译为 `CONSTRAINT_VIOLATION`（422），唯一约束冲突翻译为 `CONFLICT`（409）
- **Logto 以 Docker 自托管启动并完成连通性实测**：版本 1.46.0，服务端口 3001、控制台端口 3002，`/api/status` 返回 204，OIDC discovery 返回正常 JSON；实测值已写入 `docs/04_INTEGRATION.md`。**管理员账号尚未创建**，控制台仍停留在 Create account 页面，应用类型 / 应用 ID / 回调地址均未配置
- **RAGFlow 仍未部署**：仓库中无 RAGFlow 编排文件，复核时本机无 RAGFlow 容器运行；其端口、地址与接口契约一律保持待实测
- 新增 `docs/01_ARCHITECTURE.md` 第 5 节「业务数据层实现」，说明分层职责、四张表分工与两条 CHECK 约束，并链接 ADR-007 / 008 / 009；同步更新该文件开头的实现状态与「待细化」中已定案的存储选型
- 测试：6 个测试文件、40 项用例通过（2026-11-11 实测）

## 2026-11-11（Logto 真实登录 + 工作台首屏）

- **控制台侧配置完成**：创建传统 Web 应用「个人资产与知识平台」，登记回调地址 `/api/logto/sign-in-callback` 与登出后回跳 `/`；应用 ID 与密钥只写 `.env.local`（已 gitignore）
- **应用侧接入 `@logto/next` 4.2.11**：新增 `LogtoSessionAdapter` 实现既有 `SessionPort`，页面与接口仍只依赖端口；新增 `/api/logto/sign-in`、`/api/logto/sign-in-callback`、`/api/logto/sign-out` 三条路由
- `AUTH_MODE=logto` 时首页显示「登录」入口、工作台侧栏显示「退出」；`AUTH_MODE=mock` 与 `disabled` 行为不变
- **工作台首屏重排**（前端设计）：导航收敛为三个锚点、四阶段横向进度、内容构成面板，新增「新建」弹窗（唯一客户端组件，POST `/api/objects` 后刷新）
- 验证：typecheck、lint、7 个测试文件 48 项用例、生产构建全部通过；`GET /api/logto/sign-in` 返回 307 且 `redirect_uri` 与控制台一致，该 authorize 请求被 Logto 接受（303 → `/unknown-session`）；浏览器内完整登录待人工完成一次后补记

## 2026-11-11（约束补强 + 状态迁移写路径）

- **取值域钉进数据库**（提交 `bd005d1`）：`objects` 新增 `objects_status_check`、`objects_format_check`、`objects_asset_has_no_work_fields`、`objects_work_requires_format` 四条 CHECK，迁移 `drizzle/0001_objects_value_domains.sql` 重建表并原样搬移既有行；绕过服务层直写脏值时由数据库拒绝
- **新建作品只能从 draft 开始**：`CreateObjectInput` 移除 `status` 字段，仓储插入时固定写 `draft`，请求体携带任何 `status` 一律 400；此前仓储可被直接插入 `practiced`
- **补齐作品状态写路径**：新增 `ObjectRepository.changeStatus` 与 `POST /api/objects/{id}/status`（请求体 `{ "to": "<状态>", "expectedRevision": <可选正整数> }`）。迁移先过 `src/domain/workflow.ts` 的显式迁移表：跳级返回 `INVALID_TRANSITION`（409），外库试图 `practiced` 返回 `EXTERNAL_LIBRARY_PRACTICED`（409），资产返回 400；写入带 revision 条件，过期版本返回 `CONFLICT`；按 `ownerSub` 过滤，他人对象按 404 处理
- 验证：typecheck、lint、7 个测试文件 55 项用例、生产构建通过；mock 身份实测 `draft → finished` 200、跳级 409、过期 revision 409、资产 400、未知 id 404

## 2026-11-11（outbox 生命周期补齐）

- `sync_jobs` 增加活跃任务分区唯一索引 `sync_jobs_active_uq`（`owner_type + owner_id + coalesce(content_ref_id,'') + action`，仅覆盖 `pending` / `running`），迁移 `drizzle/0002_sync_jobs_active_dedupe.sql`
- `enqueueJob` 去重：同一对象同一动作已有活跃任务时直接返回已有任务；并发入队撞唯一索引也返回已有任务而不是报冲突
- 新增 `claimJobs`：单条 `UPDATE ... WHERE id IN (SELECT ...)` 原子认领，置 `running`、`attempts + 1`；可选 `staleAfterMs` 回收租约过期的 `running` 任务
- 新增 `markJobDone` 与 `markJobFailed`：失败未达上限回到 `pending` 并按指数退避（1 分钟起翻倍，上限 30 分钟）安排下次执行，达到 `maxAttempts`（默认 5）置 `failed`
- 验证：typecheck、lint、7 个测试文件 61 项用例通过

## 2026-11-11（P1：迁移前置校验、归档、引用完整性）

- `changeLibrary` 支持 `expectedRevision` 乐观锁；已 `practiced` 的作品迁回外库改为在领域层抛 `EXTERNAL_LIBRARY_PRACTICED`（409），不再落到数据库 CHECK 的 422
- 新增 `archive` / `unarchive`：只改 `archivedAt` 元数据，幂等（重复调用不涨 revision），默认列表过滤归档对象
- `contentRefs.upsert` 改为单条 `INSERT ... ON CONFLICT DO UPDATE`，消除「先查再写」的竞态；字段改为「缺席保持原值、显式 null 才清空」，修掉 `??` 永远无法清空 `parseError` 等问题
- 迁移 `drizzle/0003_content_refs_integrity.sql`：`library_events.object_id → objects.id`、`sync_jobs.content_ref_id → content_refs.id` 两条外键，`dataset_id` / `document_id` / `content_key` 非空长度约束
- 验证：typecheck、lint、8 个测试文件 80 项用例通过

## 2026-11-11（对象 CRUD 接口补齐）

- 新增 `PATCH /api/objects/{id}`（编辑，`expectedRevision` 必填，`type` / `library` / `status` 不可改）、`DELETE /api/objects/{id}`（软删除，204）
- 新增 `POST /api/objects/{id}/library`（跨库迁移，`reason` 必填）与 `POST /api/objects/{id}/archive`（`{ "archived": true | false }`）
- 服务层统一按 `ownerSub` 校验归属，非本人对象一律 404；请求体解析集中在 `object-service`，可空字段区分「缺席」与「显式 null」
- 验证：typecheck、lint、8 个测试文件 84 项用例、生产构建通过；mock 身份实测编辑 200 / 改库别 400 / 过期 revision 409 / 迁移 200 / 缺理由 400 / 归档 200 / 取消归档 200 / 删除 204

## 2026-11-11（RAGFlow 部署与适配器）

- **RAGFlow v0.20.5 以 Docker 部署并实测连通**：`infra/ragflow/docker-compose.yml` 精简为 elasticsearch 单一文档引擎；`ragflow-server` 9380 API / 18080 Web、MySQL 5455、ES 1200、MinIO 19000/19001、Redis 16379，全部避开 Logto 端口
- 实测链路：取 API key → `GET /datasets`（空）→ 建 dataset（`BAAI/bge-large-zh-v1.5@BAAI`）→ multipart 上传 document → 列表核对 → 删 document → 删 dataset → 列表恢复空；契约纠正：v0.20.5 上传是单次 multipart POST（字段 `file`），文档列表在 `data.docs`
- 新增 `src/server/adapters/ragflow/{client,index}.ts`：`listDatasets` / `createDocument` / `deleteDocument`，错误映射到领域错误，配置缺失即拒绝启动；15 个 mock fetch 单测
- 已知限制：解析流水线未实测（缺 chat model API key）；MinIO 使用社区重建镜像 `pgsty/minio`
- 验证：typecheck、lint、8 个测试文件 84 项用例通过（构建此前已通过）

## 2026-11-11（outbox 与写库同事务）

- 对象的编辑、归档 / 取消归档、跨库迁移改为在同一个数据库事务里写 `objects`（迁移时连同 `library_events`）并入队 `sync_jobs`，不再出现「元数据已改但没有同步任务」
- 软删除在同一事务中写 `objects.deleted_at` 与一条 `delete` 任务，避免 RAGFlow 侧留下孤儿文档
- 同一对象同一动作只保留一条活跃任务（`sync_jobs_active_uq` + `ON CONFLICT DO NOTHING`）：编辑后紧接着归档或迁移，不会堆出多条重复 upsert
- revision 过期导致更新失败时整个事务回滚，不会留下无对应改动的任务
- 验证：typecheck、lint、8 个测试文件 88 项用例通过（新增 4 项 outbox 断言：去重、删除任务并存、完成后可再次入队、冲突不留任务）

## 2026-11-11（对象详情与迁移审计读取）

- 新增 `GET /api/objects/{id}`：按身份返回单个对象，他人对象与不存在的对象统一 404
- 新增 `GET /api/objects/{id}/library`：返回该对象的跨库迁移记录（时间正序），迁移审计从「只写不可读」变为可查询
- 验证：typecheck、lint、8 个测试文件 89 项用例通过；mock 身份实测详情 200、迁移 200、审计 200、未知 id 404（首次冒烟误命中 3100 端口上残留的旧生产服务，停止后重测）

## 2026-11-11（数据层加固：迁移目录与审计约束）

- 迁移目录改为运行时解析，并支持 `MIGRATIONS_FOLDER` 覆盖：以 `next start` 从其他工作目录启动时不再依赖「cwd 恰好是仓库根」；目录里缺 `meta/_journal.json` 时直接给出可读错误，而不是让 drizzle 抛出晦涩异常
- 迁移 `drizzle/0004_library_events_cross_check.sql`：`library_events` 增加 `from_library <> to_library` CHECK，同库迁移记录在数据库层被拒绝（服务层此前已拒绝）
- 验证：typecheck、lint、8 个测试文件 90 项用例通过（新增迁移目录缺失、同库审计记录两项断言）

## 2026-11-11（列表检索与分页）

- `GET /api/objects` 支持 `q`（标题/描述关键字，`%` 与 `_` 按字面量匹配）、`category`、`tag`（按数组元素精确匹配）、`status`、`sort`（`updated` / `created` / `title`）、`limit`（1~200）、`offset`
- 非法筛选值一律 400，不做静默忽略；`limit` / `offset` 越界同样拒绝
- 验证：typecheck、lint、8 个测试文件 95 项用例通过（新增关键字含通配符、分类/标签精确匹配、标题排序与分页断言）

## 2026-11-11（Phase 2：内容上传与 RAGFlow 映射）

- 新增 `POST /api/objects/{id}/content`（multipart：`file` 必填，`role` = primary | attachment，`documentName` 可选），单次上限 25 MB；按会话身份校验归属，他人对象 404 且不触达 RAGFlow
- 单一 Dataset（ADR-007）：`RAGFLOW_DATASET_ID` 优先，否则按 `RAGFLOW_DATASET_NAME`（默认 `pakp-content`）查找，缺失时自动创建
- `content_key` 作幂等键：主内容 `obj:{objectId}:primary`，附件带 ULID；上传成功后写 `content_refs` 并入队 `sync_jobs(upsert)`
- 主内容替换改为「先以临时名上传新文档 → 写 meta → 落库并入队 → 删旧文档 → 改回原名」：新上传失败时旧内容与旧引用保持不变，不再有先删后传的丢内容窗口
- `meta_fields` 只镜像 `content_key` / `owner_type` / `owner_id` / `library` / `archived` / `format` / `source`；实测上传接口不接受 meta，需要上传后 `PUT` 整体替换
- 适配器新增 `createDataset`、`renameDocument`、`updateDocumentMetaFields`；RAGFlow 同名重传行为不确定（列表出现 `(1)` 后缀），替换流程据此改用临时名 + 改名（改名接口实测可用）
- 验证：typecheck、lint、9 个测试文件 117 项用例通过；mock 身份 + 真实 RAGFlow 端到端上传 201，落 1 条 `content_ref` 与 1 条 pending upsert；冒烟文档与测试残留已删除，内容库恢复 0 文档

## 2026-11-11（文档：API 参考与工程手册）

- 新增 `docs/06_API.md`：按 `src/app/api/**/route.ts` 与对应 service / repository 逐条核对后写成，覆盖当前 15 条路由（12 条业务 / 系统接口 + 3 条 Logto 跳转），含请求字段、查询参数、错误码映射与可复制的 curl 示例；未实现能力集中列在第 8 节，不当作契约
- 记录本轮新增能力：`GET /api/objects/{id}`（对象详情，他人对象与不存在统一 404）、`GET /api/objects/{id}/library`（迁移审计，按 `createdAt` 正序）、`POST /api/objects/{id}/content`（multipart 上传，25 MB 上限、`role` / `documentName` 规则、单一 Dataset、`content_key` 与 `meta_fields` 镜像、替换顺序与各失败点的处理）、列表的 `q` / `category` / `tag` / `status` / `sort` / `limit` / `offset`、`POST /api/sync/run`（手动触发一轮 outbox 投递，含后台 worker 的启动条件与间隔）
- 更正：列表 `limit` 的数据层默认值是 **100**（`sqlite-object-repository.ts` 的 `query.limit ?? 100`），上限 200；此前口头按 50 讨论，以代码为准
- 新增 `docs/07_PLAYBOOK.md`：目标与阶段口径、分层与业务约定、按 `git log` 的 20 个提交与提交时测试项数、问题—根因—解决—预防 14 条、验证流程、协作分工、阻塞与待验证清单、提交索引
- 明确标注未验证项：RAGFlow 解析 / 检索未接线、outbox 投递只在假网关单测下验证、生产构建在 `5b19bfe` 之后未复跑、Logto 浏览器内完整登录仍待人工
- 文档侧未改动 `src/`、`drizzle/`、`infra/` 与 `04_INTEGRATION.md`；`docs/01_ARCHITECTURE.md` 的既有未提交改动保持原样（其「内容上传与同步投递尚未实现」一句已过时，待随该文件提交时修正）
- 验证：`npm test` 10 个测试文件 127 项通过（文档仅核对代码与测试，未改实现）

## 2026-11-11（工作台操作、outbox 消费端与归档视图）

- `82d8d54` 工作台对象行内操作：状态推进按 `allowedTransitions` 计算（外库作品的 practiced 自动消失）、跨库迁移理由必填、编辑/归档/删除集中进展开面板，并抽出 `api-error` / `object-labels` 共用
- `1ea0b86` outbox 消费端：`sync-service.runSyncOnce` 原子认领任务，`upsert` 重写 RAGFlow `meta_fields`、`delete` 删文档并软删引用；文档已不存在视为达到目标状态，其它失败走指数退避；新增 `POST /api/sync/run` 与进程内定时 worker（`SYNC_WORKER_ENABLED` / `SYNC_WORKER_INTERVAL_MS`）
- `a7aa5f3` 列表新增 `archived=only`（只返回已归档），并校验 `true` / `false` / `only`，非法值 400；供归档视图与「取消归档」使用
- 真实 RAGFlow v0.20.5 端到端验证投递：上传 → 迁移到外库 → `POST /api/sync/run`（claimed 2 / done 2）→ 文档 meta 回读 `library=external`、`archived=false`、无 `status` → 删除对象 → `POST /api/sync/run`（claimed 1 / done 1）→ 数据集文档数回到 0
- 文档同步到当前 HEAD：`docs/06_API.md`、`docs/07_PLAYBOOK.md` 覆盖 15 条路由与 20 个提交；`docs/01_ARCHITECTURE.md` 修正「内容上传与同步投递尚未实现」等过时表述，新增 5.6 内容上传与 outbox 投递小节。上文「文档：API 参考与工程手册」条目中「outbox 投递只在假网关单测下验证」「01 待修」两点以本节实测结果为准
- 验证：typecheck、lint、`npm run build` 通过；10 个测试文件 127 项用例通过（新增 outbox 投递 8 项、归档视图 2 项）

## 2026-11-11（内容链路：解析轮询、下载、检索）

- `b1bde9d` 解析触发与状态轮询：上传后立即调用 RAGFlow `POST /api/v1/datasets/{id}/chunks` 并把引用置为 `running`，触发失败不影响上传、引用停在 `pending`；`parse-service.pollParsingOnce` 每轮取最多 50 条 `pending` / `running` 引用，按 `UNSTART / RUNNING / SCHEDULE / DONE / FAIL / CANCEL` 回写状态（`parseError` 取 `progress_msg` 最后一行），配套 `POST /api/parse/run` 与 `GET /api/objects/{id}/content` 引用列表。实测（RAGFlow v0.20.5）：上传即 `running`，约 9–12 秒后 `succeeded`，`chunk_count = 1`
- `44c3b8d` 内容下载接口：`GET /api/objects/{id}/content/{refId}` 先校验对象与引用归属，再透传 RAGFlow 文件流（`Content-Type` 实测 `application/octet-stream`，`Content-Disposition` 用 `filename*=UTF-8''` 编码文件名，有长度时带 `Content-Length`）；实测下载内容与上传文件逐字节一致。顺带确认 `GET /documents/{id}` 是文件流而非 JSON 详情接口
- `1258e15` 内容检索接口：`GET /api/search` 以 `q`（1–200 字符）必填，`limit` 默认 10（1–50）、`threshold` 默认 0.2（0–1）、`library` 可选；命中先按 `document_id` 认回 `content_refs` 再校验对象归属，已归档对象不返回、指定库别时只返回该库，`total` 为过滤后条数。实测同一文档检索相似度约 0.38–0.48，归档后同一检索返回 0 条
- `b860530` 仓储 SQLite 错误翻译统一：抽出 `sqlite-errors.ts`，`CHECK` 与 `NOT NULL` 约束失败统一翻成 `CONSTRAINT_VIOLATION`（422），`UNIQUE` 与 `FOREIGN KEY` 失败统一翻成 `CONFLICT`（409），`details.constraint` 带出约束名（外键冲突除外）；调用方不再依赖 SQLite 英文报错文本
- 文档同步到 `b860530`：`docs/06_API.md` 从 15 条路由扩到 19 条（新增 4.11 引用列表、4.12 原文下载、5.1 内容检索、6.3 解析轮询），上传章节改为「上传即触发解析」，未实现清单收敛为问答会话、LightRAG、内容删除/附件解绑、列表总数等；`docs/01_ARCHITECTURE.md` 更新实现状态、分层职责表、`sync_jobs` 说明与 5.6 小节

## 2026-11-11（工作台筛选与归档守卫）

- `3b8ddb4` 工作台列表筛选与归档视图：搜索、类型、库别、状态、排序与「在用 / 已归档」全部写进 URL（`q / type / library / status / sort / archived`），列表由服务端按条件查询；概览、阶段与构成统计固定取在用全量，不随筛选跳动。非法参数在页面层按默认值兜底（接口仍返回 400）。已归档对象在详情侧提供「取消归档」。新增 `src/lib/workspace-filters.ts` 与 15 项单测
- `4e86ddf` 已归档作品不能再推进状态：仓储在状态机校验前检查 `archivedAt`，命中返回 `409 CONFLICT` 并带 `archivedAt`；取消归档后可按原状态机继续。浏览器实测：已归档作品点「推进」被拒，归档视图内「取消归档」后回到在用列表
- `26fcbe5` 文档同步到 `b860530`（解析轮询、下载、检索）；随后补记归档状态迁移的 409 规则
- 验证：typecheck、lint、`next build` 通过；14 个测试文件 169 项用例通过（新增筛选 15 项、已归档状态守卫 1 项）。筛选页在本地 mock 身份 + 临时数据库下用真实浏览器走通：类型/库别/关键字/归档切换/取消归档，及 8 组服务端渲染断言（含非法参数兜底）

## 2026-11-11（检索页与对象详情页）

- 新增 `/search` 检索页：检索词 / 库别 / 相似度阈值全部写进 URL，服务端读 `searchParams` 查询；结果卡展示类型、库别、状态、形态与相似度条，空结果给出「放宽到 0.1」「去掉库别」「清空检索」三条下一步
- 新增 `/workspace/[id]` 对象详情页：元数据网格、四阶段操作、内容文件区（上传主内容 / 附件、解析状态轮询、下载）；对象不存在时由 `not-found.tsx` 展示「找不到这条内容」
- 新增共用组件与工具：`app-sidebar`（侧栏统一入口，仅知识图谱保留「即将开放」）、`api-client`（统一响应信封与错误消息）、`content-format`、`object-labels` 扩充、`search-params`（参数校验与 URL 构造）
- 检索摘要安全渲染：`search-highlight` 先剥离脚本 / 样式 / 事件属性，再按强调标签与检索词切成片段，页面只用 React 文本 + `<mark>`，不使用 `dangerouslySetInnerHTML`；新增 15 项单测覆盖实体解码、正则转义、截断与未闭合标签
- 修复检索页布局：`.filter-search` 的 `flex: 1 1 220px` 在纵向字段里被当成高度，导致输入框被拉到 220px；在 `.search-query .filter-search` 内改为 `flex: 0 0 auto; width: 100%`
- 修复下载文件名：RAGFlow 回传的文件名被过滤成只剩 `.txt`，下载路由改为优先使用本地 `ref.documentName`，并同时输出 ASCII 兜底名与 `filename*=UTF-8''`；实测响应头恢复中文原名
- 修复同步测试的时间依赖：`sync-service` 用例入队用系统时钟、认领用固定 `NOW`，真实时间越过 `NOW` 后 8 项用例失败；改为 `vi.useFakeTimers()` + `setSystemTime(NOW)`，用例后恢复真实计时器
- 验证（2026-11-11，`AUTH_MODE=mock` + 本机 RAGFlow v0.20.5 + 临时数据库）：浏览器提交检索「内容复盘」得到 1 条结果（相似度 70%）并正确高亮；详情页显示「已解析」，通过页面文件选择上传附件成功（toast + 解析中 + 2 个文件），下载 650 B 与上传一致，404 页面正常展示
- 四项检查：typecheck、lint、`next build` 通过；`npm test` 17 个测试文件 / 205 项通过
- 未验证：前端页面尚未在 `AUTH_MODE=logto` 的真实身份下冒烟；不存在的对象页面因 `workspace/loading.tsx` 先流出 shell，HTTP 状态为 200（页面内容正确），记为已知行为

## 2026-11-11（Phase 3：LightRAG 知识图谱）

- **ADR-010**：LightRAG 以本机 Python 进程运行（`lightrag-hku[api]==1.5.7`，`:9621`）；LLM 用 Ollama `deepseek-r1:7b`；Embedding 复用 RAGFlow 的 `bge-large-zh-v1.5`，由本地 OpenAI 兼容服务暴露（`:9381`，1024 维、归一化）；图与向量存储独立放在 `infra/lightrag/data/`。`docs/03_DECISIONS.md` 增加 ADR-010 与决策索引
- **基础设施**：新增 `infra/lightrag/`（`embedding_server.py`、`.env.example`、`start.ps1`）；`.env.example` 增加 `LIGHTRAG_BASE_URL` / `LIGHTRAG_API_KEY`，真实值只写 `.env.local`；`.gitignore` 排除 venv、模型、数据与本地 env
- **适配器**：`src/server/adapters/lightrag/` 封装文本入库、文档分页、删除、标签、子图与 `mix` 问答；统一 `X-API-Key`，普通请求 30 秒、问答 180 秒超时，错误收敛为 `DomainError("INTERNAL")`
- **服务层**：`src/server/services/graph-service.ts` 负责「对象 → RAGFlow 分块原文 → 带标题 / 类型 / 库别 / 分类 / 标签的图谱文本」；`file_source=pakp:obj:{id}:{sha256 前 12 位}` 作幂等键，同哈希跳过、旧版本先删后写；问答引用按 `pakp:obj:` 与归属过滤并映射回对象。单轮最多 50 个对象
- **接口**：`GET /api/graph/labels`、`GET /api/graph?label&depth`、`POST /api/graph/sync`、`GET /api/graph/status`、`POST /api/graph/query`（body `{ q }`）；全部要求登录，错误走统一信封
- **前端**：新增 `/graph` 知识图谱页与 `GraphExplorer`：实体筛选列表、两层邻域同心圆 SVG（点击圆点切换中心）、实体描述、图问答与来源对象、同步按钮与 15 秒抽取进度轮询；侧栏新增「知识图谱」，移除「即将开放」占位。纯函数 `graph-layout` / `graph-labels` 附单测；新增 22 项图谱样式与响应式规则
- **实测（本机 CPU，2026-11-11）**：118 字测试文本约 226 秒完成抽取，得到 9 个实体 / 3 条关系；`/graph` 页面 SSR 返回实体与初始邻域，浏览器点击实体后标题与子图切换；`POST /api/graph/query` 约 93.8 秒返回中文答案（测试文档未带 `pakp:` 前缀，因此来源列表为空，符合过滤规则）；`/api/graph/sync` 在本机空库返回 `candidates: 0`
- **限制**：LightRAG 图 / 问答路由绑定单实例默认 workspace，`LIGHTRAG-WORKSPACE` 未覆盖这些路由，当前只适合单用户本机部署；7B 模型会把 `#` 等噪声当实体；子图沿有向边展开，只有入边的实体显示为空
- **工程**：`eslint.config.mjs` 增加 `**/.venv/**` 忽略（嵌套 venv 里打包的 WebUI 静态资源不再产生 573 条误报）。验证：typecheck、lint、`next build` 通过；19 个测试文件 / 216 项用例通过

## 2026-11-11（真实登录联调、图谱归属隔离与开机自启）

- **修 Logto 回调 500**：`@logto/next` 的 `handleSignIn` 在传入 `URLSearchParams` 时会自行按 `${baseUrl}/callback` 拼回调地址，与登记的 `/api/logto/sign-in-callback` 不一致，报 `callback_uri_verification.redirect_uri_mismatched`。改为传完整 `new URL(request.url)`（`src/app/api/logto/sign-in-callback/route.ts`），假 code 复测错误变为预期的 `sign_in_session.not_found`，真实登录 307 → `/workspace 200`
- **修注册 500**：Logto 默认调用 `api.pwnedpasswords.com` 做弱密码检查，本机无外网 DNS（`EAI_AGAIN`）导致 `POST /api/experience/profile` 500；`infra/logto/docker-compose.yml` 增加 `ENABLE_PWNED_PASSWORD_API: "false"` 并重建容器
- **真实登录冒烟（无头 Chromium + CDP）**：发起登录 → Logto 登录页 → 回调换码 → `/workspace`；`/search`、`/graph`、`/workspace/[id]` 渲染正常；创建资产 201、非法请求体 400、匿名 `/api/objects` 401。测试账号 `pakp_test`（`sub` `7vjekboa76zu`），本人账号 `JCzero001`（`sub` `gdv8t04dw4ca`）
- **ADR-011 图谱按账号归属过滤**：LightRAG 1.5.7 的 workspace 是进程级、无法按请求切换，采用读侧过滤——`LightragNode/Edge` 带出 `file_path`，标签列表、实体邻域、构图进度、问答引用只保留映射到本账号对象的节点 / 边 / 文档；问答引用为空时返回空答复；标签结果按账号缓存 60 秒。实测第二个账号 0 条内容时 `/graph` 从「9 个实体」变为「0 个实体」
- **服务自启**：新增 `scripts/autostart.ps1`（幂等拉起 Logto / RAGFlow / LightRAG / embedding，`-Check` 只检查、`-App` 连带起应用）与 `scripts/install-autostart.ps1`（在用户「启动」文件夹放快捷方式，免提权；`-Remove` 撤销）
- **验证**：typecheck、lint、`next build` 通过；19 个测试文件 / 216 项用例通过；`next start`（3100）实测 health 200、首页 200、未登录 `/graph` 307、sign-in 307 到 Logto
- **文档沉淀**：新增 `docs/08_RUN_LOG.md`，按时间顺序记录真实登录联调与验收的操作过程（回调 500 的定位与修复、pwned password 导致的注册 500、无头浏览器 9 项冒烟与断言表、图谱跨账号泄漏的复现与修复前后对比、生产模式检查、服务自启验证、遗留清单）；`07_PLAYBOOK` 补问题 34~36（PowerShell 无 BOM、`schtasks` 提权失败、冒烟断言字段写错）并更新阶段表；`06_API` 更正「登录未人工验证」的过时表述；README 文档索引加入 08，路由数更正为 24


## 2026-11-11（新手使用手册）

- 新增 `docs/09_USER_GUIDE.md`：面向使用者的 5 分钟上手、日常用法、界面地图、常见问题与术语表；所有步骤按界面真实文案编写（工作台 / 内容检索 / 知识图谱、四阶段、内库外库、主内容与附件）
- README 修正过时状态：Logto 真实登录已验证、路由数 24、测试基线 19 文件 216 项、LightRAG 已接入；文档索引加入 08 与 09，并在开头指向新手手册
- `02_PHASES` 工程与文档清单补 09

## 2026-11-11（反馈修复、正文编辑与管理员后台）

- **退出登录**：侧栏底部改成明确的账号区（头像 + 姓名 + 邮箱）与整行「退出登录」按钮；之前只是 11px 灰色小字，且 `AUTH_MODE=mock` 时不渲染任何退出入口，现在 mock 下明确写「本地身份，无需登录」
- **检索框图标压字**：`.text-input` 的 padding 简写覆盖了 `.filter-input` 给放大镜留的 34px 左边距，补 `.text-input.filter-input` 高优先级规则，并隐藏 `type=search` 的原生清除按钮
- **侧栏「最近内容 / 作品进程」点不动**：这两项是 `/workspace#recent`、`/workspace#track`，Next 的 `<Link>` 在同一路径只换 hash 时不滚动；改用原生 `<a>` 并给两块面板加 `scroll-margin-top`
- **正文编辑器**：详情页内容区新增「编写正文 / 编辑正文」——原生 textarea + 行号列、行数/字数统计、Tab 缩进、Ctrl/Cmd+S 保存、未保存确认；保存复用 `POST /api/objects/{id}/content`（role=primary），仍走 RAGFlow 解析与检索，不新增依赖（`content-editor.tsx` + CSS Module）
- **管理员后台（ADR-012）**：新增 `ADMIN_SUBS` 白名单与 `Session.isAdmin`；`/admin` 展示依赖服务、存储与队列、按账号归属统计，提供「立即同步队列 / 推进解析状态」两个动作；非管理员渲染 403 说明页；`/api/sync/run`、`/api/parse/run` 收紧为仅管理员
- **旧项目前端审计**：新增 `docs/11_LEGACY_UI_AUDIT.md`（245 行），逐文件梳理 V1 的页面、组件、设计变量与交互，并给出「沿用 / 改造后沿用 / 不适用」对照表与三条优先建议
- **待办清单**：新增 `docs/10_BACKLOG.md`，记录本轮 6 个问题、处理方式与验收口径
- **验证**：typecheck、lint 通过；20 个测试文件 / 223 项用例通过；临时生产实例（mock 身份）实测 `/admin` 200 并渲染「系统管理 / 依赖服务 / 存储与队列 / 用户与归属」，详情页出现「编写正文」

## 2026-11-11（三栏应用框架与 Markdown 正文）

- **ADR-013 三栏应用框架**：抽出统一网格 `.app-frame`（76px 图标导航栏 + 模块目录 + 列表 / 详情），用 `:has(> .directory)` 决定三列、`.has-list` 变四列。`/workspace` 改为「导航栏 + 工作台目录（浏览 / 归属 / 作品进程）+ 列表 + 详情」；`/search`、`/graph`、`/admin` 改为「导航栏 + 模块目录 + 内容区」；`/admin` 非管理员 403 页同样套上导航栏。目录项指向同页锚点（`#graph-qa`、`#admin-storage` 等）时用原生 `<a>`，其余仍用 `<Link>`
- **列表与详情同屏**：工作台左侧列表保留当前筛选与排序，点条目只在右侧详情区切换，地址仍带完整查询串；活动行高亮；≤900px 用 `data-selected` 让列表与详情互斥，≤1100px 隐藏目录，≤560px 导航只留图标
- **ADR-014 正文类型**：详情页「编写正文 / 编辑正文」顶栏加「类型」分段控件（纯文本 | Markdown）。Markdown 模式左写右预览，保存为 `text/markdown` / `.md`；打开已有正文时按 MIME 与扩展名自动选中类型。预览由零依赖 `src/lib/markdown.ts` + `MarkdownPreview` 渲染 React 元素，不使用 `dangerouslySetInnerHTML`，正文仍以源码存入 RAGFlow
- **样式修复**：Markdown 预览的 `h1` / `h2` 引用了不存在的 `--fs-22` / `--fs-18`（按浏览器默认字号渲染、层级扁塌），改为 `--fs-26` / `--fs-20`；详情区变窄后作品进度条出现横向滚动与多余空白，`.detail-workspace` 内把概览网格重设为 `minmax(0,1fr) / 300px`、进度面板顶部对齐、`.track` 最小宽度 560px
- **清理死代码**：删除无人引用的 `src/components/app-sidebar.tsx`、`src/components/workspace-shell.tsx`，以及 `.app-shell` / `.sidebar*` / `.nav-item` / `.main-nav` / `--sidebar` 等旧样式（约 3.9 KB）
- **文档**：新增 ADR-013 / ADR-014 与决策索引；`09_USER_GUIDE` 补三栏界面地图与 Markdown 写法；`10_BACKLOG` 两项需求标记完成；`07_PLAYBOOK` 补问题 41~44；`02_PHASES` 记录本轮
- **验证**：typecheck、lint 通过；21 个测试文件 / 228 项用例通过。真实 Logto 账号（`pakp_test`）无头 Chromium 复测 1680×1000 与 860×1000：工作台列宽 76 / 224 / 340 / 1040，检索与图谱 76 / 224 / 1380，后台 76 / 1604，页面无横向溢出、无控制台报错与水合告警；列表 → 详情活动行正确；编辑器类型切换与 Markdown 预览（一级标题 / 粗体 / 行内代码 / 2 条列表）正常；≤860px 列表与详情互斥

## 2026-11-12（内外库文案、目录层级与批量操作）

- **归属文案**：界面不再给内库 / 外库加验证标记——工作台目录、检索目录、内容构成的「内库 · 已验证 / 外库 · 待验证」统一为「内库 / 外库」，说明文字改为「长期复用 / 收集的输入」，新建对话框的副标题与迁移理由示例同步改写；领域层语义（内库可复用、外库待整理）保持不变
- **目录层级**：分组标题（浏览 / 归属 / 作品进程）由 11px 灰色改为 13px 半粗、深一档；「作品进程」四个阶段相对分组标题缩进 16px，并用一条竖线标出从属关系，活动项竖线变绿
- **ADR-015 批量操作**：第三列新增批量条——全选、已选计数、`批量归档 / 批量导出 / 批量删除`；列表行常驻复选框，未选中或执行中按钮禁用。批量条位置定在**筛选框下方、列表上方**，与「标题 → 筛选 → 批量 → 列表」的阅读顺序一致（初版放在筛选框上方，同日按反馈互换）
  - 归档、删除复用单条接口逐项执行（`Promise.allSettled`），部分失败提示「已处理 N 项，M 项失败」；删除保留二次确认弹窗；成功后清空选择并刷新
  - 导出在浏览器拼一份 Markdown：每项含类型 / 归属 / 阶段 / 分类 / 标签 / 时间 / 描述，纯文本主内容带出正文，二进制只列附件名；文件名 `资产与作品-YYYYMMDD.md`
- **水合告警**：浏览器扩展会在 React 加载前往 `<html>` / `<body>` 注入私有属性（如 `data-atm-ext-installed`），开发浮层报 hydration mismatch。根布局对这两个元素加 `suppressHydrationWarning`，只屏蔽根元素自身的属性差异，子树真实水合问题仍照常报告；无头测试在应用脚本前注入同名属性复测，控制台零告警
- **组件与测试**：新增 `src/components/record-list.tsx`（客户端列表 + 批量条）与 `src/lib/export-markdown.ts`；工作台列表行从服务端组件迁入该客户端组件；新增 `tests/lib/export-markdown.test.ts`
- **验证**：typecheck、lint 通过；22 个测试文件 / 231 项用例通过。真实 Logto 账号无头 Chromium 实测：列内顺序为「标题 0–71px → 筛选 71–231px → 批量条 231–308px → 列表 316px 起」，1680px 与 1100px 宽均无横向溢出；勾选后计数「已选 1 项」、三个按钮启用；批量删除与批量归档实跑成功（「已删除 1 项」「已归档 1 项」，列表同步刷新）；删除弹窗文案正确且可取消；导出 toast「已导出 1 项」，捕获的 Blob 为 `text/markdown`、内容含标题 / 归属：内库 / 正文占位；控制台无报错
- **文档**：新增 ADR-015 与决策索引；`07_PLAYBOOK` 补问题 45~46 并更新快照；`02_PHASES` 增加 Phase 5.6；`09_USER_GUIDE` 补批量操作与目录说明；`10_BACKLOG` 记第 4 轮

## 2026-11-12（长内容滚动：工作台列表与正文编辑器）

- **工作台列表**：`.app-frame` 只有列轨道，隐式行高是 `auto`，内容多时整行被撑高再由 `overflow: hidden` 裁掉，条目区拿不到有界高度。显式补 `grid-template-rows: minmax(0, 1fr)` 后，`.record-scroll` 内部滚动，标题、筛选框、批量条固定不动
- **正文编辑器**：`.markdownPane` 同一个毛病——240 行正文把它撑到 14900px，左右两栏都被裁掉、滚不了。补同样的行轨道约束，并给 `.writePane` / `.previewPane` / `.input` / `.previewScroll` 加 `min-height: 0`（flex 子项的自动最小高度等于内容高度，不归零就撑破面板）；纯文本 textarea 与 Markdown 书写 / 预览各自独立滚动，底部统计与按钮始终可见
- **滚动条可见性**：Windows 11 的 Chromium 默认覆盖式滚动条在静止时不绘制滑块，长列表看起来像「没有滚动条」。列表与编辑器滚动区改用 `::-webkit-scrollbar` 的 10px 常驻细条，列表加 `scrollbar-gutter: stable` 避免条数变化时列宽跳动；不写 `scrollbar-width` / `scrollbar-color`，否则 Chromium 会忽略 WebKit 规则又退回覆盖式
- **改动范围**：只动 `src/app/globals.css` 与 `src/components/content-editor.module.css` 两个样式文件，无组件逻辑、无新依赖、未改 `globals.css` 的既有设计变量
- **验证**：typecheck、lint 通过；22 个测试文件 / 231 项用例通过。真实 Logto 账号无头 Chromium、45 条临时数据实测：1680×900 / 1280×800 / 860×1000 下滚轮可滚、可拖到底（scrollHeight 2835 vs clientHeight 592），末条完整可见，标题与批量条 top 值不变，`offsetWidth - clientWidth` = 10px；编辑器贴 240 行（5908px）后纯文本与 Markdown 两栏均滚到底（textarea 5400/5400、预览 14392/14392），600×800 下底部按钮仍完整可见；临时数据实测后全部删除
- **文档**：`07_PLAYBOOK` 补问题 48；`02_PHASES` 增加 Phase 5.7

## 2026-11-12（自定义形态与标签、多主题、银河首页：先出决策）

- **ADR-016 作品形态与标签的词表化**：形态改 `work_formats` 表 + `objects.format` 外键（code 作主键，现有 4 条 `article` 无需改写）；标签改 `tags` + `object_tags` 多对多，删除 `objects.tags` JSON 列；对外仍返回 `format: string` / `tags: string[]`，由仓储水合，UI 与导出契约不变；新增 `/api/vocabulary` 作唯一读取入口，7 处 `workFormats` 硬编码清除
- **ADR-017 多主题**：CSS 变量 + `[data-theme]`，主题只覆盖语义 token 层；现有 `:root` 已具备语义层（`--text-*` / `--surface` / `--line` / 状态色对），缺的是切换机制与残留耦合——实测 `var()` 925 处、品牌色阶直引 107 处、硬编码颜色 79 处（TSX 内 0 处），据此定 3 批迁移路线与两条 `grep` 审计
- **ADR-018 银河首页**：`/` 升级为银河首页，`/workspace` 不动；星图用 Canvas 2D 手写（不引 three.js），四级降级（reduced-motion / 低配 / 隐藏暂停 / 无 canvas 兜底）；logo 由「三条竖杠」换银河图标并改回首页；首页抽屉与导航栏共用 `nav-items` 单一来源
- **风险清单 R1~R12**：其中 R1 已实测确认——Drizzle 把迁移包在单事务里，`PRAGMA foreign_keys = OFF` 在事务内无效，`DROP TABLE objects` 会被 `library_events` 外键直接挡下（`FOREIGN KEY constraint failed`），故 ADR-016 要求把外键开关移到 `migrate()` 外层并加 `foreign_key_check` 断言
- **未纳入本批**：使用者提出的「管理页面细化（用户 / 角色 / 权限）」，与 ADR-003（不做多用户隔离与 RBAC）、ADR-012（无本地用户表）冲突，登记为待定 ADR-019

## 2026-11-12（形态与标签词表化第一阶段：数据层与接口，ADR-016）

大改造拆两阶段，本轮只做数据层与服务端接口；新建对话框、目录管理页、后台与首页留到第二阶段。

- **形态词表**：新增 `work_formats` 表（`code` 主键、`label`、`sort_order`、`state`、`is_system`），`objects.format` 由六值 CHECK 改为外键引用。种子 7 条内置形态（文章 / 音视频脚本 / 课程 / 直播 / 咨询 / 外部笔记 / 未分类，`sort_order` 10…999），现有 4 条 `article` 对象无需改写
- **标签词表**：新增 `tags`（`normalized` 唯一）与 `object_tags`（联合主键 + 级联删除），删除 `objects.tags` JSON 列。存量标签由迁移按 `json_each` 灌入并按 `lower(trim())` 归并，同一标签的全角 / 大小写 / 空白写法不产生重复行
- **迁移 `0005_vocabulary.sql`**：手工重排 drizzle-kit 生成的顺序——词表与种子在前，`objects` 重建在后。外键开关移到 `migrate()` 外层（Drizzle 把整批迁移包在单事务里，事务内 `PRAGMA foreign_keys=OFF` 是空操作），迁移后执行 `PRAGMA foreign_key_check`，非空即抛错拒绝启动；迁移前用 `VACUUM INTO` 备份为 `<db>.bak-<ISO>`
- **对外契约不变**：仓储层仍返回 `format: string` / `tags: string[]`，由 `object_tags` 水合；`objects` 的 API、导出 Markdown、检索命中卡签名不变，只多传一个「code → 中文名」的映射。标签筛选改走 `EXISTS (... normalized = ?)`，与标签展示写法解耦
- **`/api/vocabulary`**：`GET` 返回形态 + 标签及引用计数（**软删对象不计入**）；`POST /formats`、`PATCH/DELETE /formats/[code]`、`POST /tags`、`PATCH/DELETE /tags/[id]`、`POST /tags/[id]/merge`，写操作全部走 `adminGuard`
- **删除保护**：被引用的形态 / 标签返回 409，带 `usage` 与引用样例；形态可 `?migrateTo=<code>` 批量迁移后删除（`revision+1` 并入队同步），标签可 `removeFromObjects` 强制移除；内置形态、最后一个启用形态不可删；启用形态上限 30 个
- **归一化单一实现**（`src/domain/vocabulary.ts`）：分隔符（半 / 全角逗号、顿号、分号、换行）→ trim → 内部空白折叠 → NFKC → 小写键 → 按键去重 → **每对象 ≤10 个标签、单标签 ≤20 字**；标签总数超过 500 时给合并建议（软上限）
- **硬编码清零**：删除 7 处形态常量引用，`WorkFormat` 改为 `string`，合法性由词表 + 外键兜底；新增 ESLint `no-restricted-imports` 守卫，禁止业务代码再 `import { SYSTEM_FORMAT_SEEDS }`
- **迁移演练**：`scripts/rehearse-vocabulary-migration.mjs` 在副本上跑完整迁移并输出前后计数；`tests/server/vocabulary-migration.test.ts` 是同一演练的自动化版本（旧结构造数据 → 升级 → 旧数据可读、`foreign_key_check` 为空）
- **验证**：真实库 `data/app.db` 迁移前后对象 9 / 作品 4 / `article:4` 完全一致，7 条内置形态、1 个标签（`smoke`）、3 条关联，外键自检为空；真库迁移耗时 20 ms（副本演练 4 ms）；typecheck、lint 通过；25 个测试文件 / 256 项用例通过（基线 22 / 231）；未提交、未推送

## 2026-11-12（管理后台用户 / 角色 / 权限模型：ADR-019）

- **ADR-019 与前两条 ADR 的关系**：ADR-003 第 3 条拆开——「不做多用户数据隔离」继续有效，「不做 RBAC」废止；ADR-012 第 2 条「角色来源 = `ADMIN_SUBS` 白名单」由本 ADR 取代，其余条款（不单独登录、`/admin` 仅管理员可见、维护接口收紧、适配器不参与授权判断）全部保留。两份原文各追加一行「状态变更」指向 ADR-019，不删原文
- **分层结论**：Logto 只做身份（证明 `sub`），本地 SQLite 五表（`users` / `roles` / `permissions` / `role_permissions` / `user_roles`）做授权。理由：判定点与资源同库同事务、Logto 停机不连带授权失效、改角色即时生效；不采用 Management API + M2M（ADR-012 已判定为最重方案）
- **权限模型**：13 项权限 × 4 个系统角色（owner / admin / editor / viewer）。两条刻意设计——批量删除不单设权限（复用 `object:delete`，避免「单条能删、批量不能删」）；editor 能加标签但不能加形态（形态是全局结构，标签是内容属性），这一条同时是 ADR-016「内联新增」的权限落点
- **执行点**：`src/server/authz.ts` 的 `requirePermission` 是唯一强制层，所有 `/api/**` 方法必须调用；现有 `adminGuard` 收敛为它的薄封装；服务层写方法签名加 `actor`，让无 actor 的写无法通过类型检查；UI 显隐只当体验，不算安全边界。**明确否决用 Next middleware 鉴权**（拿不到 SQLite，且按路径匹配做不到「同路径 GET 放行、POST 拦截」）
- **不可绕过的保证是一条测试**：`route-guard.test.ts` 扫描 `src/app/api/**/route.ts` 的每个导出方法，必须调用判定或显式登记进 `PUBLIC_ROUTES`；同时扫 `"use server"`，为将来 Server Action 预留同一把锁
- **首个 owner 引导**：`users` 无 active owner 时 `ADMIN_SUBS` 生效并写入本地表；一旦有 owner，环境变量**不再参与授权**。保留逃生舱（owner 全失联时重新生效）与 `npm run admin:grant` 离线恢复脚本。换管理员由此从「改 `.env` 并重启」变为界面操作
- **审计**：新表 `audit_events`，`actor_user_id` **故意不加外键**（用 `actor_sub` 快照），保证删用户后审计仍可读；审计与业务写**同一事务**，失败则业务回滚（与 ADR-012「先记应用日志」的差异）；`library_events` 保留为领域记录，同时写一条审计
- **单机阶段边界**：权限判定、显隐、审计真正生效；`/admin/roles`、`/admin/permissions` v1 只读（4 角色不可自定义，52 格可穷举测试；自定义角色无法穷举，列为升级路径）；多用户数据隔离仍不做
- **ADR-016 两处文案修正**：① 标签上限由「每对象 ≤ 20」改为 **≤ 10**，与需求文档和已实现代码（`MAX_TAGS_PER_OBJECT = 10`）一致，并在验收要点补一条上限用例；② 词表管理入口由「导航栏新增词表项」改为**第二列目录「管理」分组**（管理形态 / 管理标签 → `/admin/vocabulary`），按用户原话「最左侧目录加一个管理区域」落位，路由不变
- **风险**：ADR-019 自带 A1~A7（升级后无人可进后台 / 最后一个 owner 被移除 / `sub` 变更失联 / 审计失败回滚 / Server Action 漏判 / mock 被当生产 / 权限表与代码常量漂移）；原风险清单 R12 标记为已由 ADR-019 决策

## 2026-11-12（与需求 / 设计文档对表：7 条待拍板项裁决）

- **裁决落点**：`12_REQUIREMENTS_V3.md` 的「待对齐项」表 7 条全部结案，写进 `03_DECISIONS` 的附录表，并回填到对应 ADR。词表路由定 `/admin/vocabulary/*`（不采纳 `/admin/vocab/*`，与 `/api/vocabulary` 同词）；首页星图维持 Canvas 2D；未登录首页改为「禁用态搜索框 + 提示」（覆盖 ADR-018 初稿的「不渲染」，已同步改第 2 条与验收第 1 条）；首页内联结果留到 v1.5；标签上限定为 10 个；主题只做 `localStorage` 不做 cookie；「未分类」不作为筛选项
- **权限矩阵按产品口径修正**：初稿给编辑角色开了删除与标签词表写入，与需求文档矩阵（删除 ❌、管理标签词表 ❌）和设计稿 §2.3（非管理员隐藏新增与「管理」）都不符。已改为：编辑有 `object:write`（含归档），无 `object:delete` / `object:export` / 两个词表写权限；批量条按「所含动作权限的交集」显隐
- **审计补 `result` 字段**（ok / error / denied）：沿用需求文档字段表；`denied` 记录 403，由 guard 独立写入，不能因审计写失败而放行
- **信息架构对齐需求文档**：`/admin` 改总览，现有运维三块迁入 `/admin/system`，页面清单为 `objects` / `vocabulary/{formats,tags}` / `users` / `roles` / `system` / `audit` 共 7 个子页；不单开 `/admin/permissions`（权限清单随角色矩阵渲染）
- **CASL 问题结案**：不引入。13 权限 × 4 角色是二维常量表，`includes` 足够；条件式判定（只能删自己的）出现时再评估
- **需求文档回改 2 处**：标签上限的「待确认」注记与待对齐表第 5 条改为「已定 10 个」，消除「建议以 ADR 的 20 为准」这条会让人改回去的指引
- **登记但未改他人正文的 3 处**：词表路由写法、管理员由表决定（`ADMIN_SUBS` 降级为引导）、需求文档「编辑=增删改」与矩阵「删除 ❌」自相矛盾——均在 ADR-019「对齐与差异」里写明结论，正文归 Product / Designer 改

## 2026-11-12（形态与标签词表化第二阶段：界面落地，ADR-016 / ADR-019）

- **新建弹窗**（`create-object-dialog.tsx`）：形态不再读常量，改由 `/api/vocabulary` 的启用项按 `sort_order` 渲染；新增「标签」区（已有标签按使用次数排序、输入即时新建、可点选），资产与作品都可打标签；每对象 ≤10 个、单标签 ≤20 字，超限禁用提交并给行内提示；归一化仍只调用 `src/domain/vocabulary.ts`，前端不重写规则。形态区右上角加「管理」入口（仅管理员，新标签页打开 `/admin/vocabulary/formats`）
- **编辑弹窗**：复用同一套标签控件，读得出已有标签、改得动，保存走 `PATCH /api/objects/[id]` 的 `tags`
- **第二列目录**：新增「管理」分组（仅管理员）——管理形态 / 管理标签，样式与对象 / 分类条目一致，分别指向 `/admin/vocabulary/formats`、`/admin/vocabulary/tags`（ADR-019 定案，不用 `?tab`）；工作台、检索、图谱、管理后台四个目录底部都带这一组
- **管理页**：`vocabulary-page.tsx` 作服务端壳（session、非管理员 403 兜底、词表读取、`AdminDirectory`），两个路由页各自只传 `tab`；`vocabulary-manager.tsx` 负责列表（名称 / 排序 / 使用次数 / 状态）、新增、行内重命名、上移下移、停用启用、删除保护（内置形态与最后一个启用形态不可删，按钮置灰并给原因）与二次确认；删除被引用项收到 409 时弹窗显示引用数量并提供「迁移到…（形态）/ 合并到…（标签）」，标签另有「仅从对象移除」危险路径；空 / 加载 / 错误状态齐备；`vocabulary-manager.module.css` 用设计令牌，≤900px 降为两列
- **列表筛选**：`workspace-filters` 新增 `tag` 参数（`parse` / `buildHref` / `toListObjectsQuery` / 已选 chips），第三列工具条加「标签」下拉（v1 单选 + 全部标签，只列 `usage > 0` 的项并保留当前选中），走服务端 `tag` 参数（按归一化键匹配）
- **全局同步**：5 条 `/api/vocabulary/*` 写路由成功后调用 `revalidateVocabulary()`（首页 / 工作台 / 检索 / 图谱 / 管理后台 / 两个词表页）；弹窗、筛选、详情、列表与导出标签全部读词表；复查后没有页面再用硬编码形态常量，`domain/objects.ts` 仅保留 `SYSTEM_FORMAT_SEEDS` 供迁移种子与测试，并有 ESLint `no-restricted-imports` 守护（问题 53）
- **修掉一个真实缺陷**：管理页上移 / 下移原本按「相邻行 ∓10」算新值，`sort_order` 间隔不足或相等时列表原地不动（问题 54）。改为交换相邻两行，值相等时整表按 10、20、30… 重排后再交换
- **测试**：`tests/lib/workspace-filters.test.ts` 为 `tag` 补 `parse` / `buildHref` / `toListObjectsQuery` 三组用例与 chips 断言，基线上调为 **25 个文件 259 项**，typecheck / lint / test 全绿
- **真实登录实测**（`pakp_test` + 无头 Chromium，1280×800 / 860×1000）：目录管理组与两个入口、新增 → 改名 → 弹窗同步、整表顺序、作品与资产各打一个标签、标签下拉恰好筛出两条、改名后筛选 / 详情同步、合并保留关联、删除被引用形态的 409 → 迁移、两档尺寸无横向溢出、弹窗可滚；控制台仅两处预期 409（问题 57）
- **数据与配置复原**：实测后对象 9（可见 7）/ 形态 7 / 标签 1 / `object_tags` 3，`foreign_key_check` 为空，「未分类」`sort_order` 恢复 999；后台实测需要管理员，曾临时把测试账号 `sub` 加入 `ADMIN_SUBS`，测后已从备份还原并重启
- **未提交、未推送**；未改主题、首页与既有 `/admin` 总览页

## 2026-11-12（后台权限重构：数据层 · 授权层 · 页面，ADR-019 Phase 3）

- **数据层**：新增迁移 `drizzle/0006_admin_rbac.sql` 与六张表 `users` / `roles` / `permissions` / `role_permissions` / `user_roles` / `audit_events`；`audit_events.actor_user_id` 不加外键，只留 `actor_sub` 快照，用户删除后审计仍可读。灌入 4 个系统角色、13 项权限与 27 条角色权限关联，与 ADR-019 表格逐格一致
- **引导语义**：`ADMIN_SUBS` 从「谁是管理员」降级为「没有 active owner 时的首次引导」；`mock` 模式固定 owner；owner 一旦落库，环境变量不再参与授权；全部 owner 丢失时允许重新引导。新增离线恢复通道 `npm run admin:grant -- <sub> [role]`（`scripts/admin-grant.mjs`），语义与 `grantRoleBySub` 一致并写 `user.bootstrap` 审计
- **授权入口**：新增 `src/server/authz.ts`，`requirePermission` 是唯一强制层；`adminGuard` 退化为薄包装；`Session` 增加 `userId` 与 `permissions`（`isAdmin` 仅用于导航显隐）。全部 `/api/**` 路由按权限点重挂：内容读写 / 删除 / 词表写 / 同步 / 解析 / 后台读。新增 `route-guard.test.ts` 扫描每个 `route.ts` 的每个导出方法，缺守卫直接失败；白名单只有 `/api/health` 与 `/api/logto/*`
- **审计**：新增 `audit-service.ts`（`writeAudit` / `recordDeniedAudit` / 游标分页查询）；对象删除、归档、取消归档、跨库迁移与 7 个词表写操作在同一事务里写审计，审计失败整体回滚；403 的 `denied` 记录由守卫独立写入，写失败只记服务端日志、绝不放行；`sync/run` 与 `parse/run` 两个维护动作也补上审计
- **写服务签名**：对象与词表写服务改为 `(db, actor, ...)`，没有 actor 的写入在编译期就无法通过；仓储层保留可选 actor 以兼容只读调用
- **页面**：`/admin` 改为总览（统计、最近失败、服务摘要、常用入口）；原运维三块迁到 `/admin/system`（保留 `#admin-services` / `#admin-storage` / `#admin-owners` 落点）；新增 `/admin/users`（按状态与关键字筛选、改角色、停用/启用、二次确认、`LAST_OWNER` 行内报错）、`/admin/roles`（4 × 13 只读矩阵）、`/admin/audit`（GET 表单筛选 + 游标翻页）、`/admin/objects`（跨账号只读定位，本人内容可跳工作台）。第二列目录改为按权限展开「词表 / 账号 / 运维」三组，四个模块一致；导航栏一级入口改名「系统」
- **状态与降级**：新增 `src/app/admin/loading.tsx`（骨架）与 `error.tsx`（重试）；≤900px 用户表降级为卡片，其余宽表横向滚动；空 / 加载 / 错误状态齐全
- **测试**：新增 `authz.test.ts`（52 格矩阵逐格、401/403、拒绝审计、审计失败不放行）、`audit.test.ts`（同事务回滚、denied、游标分页与筛选）、`user-service.test.ts`（引导、清空 `ADMIN_SUBS`、最后一个 owner、离线授权、目录一致性）、`route-guard.test.ts`（全路由扫描）；基线上调到 **29 个文件 351 项**，lint（0 error）/ typecheck / test 全绿
- **迁移演练与真实执行**：先在 `data/app.db` 副本上跑 0006，确认对象数不变、角色/权限/关联为 4/13/27、`foreign_key_check` 为空；再在真实库执行，`VACUUM INTO` 备份为 `data/app.db.bak-2026-11-12T04-51-44-303Z`，迁移后对象 9 / 作品 4 完全一致。真实账号 `gdv8t04dw4ca` 首次引导成为 `owner`（`user.bootstrap` 审计一条），再次以空 `ADMIN_SUBS` 登录仍是 owner，`system:read` / `user:write` / `audit:read` 守卫均放行
- **未提交、未推送**；未改主题、首页；`03_DECISIONS.md` 未改

## 2026-11-12（银河首页落地：`/` + 导航银河图标，ADR-018 / 设计稿 §4）

- **单画布星图**：新增 `src/components/galaxy-scene.tsx`，一个全屏 `<canvas>` 画完星点 / 星系 / 流星——1600 粒子（移动端 900，低配同窄屏档）、260 星点，粒子初始化预计算进 `Float32Array`，每帧只算一次全局 `cos/sin`，三张预渲染 sprite（白 / 青 / 紫）走 `drawImage` + `globalCompositeOperation = "lighter"`；`requestIdleCallback`（兜底 120ms）后才启动，首屏不等画布
- **盘面与核心**：`resize()` 时预建 disk / core 两个 `CanvasGradient`，绘制顺序为盘面椭圆 → 核心椭圆 → 粒子 → 流星；核心另有 220px CSS 呼吸辉光。首版只画粒子，实测出来是两道细弧线、不像星系，补上这两层后才达到设计稿的「盘面有实体感」（问题 67）
- **纯逻辑抽到 `src/lib/galaxy.ts`**：`resolveGalaxyQuality`（桌面 / 窄屏 / 低配 / reduced-motion 四档）、`isLowPerformanceDevice`、`effectivePixelRatio`、`buildGalaxyParticles`、`buildStarField`、`createMeteor`、`nextMeteorDelay`、`galaxyRotation`，以及首页搜索的 `buildHomeSearchHref` / `resolveHomeSearchSubmit`，全部可在 node 环境单测
- **搜索 v1**：回车走 `router.push('/search?q=' + encodeURIComponent(q))`；空白、纯空格、输入法组合中一律不跳转；`maxLength=200` 与检索页一致；不做内联结果面板。输入框故意非受控，星图初始化前输入不丢字
- **未登录**：搜索框渲染但 `disabled`，占位「登录后可检索内容」，禁用控件上叠一层透明 `button` 指向登录（禁用输入框不派发点击，问题 62）；`navItems` 传空数组，抽屉与把手不渲染，服务端会话判定，页面零 `/api/**` 请求
- **抽屉与把手**：`src/lib/nav-items.ts` 作为唯一数据源（ADR-018 第 4 条），`NavRail` 与首页抽屉都从 `navItemsFor(session.isAdmin)` 读，管理员多「系统」一项；把手是透明触控区 + `::before` 画的半透明三角，移动端触控区 44×56、视觉 22×56；焦点环用不带 `clip-path` 的 `::after` 描边，避免扩大触控区后露出 44px 方框（问题 68）
- **导航 logo**：`Icon` 增加 `galaxy` 图标与 `strokeWidth` 参数，新增 `src/components/galaxy-mark.tsx`（24px 单色描边 / 更大尺寸走渐变）；第一列最上方「三条竖杠」换成银河图标（36px 容器、hover 6°），点击回 `/`；其余导航项与 active 判断未动
- **四级降级**：① `prefers-reduced-motion` → 画一帧静态图后彻底停 rAF；② 低配（≤2 核 / ≤2GB）与窄屏 → 粒子 900、DPR 1.5、30fps、流星 1 颗；③ Canvas 2D 不可用 → CSS 星点 + 静态 SVG 旋臂星系；④ 无 `backdrop-filter` → 不透明玻璃色。每级都保证搜索与抽屉可用；`document.hidden` 停帧、回前台续帧
- **实测**（真实 Logto 会话 + 无头 Chromium，1440×900 / 390×844）：两档 `scrollWidth` 分别为 1440 / 390，无横向滚动；`__galaxyStats` 桌面 `{particles:1600, stars:260, avgFrameMs:1.41, firstFrameMs:2.3}`、移动 `{particles:900, fpsCap:30, avgFrameMs:0.97, firstFrameMs:1.3}`；搜索框回车落到 `/search?q=%E5%86%85%E5%AE%B9%20%E5%A4%8D%E7%9B%98` 并渲染结果页；抽屉开合、焦点进第一项与关闭后归还把手均正常；reduced-motion 档 `mode:"static"`、`meteorsSpawned:0`、辉光动画 `none`；canvas 降级档 `mode:"fallback"` 且星点 / SVG / 抽屉都在；匿名态 `disabled:true`、无把手、`/api/` 请求为 0；控制台零报错。截图见 `docs/screenshots/phase4-home-1440x900.png`、`phase4-home-390x844.png`（另有 reduced-motion / canvas-fallback / anonymous 三张）
- **测试**：新增 `tests/lib/galaxy.test.ts` 23 项（按 q 构造地址与编码、空值 / 组合输入 / 未登录不产生地址、四档画质与像素比夹取、旋转周期、粒子 / 星点 / 流星范围）与 `tests/lib/nav-items.test.ts` 3 项（普通账号 3 项、管理员 4 项、同一只读源）；基线上调为 **31 个文件 374 项**，lint（0 error）/ typecheck / test 全绿
- **未提交、未推送**；`/workspace` 一行未改，未动主题与 `[data-theme]`，`03_DECISIONS.md` 未改；`welcome-page.tsx` 已无引用，随首页上线删除
- **差异待拍板**：设计稿 §4.7 与需求 R5 的抽屉条目写「工作台 / 资产 / 作品 / 图谱 / 检索」，ADR-018 第 4 条要求「抽屉是导航栏镜像」。本期按 ADR 执行，没有另造第二套条目

## 2026-11-12（深空视觉主题 + Three.js 星系首页，ADR-020）

- **首页背景换代**：Canvas 2D 星图 → **three.js 0.187.0**（`@types/three` 0.187.0，唯一新增运行时依赖）。`src/lib/galaxy-three.ts` 用自定义 `ShaderMaterial` 画点精灵（additive、按距离衰减、每粒子随机相位闪烁），五层粒子——旋臂 / 核球 / 盘面雾光 / 暗尘带（正常混合，压在旋臂上刻出尘带）/ 背景星场——外加两层 billboard 辉光与一张盘面椭圆柔光；场景层级固定 `pivot → root → tilt → spin`，视差与呼吸、构图、盘面倾斜、自转各归一层
- **参数中心 `src/lib/galaxy-config.ts`**：配色取样（深空黑 #050408、核球暖白 #FFF7E6、金 #E9C08A、尘埃棕 #8A6E5A、灰紫 #7E718C、暗紫 #4A3F57）、相机（fov 34°、tilt 64°）、桌面 / 移动两套构图、亮度 1.78、视差 1.4° / 520ms、呼吸 26s ±0.32°、闪烁、尘埃透明度 0.24、两档预算（high 46300 / balanced 17560）、DPR 上限 2 / 1.5、帧率上限 60 / 30、静态图路径与尺寸。组件、着色器、CSS 不写裸数值
- **运动**：自转 90 秒 / 周（配置项，需求区间 60–120）；鼠标视差带阻尼，触屏忽略；`prefers-reduced-motion` 关闭全部动画
- **三段降级**：`webgl` → `poster` → `fallback`。WebGL 探针失败、上下文创建抛错、`?still=1`、`prefers-reduced-motion` 全部不建场景、零 rAF；静态图加载失败由 CSS 星点 + 暖金星云兜底
- **静态图自己出**：新增 `/galaxy/poster` 渲染舞台与 `scripts/phase5-capture.mjs poster`，无头 Chrome 以 1920×1080 / 1170×2532 渲染同一套场景后截帧转 JPG——`public/galaxy/galaxy-1920x1080.jpg`（177KB）、`galaxy-1170x2532.jpg`（125KB），均 ≤400KB、无文字水印。**未使用参考图**（`docs/reference/galaxy-reference.png` 右下有第三方水印）
- **全局主题重写 `:root`**：三档文字、五级表面（`--void-deep` → `--surface-3`）、描边 / hover、间距补档 `--sp-14/16/20`、深色阴影、`--focus` 暖金；`html { color-scheme: dark }`；`body` 改为固定渐变——一层星点 + 一层极淡暖金 / 灰紫光晕，作为全站统一底。品牌绿整套换暖金，`--green-*` 保留为金阶别名（映射表见 ADR-020），避免 107 处引用一次性全改
- **`[data-surface="cosmic"]` 重建**：青紫霓虹 → 暖金 / 尘埃棕 / 灰紫；删除旧的星云光斑与核心辉光两层 DOM（体积光改由 WebGL 承担），只留 `poster / canvas / fallback-stars` 三层
- **子页面统一深空**：导航栏、目录、记录列表、详情、编辑器、检索、图谱、后台、登录全部改深色；逐处修掉硬编码浅色——品牌徽标、主按钮文字、危险按钮、骨架屏、滚动条、遮罩、提示条、标签描边、作品进程圆点等；焦点环统一暖金，hover 只改描边 / 底色 / 阴影
- **可访问性**：正文级文字 ≥4.5:1、大字号与图标 ≥3:1；新增 `scripts/check-contrast.mjs`（`npm run check:contrast`）直接从 `:root` 取值计算 28 组配对，全部通过。据此把危险按钮 hover 从 `#bd533d` 调深到 `#b54a35`（白字 4.32:1 → 4.83:1），并把 `:root` 注释里过期的对比度数字改成实测值
- **截图中发现并修掉的两处布局问题**：① 工作台「作品进程」轨道原为 4 列 `min-width: 680px`，在 ~430px 卡片里被横向裁切 → 改 2×2 网格并重画连接线；② 移动端星系核心被搜索框压住 → `centerY` 0.38 → 0.44，并重出两张静态图
- **首页搜索提示不可读**：提示文案压在星系核心上几乎看不见 → 给搜索组加暗色径向暗角、提示文字改用主文字色 + 深色文字阴影（只动视觉，搜索 / 抽屉 / 登录逻辑未改）
- **实测读数**（`node scripts/phase5-capture.mjs probe`，无头 Chrome + SwiftShader）：桌面 1440×900 首帧 29.9ms / 平均 1.36ms/帧 / 46300 粒子 / DPR 1；移动 390×844 首帧 18.9ms / 平均 0.99ms/帧 / 17560 粒子 / DPR 1.5；两档 `scrollWidth == innerWidth`，无横向滚动、无滚动条；`prefers-reduced-motion` 下 `mode=poster`、`rafCalls=0`；切走标签页 700ms 内帧数 51 → 51、`rafActive=false`、`paused=true`；禁用 WebGL 时 `mode=fallback`、1920×1080 静态图可见、canvas 透明度 0
- **截图**：`docs/screenshots/phase5-*` 共 15 张——首页（桌面 / 移动）、首页静态降级、禁用 WebGL、抽屉、登录、工作台（桌面 / 移动）、详情、编辑器、检索（桌面 / 移动）、图谱（桌面 / 移动）、后台；全部页面零 console 错误，移动端无横向溢出
- **测试**：`tests/lib/galaxy.test.ts` 随 3D 实现重写（23 → 38 项），修正三处仍按旧粒子预算与旧移动构图写的断言；全量 **31 个文件 392 项全绿**；`npm run lint` 0 error（16 条既有未使用变量警告）、`npm run typecheck` 通过。`eslint.config.mjs` 增加 `.next-mock/**` 忽略，避免验收实例的构建产物被当成源码扫描
- **未提交、未推送**；未改业务逻辑、未改数据库、未碰真实库数据；开发服务器 3000 保持可用。验收用的第二个实例（`AUTH_MODE=mock`，3101，`NEXT_DIST_DIR=.next-mock`，DB 为副本）用完即停

## 2026-11-12（Phase 5b 返工：四套主题、首页构图下移偏左、星系翻面）

- **用户问题**：首页星系「太高」、搜索框偏下；主题切换入口消失、之前的浅色主题被删。本轮要恢复主题系统并把星系下移、偏左，最后按用户看截图后的追加要求翻到背面观看。
- **四套主题**：`galaxy`（深空银河，默认）/ `pine`（Phase 5 前浅色，颜色逐项取 `git show HEAD:src/app/globals.css` 原值）/ `sand`（暖沙，设计稿 §3.2）/ `midnight`（午夜蓝，设计稿 §3.2）。`<html data-theme>` + `:root` 兜底 galaxy；三个覆盖块只改语义层与旧别名，各自带 `color-scheme`
- **切换与持久化**：新增 `src/lib/theme.ts`、`src/components/theme-switcher.tsx`；`layout.tsx` 的 `<head>` 内联脚本在首帧前读 `localStorage["pakp.theme"]`，无脚本 / 非法值回落 galaxy。入口为侧栏底部头像与首页右上角头像；面板 2×2 网格（4 个 8px 色点 + 名称 + 勾选），移动端底部纵向抽屉。键盘 Tab 循环 / 方向键即时切换 / Enter / Esc 关闭归还焦点 / 点击外部关闭
- **逐页去写死深色**：约 30 处裸色值改为 token；新增 `text-on-dark*`、`rail-active-fg`、`accent-hover`、`accent-contrast` 等语义令牌。`scripts/check-contrast.mjs` 改为逐主题解析，23 组配对在四主题下均通过
- **首页构图**：桌面 `centerX 0.39`、`centerY 0.62`；移动 `centerX 0.42`、`centerY 0.60`；`fill / rollDeg` 未动。搜索组 `top: 32vh`（移动 `32dvh`），搜索框中心实测 43.8% / 43.4%，在星系上缘之上
- **翻面观看**：新增 `GALAXY_CONFIG.facingDeg = 180`，层级改为 `pivot → root → facing → tilt → spin`；旋臂、核球、薄雾、尘带一起左右镜像、缠绕方向反转、盘面倾角镜像，`spinSign` 让自转看起来仍是同一转向；poster 与 WebGL 共用
- **更密的六臂**：2 主臂 + 4 次臂（每 60°），主臂占 57% 粒子；`SPIRAL_TURNS 0.62 → 0.58`，补 52% 贴臂薄雾与更亮盘光。预算 high 合计 **58600**（34000 / 9000 / 6000 / 8500 / 1100），balanced 合计 **23660**（14000 / 3600 / 2400 / 3200 / 460）；`window.__galaxyStats` 口径未变
- **poster 重出**：`public/galaxy/galaxy-1920x1080.jpg` 201KB、`galaxy-1170x2532.jpg` 154KB
- **实测**：11 项主题回归全过；桌面核球质心 `webgl 38.9/62.1`、`reduced-motion 37.6/62.0`、`no-webgl 37.6/62.0`；移动 `42.0/59.9`、`41.9/59.9`、`41.9/59.9`；无横向溢出、顶栏不重叠、提示在视口内、控制台零报错。主题切换 10 项全过，含不刷新、滚动 115 保持、刷新保持、强刷 10 次首帧均为 pine、首页不随工作台主题变色
- **截图**：`docs/screenshots/phase5b-*` 共 30 张——首页新构图（桌面 / 移动）、首页静态降级、抽屉、登录；工作台 / 详情 / 检索 / 图谱 / 后台的 galaxy 与 pine，编辑器补 galaxy 一张；sand、midnight 工作台；主题菜单侧栏 / 首页 / 移动抽屉
- **测试与质量门**：新增 `tests/lib/theme.test.ts` 10 项，`galaxy.test.ts` 补观察面断言并修正旧 centerY 方向断言；**392 → 403 项**、32 个文件全绿；lint 0 error（16 条既有 warning）、typecheck 通过、四主题对比度全过
- **未提交、未推送**；未动业务逻辑与数据库，`03_DECISIONS.md` 未改（留给 Architect 补 ADR）；开发服务 3000 保持可用；截图用的 `AUTH_MODE=mock` 验收实例为 3101，数据库为副本

## 2026-11-12（ADR-021 契约对表：token 三层 129 名 · check-theme 规范）

- **起因**：Phase 5b 落地后，`globals.css` 的四个主题块与 ADR-021 第 5 条正面冲突——ADR 写「契约冻结 85 名、不再引入 `--bg` / `--accent*`、ADR-017 语义层作废」，实现里 `--bg` 与 `--accent*` 共 11 个名字已定义且被引用 89 处
- **裁定：选「承认语义层属于主题契约」**（不是回退改名）。四条依据：① 四主题里 `--accent*` 与 `--gold-*` 并非同色异名——sand 的 `--accent-text` 比 `--accent` 深一档，midnight 的填充 / 文字 / hover 三档分离（#2563eb / #7cb6ff / #1d4ed8），合并会抹掉三组对比度关系；② 依赖方向与旧结论相反，实现里 `--green-600: var(--accent-text)`，`--accent*` 才是值源；③ 回退要动 4 块 × 11 声明 + 89 处引用，收益为零；④ `13_DESIGN_V3.md` §3.3 本来就把这批名字列为「语义层（新增）」，分叉的是旧 ADR 文本
- **契约数字更正**：实测 `:root` 基础层 31（几何）+ 四主题块各 98（集合完全相等）= **129 名**。旧文本的「85 = 54 主题 + 31 几何」「35 共有 + 19 新增」是人工统计漏计（`--ok-bg: …; --ok-fg: …` 一行两声明只算一个，且漏计把规则区字面量提成 token 的那批）；`--sidebar` 也未删，保留为别名
- **新增统一口径**：L1 几何只在 `:root`、L2 主题语义四块全量、L3 兼容别名只 `var()` 回指；`--green-*`（152 处引用）/ `--gold-*`（9 处）冻结不再新增；**唯一真相源规则**——四主题下取值恒等的两个名字只允许出现在登记表（当前仅 `--surface-1 ≡ --white`、`--on-gold ≡ --accent-contrast` 两组）
- **`scripts/check-theme.mjs` 规范**：8 条硬失败（缺块 / 集合不等 / 空值 / 层位错误 / 别名悬空 / 重复表达 / 字面量基线 / TS 侧零色值）、退出码 0-1-2 分级、`npm run check:theme` 命名、接入 `07_PLAYBOOK` §5.1 提交前清单。**脚本本身仍未创建**
- **顺带纠正的文档漂移**：`--page-backdrop` → 实际的 `--app-bg-color/image/repeat/size` 四 token；`check:contrast` 实为 4 × 23 = 92 组（原文 4 × 28）；`theme-menu.tsx` / `themes.ts` → 实际的 `theme-switcher.tsx` / `theme.ts`；ADR-022 与图谱小节里对「85 名契约」的引用同步改为 129 名
- **登记未完成项（不在本轮改代码）**：① `check-theme.mjs` 未创建；② `THEME_BOOTSTRAP` 未做旧键 `theme` → `pakp.theme` 迁移；③ `THEME_META.swatch` 在 TS 里硬编码 16 个色值，违反第 9 条「色点只来自 CSS」（规范 E8 会把它断言为零，需移到 `.theme-swatch[data-theme-id]`）
- 只改 `docs/03_DECISIONS.md` 与 `docs/05_CHANGELOG.md`；未动代码、未提交

## 2026-11-12（Phase 5c 构图微调：星系放大、上移、向水平中心收 20%，边缘柔化）

- **起因**：使用者回看首页截图，反馈星河「又偏下了」，要求再放大、并往水平居中位置调 20%。只动构图参数与产物，不动几何、粒子预算与朝向
- **构图（`src/lib/galaxy-config.ts`）**：桌面 `centerX 0.39 → 0.412`（0.39 + 0.2 × 0.11）、`centerY 0.62 → 0.55`、`fill 0.42 → 0.50`；移动 `centerX 0.42 → 0.436`、`centerY 0.60 → 0.55`、`fill 0.50 → 0.56`。`rollDeg -14 / -22`、`facingDeg 180`、六条臂与两档粒子预算全部未动
- **边缘柔化**：直径 100%（桌面）/ 112%（移动）视口宽后，旋臂外缘必然越界。`globals.css` 的 `.galaxy-scene` 三层（静态图 / canvas / CSS 星点）统一加 `clamp(36px, 6vw, 88px)` 四边遮罩，让旋臂在贴边处淡出；三层同一份遮罩，任何降级路径边缘一致
- **静态图重出**：`galaxy-1920x1080.jpg` **214KB**、`galaxy-1170x2532.jpg` **178KB**（均 ≤400KB）
- **三路径位置一致（实测 `measure`）**：桌面 1440×900 核球亮度质心 `webgl 41.1%, 57.6%` / `reduced-motion 39.9%, 57.6%` / `no-webgl 39.9%, 57.7%`，最大偏差 **1.2 个百分点**（x）、0.1（y）；移动 390×844 `43.9%, 56.2%` / `43.6%, 55.8%` / `43.6%, 55.8%`，最大偏差 0.4。两档均无横向溢出、搜索组不与顶栏重叠、控制台零报错
- **亮核与搜索框的间距（像素实测）**：搜索框底边 426px / 900（47.3%）、394px / 844（46.7%）；亮核（92% 峰值阈值）上沿 496px（55.1%）/ 463px（54.9%），**净空 70px / 69px**。75% 阈值下的亮斑外沿 52.9% / 53.5%，也仍在搜索框下沿之下
- **边缘实测**：桌面左缘逐列均值 5.7 → 13.8（40px 内单调上升）、下缘 6.5 → 16.2、上缘 6.4 → 16.5，均为柔化带内的衰减，没有亮度台阶
- **测试**：`tests/lib/galaxy.test.ts` 更新三处位置断言（0.412 / 0.436 / 0.55），改「竖屏 centerY 更靠上」为「两档一致」，新增 2 项——星盘直径与 fill 的关系、亮核上沿与搜索框下沿的间距；基线 **403 → 405 项**，32 个文件全绿
- **工具**：`scripts/phase5-capture.mjs` 新增 `home` 命令，只拍首页桌面 / 移动 / 禁用 WebGL 三张（前缀 `SHOT_PREFIX`，默认 `phase5c`）
- **截图**：`docs/screenshots/phase5c-home-galaxy-desktop.png`、`phase5c-home-galaxy-mobile.png`、`phase5c-home-static-galaxy-desktop.png`
- 未提交、未推送；`03_DECISIONS.md` 未动（ADR-021 由 Architect 维护）

## 2026-11-12（ADR-023 / ADR-024：分类词表统一与检索模糊查询）

- **起因**：使用者第 5 轮反馈四条——编辑时分类 / 标签应为「左侧选已有 + 右侧自定义」、系统页「管理形态」与编辑「分类」必须同名、新建弹窗缺分类区、首页搜索至少要支持模糊查询并参考旧项目顶栏搜索
- **ADR-023**：废止「作品形态 / 自由文本分类」双轨，`work_formats` 升级为 `categories`（新增 `normalized` 唯一键），`objects.format` → `objects.category_code`，自由文本值折叠进同一词表（主值入分类、其余转标签，保证不丢数据）；分类单选（作品必填、资产可空）、标签多选；给出迁移 SQL 骨架、验证查询、留档表与回滚路径；命名矩阵覆盖 33 处代码 / 路由 / 权限 / API / 文档；内联创建向 `object:write` 开放，并收紧「保存时静默建标签」
- **ADR-024**：词法层用 SQLite `instr` 子串匹配（标题 / 描述 / 分类 / 标签），新增 `title_norm` / `description_norm` 影子列，支持字段前缀 / 引号短语 / `-` 排除，明确不支持 `OR` / 括号 / `~`；对象级六级权重排序与去重；与 RAGFlow 语义并行混合、3s 超时降级、`threshold` 只作用于语义；`/api/search` 增量扩展 `mode` / `lexical` / `semantic` 状态；首页 200ms 防抖预览 8 条、IME 与键盘完整
- **实测基线**：`npm test` 32 文件 / 405 项全绿；`data/app.db` 3 个对象（2 作品 `article`、1 资产）、自由分类仅 1 值「学习」、标签 0
- 只改 `docs/03_DECISIONS.md` 与 `docs/05_CHANGELOG.md`；未动 `src/`、未提交

## 2026-11-13（Phase 6A：ADR-023 分类统一落地）

- **数据层**：`drizzle/0007_categories.sql` 用重整表迁移把 `work_formats` 升级为 `categories`、`objects.format` → `category_code` 外键；自由文本分类折叠进同一词表（主值入分类、其余转标签），旧值留档在 `objects_category_legacy_backup`；权限键改名 `vocabulary:category:write`，owner / admin 授权保留。`PRAGMA foreign_keys = OFF` 放在事务外（事务内是空操作，否则重建 `objects` 直接失败）
- **迁移演练**：新增 `scripts/rehearse-categories-migration.mjs`，`VACUUM INTO` 备份 → 临时副本 → `migrate()` 连跑两遍 → 核对对象数 / 作品无空分类 / 无失联 code / `normalized` 唯一 / 自由值有归宿 / 旧 format 全在词表 / 留档行数 / 外键自检 / 权限键与授权。`app.db`、`dev.db` 均 `ok: true`
- **真实库**：先停开发服务再迁移。`app.db`：对象 5（2 作品 `article`、3 资产空分类）不变，分类 7，标签 1 → 2（「学习」转标签），外键自检为空；`dev.db`：对象 3（2 作品 `course`、1 资产）不变，分类 7。备份 `data/backups/2026-11-12T16-01-11/{app.db,dev.db}` 与同名 `.report.json`
- **界面**：分类改单选选择器（过滤 + 固定「＋ 自定义」），标签多选；自定义小弹窗复用词表接口，分类同名启用项复用、停用项 409 `CATEGORY_ARCHIVED` 不复活；新建弹窗补上分类区，与编辑弹窗同为「类型 → 标题 → 分类 → 标签 → 放在哪里 → 说明」。分类选择规则抽到 `src/components/vocabulary-selection.ts` 并单测
- **修掉的 bug**：自定义小弹窗原先渲染成 `<form>` 嵌在新建弹窗的 `<form>` 里，React 报 hydration 错误、回车会误提交外层表单；改为 `div[role=group]` + 手动回车提交
- **命名**：界面 / API / 权限 / 路由统一为「分类」；`/api/vocabulary/formats*`、`/admin/vocabulary/formats` 只做 308 跳转；管理页标题改「管理分类」；`作品形态 / 管理形态 / 新增形态 / 形态列表` 在仓库内清零（ADR 与历史日志除外）
- **测试**：新增 `tests/components/vocabulary-selection.test.ts`、`tests/server/category-consistency.test.ts`；重写迁移与服务层用例；`npm test` **34 文件 / 420 项全绿**，`typecheck` 通过，`lint` 0 error（既有 warning 保留）
- **截图**：`docs/screenshots/phase6a-*` 7 张（新建桌面 / 移动、分类与标签自定义、编辑、分类管理页、详情），零 console 错误、移动端无横向溢出；脚本 `scripts/phase6a-capture.mjs`
- **未做 / 未验证**：首页搜索模糊查询（ADR-024）留到下一轮；真实 Logto 账号下的新建 / 编辑全流程未复测（截图为 mock 身份实例）；未提交、未推送

## 2026-11-13（Phase 6B：ADR-024 检索模糊查询与语义混合）

- **起因**：使用者第 4 条反馈——首页搜索至少要支持模糊查询，参考旧项目顶栏搜索再优化。ADR-024 已定稿，本轮按原文全部实施；`03_DECISIONS.md` 未改
- **影子列与归一化**：`drizzle/0008_search_norm.sql` 给 `objects` 加 `title_norm` / `description_norm` 与 `objects_owner_scope_idx`；NFKC → 空白折叠 → trim → 小写只由一个 `normalizeSearchText` 负责，写路径、`backfillSearchNorm`、SQL 参数、内存打分完全同源，SQLite 侧不做 NFKC。原因：CJK 没有空格分词，FTS5 的 trigram 分词器又要求 ≥3 字，两字中文查不到，所以用 `instr()` 子串匹配 + 影子列
- **迁移**：`scripts/rehearse-search-migration.mjs` 先 `VACUUM INTO` 备份再在副本上演练 0008 + 回填，核对对象数、两列、索引、空值、`description` 一致性、外键、抽样归一化；两份真实库（`app.db`、`dev.db`）演练通过后才执行，各自留 `.bak-<时间戳>` 备份，迁移后 `missing = 0`、外键自检为空
- **语法与排序**：空格 AND / `AND`、`"短语"`、`title:` `desc:` `category:` `tag:` 与中文同义前缀、`-` 与 `NOT` 排除；`OR` / 括号 → 400 `QUERY_SYNTAX` + `details.position`；`~` 按字面量并提示一次；未知 `x:` 当普通文本；未闭合引号报位置；不足 2 字回空结果 + 提示。六级权重（100 / 80(+10 前缀) / 70 / 65 / 50 / 20），对象级去重，最多 500 条并给 `truncated`
- **`/api/search`**：新增 `mode=lexical|semantic|hybrid`；hybrid 词法与 RAGFlow 并行，语义 3 秒硬截止，超时只回词法并标 `semantic.status=timeout`（页面中性提示，不报错）；`threshold` 只影响语义；`total` 改为去重后的对象数；响应增量加 `source` / `score` / `matchedFields` / `chunkCount` / `highlightTerms`，旧键保留可空读，`mode=semantic` 的旧输出顺序不变
- **首页内联预览**：新增 `src/lib/search-preview.ts`（纯函数：可否请求、防抖器、请求令牌、键盘下标、响应清洗）与 `src/hooks/use-search-preview.ts`；≥2 字、200ms 防抖、`AbortController` + 序号丢弃、IME 合成期不请求、只打 `mode=lexical&limit=8`；下拉显示高亮 / 分类 / 标签 / 来源与「共 N 条 · ↑↓ 选择 · 回车查看全部」，`aria-combobox` 语义完整，点击外部关闭，登出禁用，移动端整宽且不盖输入框
- **`/search` 页**：对象级单一列表 + 来源徽标；语法错误在输入框下方显示原文、金色位置箭头与「第 N 个字符附近」，服务端前置解析因此不发请求；阈值标签写明「仅影响语义结果」；语义不可用给中性提示；截断时提示收窄范围。修掉一处布局问题：错误块原先挤在 flex 查询字段里被压窄，改为 `flex: 1 0 100%` 整行
- **压测（`PERF=1`，1 万对象）**：写入 2236ms；词法 p95 11.51 / 6.74 / 12.12 / 7.17 / 8.26 ms（≤60），预览 8 条 p95 4.71 / 3.83 / 6.14 / 4.04 / 3.63 ms（≤30）；候选查询走 `objects_owner_scope_idx`；语义挂起实测 3020ms 降级、词法 10 条按时返回
- **测试**：新增 `tests/lib/search-query.test.ts`、`tests/lib/search-preview.test.ts`、`tests/server/lexical-search.test.ts`、`tests/perf/search-bench.test.ts`，重写 `tests/server/search-service.test.ts`，扩展 `tests/lib/search-params.test.ts`；`npm test` **37 文件 484 项全绿**（另有 3 项基准默认跳过），`typecheck` 通过，`lint` 0 error（15 条既有 warning）
- **截图**：`docs/screenshots/phase6b-*` 5 张（首页下拉桌面 / 390×844、无结果、语法错误、`/search` 结果），零 console / page 错误、无横向溢出；脚本 `scripts/phase6b-capture.mjs`
- **未验证 / 遗留**：截图在 mock 身份实例上完成；移动端只验证渲染，未实测触摸与软键盘；RAGFlow 侧只用假网关与挂起网关验证；`instr` 全表扫描在 10 万级前要重新评估。未提交、未推送，开发服务 3000 已恢复为 `AUTH_MODE=logto` 指向 `data/app.db`

## 2026-11-13（Phase 6C：ADR-021 三处尾巴清零）

- **起因**：ADR-021 收尾时登记了三件未完成项——`check-theme.mjs` 未创建、色板 16 个 hex 硬编码在 `theme.ts`、`THEME_BOOTSTRAP` 未做旧键迁移。本轮全部落地；ADR 原文的 E1–E8 编号与含义为准，规则未增删，`03_DECISIONS.md` 未改，未提交、未推送
- **`scripts/check-theme.mjs`**：按 E1–E8 实现缺块 / 集合不等 / 空值 / 层位错误 / 别名悬空 / 重复表达 / 字面量基线 / TS 零色值八条硬失败，外加自写的块解析（`@media` 等嵌套规则按选择器展开、一行多声明可切）。失败信息带主题、token 与 E 编号，退出码 0 成功 / 1 违规 / 2 用法或读文件错误；被 import 时不自动执行。`package.json` 增 `check:theme`，`verify` 改为 `check:theme → check:contrast → typecheck`。真实 `globals.css` 输出：四块各 `98 tokens PASS`，汇总 `129 名（31 几何 + 98 主题）· 4 块集合一致 · 0 失败 · 字面量 26`
- **基线口径差异（已核实，不改 ADR）**：ADR 写 `BASELINE = 20`，实测迁移前 28。多出的 8 个是 Phase 5c 边缘柔化给 `.galaxy-scene*` 三层遮罩加的 `#000`（ADR 写于柔化之前）；本轮又清掉 2 个，脚本常量取 `26 = 20 + 8 − 2`，算式写进常量注释。是否回写 ADR 由 Architect 决定
- **色板去 hex**：删掉 `THEME_META.swatch`（4 主题 × 4 色点的 16 个 hex），`ThemeMeta` 只剩 `id / name / hint`；`theme-switcher.tsx` 的色点容器加 `data-theme={item.id}`，四个圆点读 `var(--bg)` / `var(--surface)` / `var(--accent)` / `var(--text-1)`。跨主题预览靠 `[data-theme]` 作用域而非第二套常量。顺带两处：圆点边框改 `color-mix(in srgb, var(--text-3) 45%, transparent)`，窄屏弹层遮罩改 `color-mix(in srgb, var(--dialog-backdrop) 42%, transparent)`
- **视觉零变化的证据**：`scripts/phase6c-capture.mjs`（CDP，不引 puppeteer）逐主题打开头像菜单，读 16 个圆点的计算色与迁移前 hex 逐一比对，全部相等；截图 `docs/screenshots/theme-swatches-{galaxy,pine,sand,midnight}.png` 及 `-panel.png` 四张菜单特写，零 console / page 错误
- **旧主题键迁移（事实先行）**：`git rev-list --all` 共 39 个提交，`git grep localStorage <每个提交> -- 'src/*'` 全空，`theme.ts` 与首帧脚本都是本轮新增文件——即旧键 `theme` 在这份代码库里**从未被写入过**，没有真实数据要迁移。仍按 ADR-021 第 10 条实现防御式兼容：`pakp.theme` → 旧键 `theme` → 默认 `galaxy`；旧键仅在「新键缺席且值合法」时采用，采用后立刻回写新键并删除旧键；两键并存时新键优先（新键非法也不回退旧键），旧键一律删除。`resolveStoredTheme` 与内联脚本同一口径，切换器仍只写新键
- **测试**：新增 `tests/scripts/check-theme.test.ts` 15 项（内联 CSS 夹具覆盖 E1–E8 与解析边界，不读真实文件）与 `tests/lib/theme.test.ts` 的 8 项（旧键四组合 + 两个非法分支 + 口径一致性 + 脚本常量）；`npm test` **38 文件 507 项通过**（3 项基准默认跳过），`typecheck` 通过，`lint` 0 error（15 条既有 warning），`check:contrast` 23/23
- **未做 / 未验证**：`src/**` 里剩余的 hex 全在 `galaxy-config.ts` / `galaxy-three.ts` / `galaxy-mark.tsx` 的宇宙与 WebGL 兜底色，属 E8 范围外，按「本轮不动图谱」的约定保留；截图为 mock 身份实例，真实 Logto 会话下未复测；旧键迁移按「无需迁移 + 防御兼容」记录，不写成「已完成数据迁移」

## 2026-11-13（ADR-021 字面量基线回写 + ADR-022 附录 v1.2）

- **起因**：Phase 6C 收尾时留了两件待裁决的事——ADR-021 写 `BASELINE = 20`，脚本实测 26；ADR-022 开工前审查指出三处冻结接口缺口（性能读数没有回路、世界半径没有归属、边压暗没有单一来源）。本轮只改文档，未动代码、未提交
- **ADR-021 · E7 基线 20 → 26**：核对 `scripts/check-theme.mjs` 常量与 `globals.css` 实测，`26 = 18 处真实颜色 + 8 处遮罩停靠点`。8 处是 Phase 5c 给 `.galaxy-scene > .galaxy-poster / .galaxy-canvas / .galaxy-fallback-stars` 加的四周羽化遮罩（`globals.css:5330-5337`，`mask-image` 与 `-webkit-mask-image` 各 4 个 `#000`），**只取 alpha 通道、不是配色**，因此明文禁止改成主题令牌；另 2 处由 Phase 6C 的 `color-mix` 清掉（`.theme-option-dots i` 描边、`.theme-switch-layer` 窄屏遮罩）。旁证：迁移前实测 28 = 20 + 8，与 ADR 初版互相印证。同步改了 §4 关系表、验收 10 与风险 B11
- **ADR-021 · 已落地项回写**：状态行、第 9 条（`THEME_META.swatch` 去色值）、第 10 条（旧键兼容）、E8（`theme.ts` 零 `#hex`）由「未实现」改为「已实现」，并注明旧键在 39 个提交里从未被写入、属防御式兼容而非数据迁移；B11 关闭
- **ADR-022 · 附录 A 升 v1.2**：A7 加 `onStats`（每 30 帧发布，B 测量、A 决定档位，`tier` 仍只读传入）；A3.1 冻结 `SIZE_WORLD_RADIUS`（`s/m/l/xl → 1.9/2.5/3.3/4.4`，布局算、渲染读，2D 的 `clamp(5 + 3.1 × √degree)` 不合并）；A4 的 `GraphHighlight` 加必填 `dimmedEdges`；A6 补该用例并把计数改为「冻结当天现测」
- **ADR-022 · 正文三处回写**：§4 节点/边字段按 A2 对齐（无 `radius`、`colorToken` 而非 `colorVar`、边无 `relation`）；§6 边 draw call 由「1–2」改为 3 组（合计正好 8，零余量）；§14 改为新增 6 个测试文件，基线以冻结当天 `npm test` 为准（2026-11-13 现测 38 文件 / 507 项）
- **未做 / 未验证**：未改任何代码；`npm run check:theme` 只读 `globals.css` 与 `theme.ts`，结果不受本轮影响；ADR-022 两线仍未开工，`onStats` 与 `dimmedEdges` 尚无实现可对接

## 2026-11-13（Phase 6D-1：图谱冻结件与 maxNodes 契约）

- **起因**：ADR-022 附录 A 升到 v1.2 后，A 线按分线表先落三个冻结件，`npm test` 绿后接口冻结，再开 2D / 3D 两条线。本轮只做冻结件与数据契约：`globals.css`、`graph-explorer.tsx`、`/graph` 的视觉与交互未动；未提交、未推送，`03_DECISIONS.md` 未改
- **`src/lib/graph-model.ts`**：`buildGraphViewModel` 把 LightRAG 子图 → 无坐标的 `GraphViewModel`。类型映射（六类 + 未知落 other，NFKC + 小写关键词）、关系名派生（`<SEP>` 段首词 → 首行 12 字 → 「相关」）、度数（去重后的边两端计数）、BFS hop（中心 0、不可达 3）、`size` 四档、`shortLabel` 中心 12 / 其余 10 按码点截断、同 id 去重、自环 / 悬空边只计数、平行边合并成 `weight`、边 id 用 U+0001 连接、固定排序
- **`src/lib/graph-quality.ts`**：`selectGraphMode`（webgl × reduced-motion × 移动 × 节点数 × URL → 3d / 2d / list）与三档预算（150/300/12/1 · 300/600/24/1.5 · 600/1200/40/2），只降不升；`resolveGraphDpr` 夹 DPR；`decimate` 保留中心 / keepIds / 全部 1 跳，余额按度数补齐 2 跳
- **`src/lib/graph-selectors.ts`**：`selectGraphHighlight` 只算一次邻域与补集，`GraphHighlight` 带必填 `dimmedEdges`；`findShortestPath` 走 BFS；选中不进模型
- **`maxNodes` 契约**：`GET /api/graph` 新增可选 `maxNodes`（50–600、默认 150），校验只在 `resolveGraphMaxNodes()` 一处，路由传原始串；`/graph` SSR 预取显式带默认值，避免首屏与客户端两个规模。截断按 `received >= requestMaxNodes` 单向推断
- **与 ADR 附录的三处对齐差异**：`GraphNode.hop` 单列 `GraphNodeHop`（0–3，BFS 中心为 0）；`GraphBuildInput` 增可选 `statusFailed`（`status: null` 无法区分「失败」与「未请求」）；`selectGraphMode` 的 `tier` 由函数内部算，不接 §10 的 `tier` 入参
- **测试**：新增 `tests/lib/graph-model.test.ts`（31）、`graph-contract.test.ts`（12）、`graph-quality.test.ts`（23）、`graph-selectors.test.ts`（14）；`npm test` **42 文件 587 项通过**（另 3 项基准跳过），`typecheck` 通过，`lint` 0 error（14 条 warning）
- **未做 / 未验证**：2D / 3D 渲染器、`layoutGalaxy3d`、graph token 块、`error.tsx`、fiber 依赖、`__graphStats` 均未开始；新契约只经单测，未在真实 LightRAG 上验证 `?maxNodes=`；本轮不改界面，未做浏览器复看

## 2026-11-13（Phase 6D-2：图谱 2D 聚焦阅读 + 3D 布局 + 验收截图）

- **起因**：6D-1 冻结了 `GraphViewModel` / `GraphHighlight` / `selectGraphMode` 三个契约后，本轮把它们接成可用界面：2D SVG 舞台、3D 星系布局（渲染仍为桩）、容器与 URL 契约、无障碍、验收截图脚本。收尾时按 Architect 审查意见做了一轮最小修复（六条阻断项 + 风险项），没有顺手重构；`03_DECISIONS.md` 未改，未提交、未推送
- **2D 布局 `src/lib/graph-layout-2d.ts`**：力导布局（中心固定圆心、1/2 跳按环种点、锚点 pinned 后夹进 padding）、`placeLabels` 标签避让；`layoutTicksForNodeCount` 按规模给 tick 预算（300 / 180 / 120 / 60），600 节点实测约 350ms；`anchorsForSize` 在画布尺寸变化时丢弃旧锚点
- **2D 舞台 `src/components/graph/graph-stage-2d.tsx`**：纯 SVG，只消费 view + highlight；单击选中 / 双击聚焦 / 拖拽平移 / 滚轮与双指缩放 / Shift+单击选路径；键盘 Tab 进入、方向键空间移动、Enter 选中、F·Space 聚焦、Esc 取消、+ − 0 缩放与适配；首帧尺寸用 `null` 表示，等第一个 ResizeObserver 再排；相机按 `focusId` 键控，换中心自动回默认取景
- **3D 线 `src/lib/graph-layout-3d.ts` + `graph-scene-3d.tsx`**：星系布局（盘面半径、旋臂、不可达环、`SIZE_WORLD_RADIUS`、可暂停的 `layoutGalaxy3dControlled`）与 33 项单测；渲染仍是桩，不 import three / fiber，B 线整体替换
- **容器 `src/components/graph-explorer.tsx`**：URL 契约 `mode` / `focus` / `depth`；模式与档位只问 `selectGraphMode`；新增 `loadedCenter`（标题 / 舞台 / 模型一律用「已画出来的那张图」的中心）；`graphLoading && subgraph` 时舞台上浮「正在载入 X 的邻域…」；换中心失败只出横幅保留旧图；列表模式、检查器、路径条；空态三分（状态读不到 / 图谱为空 / 未抽取到实体）；截断文案「可能只显示了最近 N 个」；`src/app/graph/error.tsx` 路由级错误页
- **六条阻断项修法**：① 删除 `FALLBACK_SIZE`，首帧不出图等 ResizeObserver，尺寸换档清锚点重排（760→390 回归：旧锚点 >50% 贴边，重排后 0 个）；② 换中心用 `loadedCenter` 渲染并加加载浮层，失败不把新中心配旧图（验收断言 URL 已切、标题与节点数不变、无残留浮层）；③ `urlMode` 传原值，no-webgl / reduced-motion / mobile / 超大图分支恢复可达，只在 `3d && !THREE_D_READY && reason !== "url-3d"` 回落一次；④ 自动旋转默认 `false`，工具条开关带 `aria-pressed`，reduced-motion 下不渲染；⑤ `three` / `@types/three` 锁 `0.187.0`、`react` / `react-dom` 锁 `19.3.1`、装 `@react-three/fiber@9.8.2`（peer `react >=19 <19.4`），fiber 只装不用；⑥ 2D 路径边只消费 `highlight.edges`、`graph-selectors` 注释与 hover 压暗行为对齐、`status === null` 单独出「状态读不到」、相机随中心重置、aria 改「按 3」、reduced-motion 关路径动画、2D 边对比度按 3:1 单列校验（3D 背景细边标为装饰纹理）
- **样式**：`[data-mode="2d"]` 覆盖组（画布 `#06050a`、普通边 42%、强边 62%）、`.graph-stage-loading` 浮层、`prefers-reduced-motion` 关 `.g2-edge.is-path` 动画
- **验收脚本 `scripts/phase6d-capture.mjs`**：临时库 + mock LightRAG（empty / full / graph-error / status-error / center-error）+ `AUTH_MODE=mock` dev（3123）+ 无头 Chrome（CDP）；`PHASE6D_STEPS=` 可只跑指定步骤；断言覆盖渲染规模、选择 / 路径 / 键盘、自动旋转、reduced-motion、换中心失败、列表、760→390 换档、3D 桩、孤立点、加载失败、状态读不到以及溢出与三类控制台 / 网络错误。截图 `phase6d-2d-{desktop,empty,list,mobile,error,center-error,status-unknown}.png`；失败态截图前隐藏 Next dev 的「1 Issue」浮标（仅样式层，不影响页面）
- **测试与门禁**：新增 `graph-layout-2d.test.ts`（18）、`graph-layout-3d.test.ts`（33），共 51 项；`vitest run --maxWorkers=2` **44 文件 638 项通过**（另 1 文件 / 3 项基准跳过，共 45 文件 641 项；6D-1 结束时 42 文件 587 项）；`tsc --noEmit` 退出 0；`eslint .` 0 error（14 条既有 warning）；`check:theme` 129 名 · 0 失败 · 字面量 26；`check:contrast` 四主题各 37/37
- **未做 / 未验证**：2D 只在 mock 实例上验过，真实 LightRAG 与真实 Logto 会话未复测；3D 仍是桩；hover 压暗保留产品行为、未做延迟优化；本机 `vitest` 默认 worker 池会 OOM，须加 `--maxWorkers=2`；验收脚本端口（3123 / CDP 9338）被残留进程占用时会直接报错，跑前先清理

## 2026-11-13（Phase 6D-3：A 线默认 3D 接入 · 自适应降档与抽稀）

- **起因**：B 线真实 three / fiber 渲染器已验收，容器里还留着 `THREE_D_READY = false`，桌面永远进不了 3D；ADR-022 第 8 条的自适应降档与 `decimate` 抽稀也还没接
- **默认 3D**：删除 `THREE_D_READY` 与「3D 桩」文案，模式完全交给 `selectGraphMode`；桌面默认 `reason=auto-3d`，`?mode=3d` 走 `url-3d`；无 WebGL / reduced-motion / 移动端仍回落 2D，移动端不渲染「星系」按钮
- **生产环境停止统计重渲染**：`handleReady` / `handleStats` 继续写 ref，`setDebugVersion` 仅在非生产环境调用；`__graphStats` 保持开发态专用
- **自适应降档**：容器 `tierCeiling` + `perfGuardRef`；只认 3D 且 `rafActive`、帧数前进的窗口，连续两个 stats 窗口（≈60 帧）>20ms 才降，任一窗口 ≤20ms 清零，`TIER_ORDER` 下一档、最多 2 次、间隔 ≥3s、降后清零；经 `previousTier` 交给 `selectGraphMode`，不持久化，播报一次「已自动降低画质以保持流畅」
- **抽稀只作用于 3D**：3D 且 `overBudget` 时用 `decimate(view, { budget, keepIds })` 生成 `renderView`（keepIds：中心 / 选中 / hover / 路径端点，重建 `nodeIndex`），提示条追加「另有 N 个实体未显示」；2D / 列表 / 检查器 / highlight 仍用完整 `view`
- **诊断参数 `?maxNodes=`**：`/graph` 解析 URL，只收 50–600 整数，否则回落 150；SSR 预取与客户端同值；页面上没有控件
- **验收**：`phase6d-capture.mjs` 新增 3d / downgrade / maxnodes / overbudget 四步与 373 实体宽夹具；默认入口 drawCalls 6 / labels 24 / tier high，移动端回落 2D，低档 dpr 1 / labels 7；8× CPU 降速下真实触发 high → balanced（21.14ms）且不回升；`?maxNodes=600` 返回 373、低档渲染 133 / 隐藏 240，2D 仍是 373
- **门禁**：`tsc --noEmit` 0；`vitest run --maxWorkers=2` 45 文件 672 通过 / 3 跳过（共 46 / 675）；`check:theme` 129 名 · 0 失败 · 字面量 26；`check:contrast` 37/37；`graph-perf.mjs` 未改动并通过
- **未做 / 发现**：宽夹具是 mock 诊断数据，真实 LightRAG 未跑到 373 实体；B 线 `graph-scene-3d.tsx:258` 的 Worker 相对路径少一层（`../workers` 应为 `../../workers`），>300 节点会回落主线程，按分工只报告未代改


## 2026-11-13（Phase 6D-3 小修：降档窗口跨空闲累积 + 生产构建验证）

- **起因**：审查指出 `handleStats` 的降档窗口只在「有新帧」时才推进，空闲时段既不累计也不清零——慢两秒、停手十秒、再慢一次，会被当成「连续两个慢窗口」立刻降档
- **修复 `src/components/graph-explorer.tsx`**：四条早退路径全部对齐 ADR-022 §8「空闲打断连续性」——帧计数回绕（换布局归零）、非 3D / `rafActive=false`（2D 或后台标签页）都写回 `frames` 并清零 `slowWindows` 再返回；`frames` 没涨的重复发布只清零不累计；只有真正有新帧且 3D / `rafActive` 时才累计或清零窗口。窗口大小（≈60 帧 / 连续两个）、阈值 20ms、最多 2 次、间隔 ≥3s、只降不升均未改
- **验收脚本 `scripts/phase6d-capture.mjs`**：`downgrade` 步骤的降速倍率与观察窗改成可调，默认由 8× / 16s 改为 24× / 30s。原因是本机 8× 只压到 8–14ms，16 秒内跨不过 20ms，导致该步骤长期「跑绿但不触发」；新增 `PHASE6D_DROP_RATE`、`PHASE6D_DROP_WAIT`、`PHASE6D_DROP_PROBE`（每 500ms 打样本）
- **复测**：`PHASE6D_STEPS=downgrade` 下真实触发 `high → balanced`（两个连续慢窗口 30.52ms / 75.82ms），播报「已自动降低画质以保持流畅」，撤掉降速 2.5s 后仍为 `balanced`；全套 `node scripts/phase6d-capture.mjs` 通过（含重拍 7 张截图）
- **生产构建**：`NEXT_DIST_DIR=.next-build npm run build` 退出 0（编译 4.0s、TS 5.7s、4 个静态页）；B 线 6D-4 修掉 Worker 路径后只剩 3 条 `admin-service.ts` 既有的动态路径追踪告警。用真实库副本 + `AUTH_MODE=mock` 起 `next start`，`/api/health`、`/api/graph/status`、`/graph` 均 200（26,207 字节 SSR），服务端无报错；真实库未打开
- **门禁**：`tsc --noEmit` 0；`eslint .` 0 error（14 条既有 warning）；`vitest run --maxWorkers=2` 45 文件 672 通过 / 3 跳过（共 46 / 675）；`check:theme` 129 名；`check:contrast` 37/37
- **未做**：没有做「慢 → 空闲 → 慢」的专项运行时注入（该分支为代码核对），生产运行时的 3D 行为未在 `next start` 下实测；`03_DECISIONS.md`、B 线文件均未改

## 2026-11-13（Phase 6D-4：Worker 相对路径 · 相机下限 · 真 Worker 端到端）

- **起因**：6D-3 收尾时发现 >300 节点建 Worker 失败、回落主线程并出 `chunk-failed` 横幅，当时按分工只报告未代改；本轮修掉这两个缺陷，并把「Worker 真的跑起来」补成端到端验收
- **Worker 相对路径**：`src/components/graph/graph-scene-3d.tsx` 的 `new URL("../workers/graph-layout.worker.ts", import.meta.url)` 按 `src/components/graph/` 解析成 `src/components/workers/...`，`next dev` 报 `Module not found`；修为 `../../workers/graph-layout.worker.ts`，并留一行注释说明层级
- **相机最近距离**：`starfield.tsx` 的 `controls.minDistance` 由 `120` 改为 `260`，与 ADR-022 A3.1 / A8 一致；`maxDistance = 1100` 未动
- **宽夹具**：`scripts/graph-perf.mjs` 新增 `GRAPH_PERF_NODES=50–600`，>300 时换成 373 实体宽夹具（两个互不相连的枢纽，各 1 + 12 + 120 + 240，深度 3 全可达）并带 `?maxNodes=600`——373 > 300 真走 Worker，373 < 600 故 `truncated=false`
- **实测读数**（B 线报告 + 12:03 复跑）：Worker 内 `layoutMs 56.2–59.6ms` / 150 ticks；Worker 回包约 85ms（预算 400ms 未触发截断）；端到端约 795ms（< 1200ms）；drawCalls 6、labels 21、dpr 1、rendered 373 / hidden 0。150 基线 `layoutMs 7.1 / 80 ticks`、drawCalls 6、labels 28、标签重叠 0
- **证据链**：页面注入 `new Worker` 探针，实参解码后含 `src_workers_graph-layout_worker_ts`；CDP 有 1 个 `type: "worker"` 目标；Worker 实际回 `done`（`resultNodes=373`）。全程无 `Module not found` / `chunk-failed` / 网络 4xx / `g3-stub` 横幅。截图 `docs/screenshots/phase6d-3d-worker-600.png`（1440×900，真实 WebGL，无水印）
- **换中心**：复现到旧中心「甲」的 `done` 在新 layout 之后返回并被丢弃，最终采纳新中心「乙」；`cancelled` 回执 0 次（旧请求已经开始，按 A3 v1.3 只有未开始的排队请求才会被 cancel），协议层的 `cancelled` 仍由单测覆盖，本轮端到端未收到过
- **门禁**：`tsc --noEmit` 0；`vitest run --maxWorkers=2` 46 文件 675 项（672 通过 / 3 跳过）；`node scripts/graph-perf.mjs` 与 `GRAPH_PERF_NODES=600 node scripts/graph-perf.mjs` 均 `[ok]`
- **未验证**：无头 Chrome 的 `targetInfo.url` 为空串，Worker 脚本 URL 靠页面探针间接证明；真实 LightRAG 未跑到 373 实体；生产运行时（`next start`）的 3D 未实测
- **说明**：上面 6D-3 两条条目里「>300 节点 Worker 回落」与「`graph-perf.mjs` 未改动」是当时的记录，保留原样；后续已在本条目修复并扩展，150 基线仍通过

## 2026-11-13（Phase 6D 收尾：生产运行时四项复验）

- **起因**：6D-3 / 6D-4 的「默认 3D 入口 / 真 Worker / 抽稀 / 自适应降档」此前只在 `next dev` 与「能构建」层面验过，生产构建里 `__graphStats` / `__graphLabelBoxes` 都被 `NODE_ENV !== "production"` 关掉，等于没有证据
- **隔离方式**：`data/app.db` 用 better-sqlite3 只读备份到 `%TEMP%`，在副本上播夹具对象（mock LightRAG 的 `filePath` 必须命中副本里的对象 id，才能通过 ADR-011 归属过滤）；`NEXT_DIST_DIR=.next-build` 构建、`next start -p 3134`、`AUTH_MODE=mock`；验证后临时库、构建目录与 Chrome 用户目录全部删除，真实库未被打开写入
- **断言口径**：生产态只读可见 DOM —— `data-mode`、`[data-mode="3d"] canvas`、工具条 `aria-pressed`、提示条、`.meta-chip` 档位、`.g3-stub`、`.graph-note-error`、`.sr-only` 播报；另用截图像素统计（尺寸 / 平均亮度 / 亮像素占比 / 颜色桶）防止「画布在但没画东西」
- **四项实测**：① 桌面默认入口（URL 不带 `mode`）→ `data-mode=3d`、`.g3-stub` 为 0、「星系」`aria-pressed=true`、提示条「40 个实体 · 49 条关系」、`__graphStats` 为 `undefined`；② `?maxNodes=600` + 373 实体宽夹具 → CDP `Target` 域 1 个 `worker` 目标，提示条「373 个实体 · 372 条关系」，换中心到「宽图枢纽二」后仍 373 且 worker 目标仍在；③ 低档抽稀（390 宽 + `?mode=3d`）→ 档位「星系 · low」、提示条「373 个实体 · 372 条关系 · 另有 240 个实体未显示」、画布 `aria-label`「133 个实体、132 条关系」（= 373 − 240，且 ≤ low 档预算 150）；④ 自适应降档 → 自动旋转 + 24× CPU 降速，12.2s 后 high → balanced，播报出现，撤速 3s 后仍 balanced
- **夹具补强**：宽夹具新增第二个互不相连的枢纽「宽图枢纽二」（1 + 12 + 120 + 240 = 373）。原来从「宽图主题 01」展开 3 层只有 153 个实体（<300），换中心后掉到 Worker 阈值以下，验不出「换中心仍走 Worker」
- **脚本与配置**：`scripts/phase6d-capture.mjs` 新增 `PHASE6D_PROD=1`（构建 + `next start`）、四个 prod 步骤、DOM-only 断言与像素校验；`.gitignore` 加 `/.next-build`，`eslint.config.mjs` 的 `globalIgnores` 同步加 `.next-build/**`（否则 `eslint .` 会扫描构建产物报出大量假错误）
- **截图**：`phase6d-3d-default-entry-prod.png`、`phase6d-3d-worker-600-prod.png`、`phase6d-3d-worker-600-prod-switch.png`、`phase6d-3d-decimate-prod.png`、`phase6d-3d-downgrade-prod.png`
- **门禁**：`tsc --noEmit` 0；`vitest run --maxWorkers=2` 46 文件 675 项（672 通过 / 3 跳过）；`eslint .` 0 error（14 条既有 warning）；`check:theme` 129 名 · 0 失败；`check:contrast` 37/37
- **未验证**：生产运行时仍跑在 mock LightRAG 夹具 + 无头 SwiftShader 上；真实 LightRAG 与真实 Logto 会话未在 `next start` 下复测；Worker 由 CDP 目标证明存在，页面内消息流量未在生产构建下埋点

## 2026-11-13（真实 RAGFlow 失败链路实测）

- **起因**：`02_PHASES` 的「失败路径实测（待做）」——解析失败回写、outbox 重试退避、RAGFlow 不可用时的 500 语义，此前只有 12 项单测覆盖，没有真实故障实测
- **隔离方式**：`data/app.db` 复制到 `%TEMP%`，`AUTH_MODE=mock` + `DATABASE_PATH` 指向副本 + `NEXT_DIST_DIR=.next-failtest` 另起实例（3135），RAGFlow 用真实容器（9380）。副本里 `mock-local-user` 名下没有任何对象，真实账号的数据与真实 RAGFlow 文档都不受影响；验证用的临时对象与文档最后经 `DELETE /api/objects/{id}` 连同 RAGFlow 侧文档一并删除，临时库、构建目录与日志已清理
- **RAGFlow 不可用**：`docker stop ragflow-server` 后，上传内容返回 `500 INTERNAL`、`message` 为「RAGFlow 请求失败：GET /api/v1/datasets…」、`details.cause` 为 `fetch failed`；语义检索 `status` 从 `ok` 变 `unavailable`，`/search` 页渲染「语义检索暂不可用，当前只显示关键词匹配结果。」，关键词结果照常返回（`counts.lexical=1`）；`/api/graph/status` 与 `/api/objects` 仍 200；`/graph` 正常（图谱走 LightRAG，与 RAGFlow 无耦合）
- **outbox 退避与恢复**：停机时 PATCH 对象入队 `upsert`，后台 worker 第 1 次失败 `attempts=1` / `available_at` 推后 60s，第 2 次 `attempts=2` / 推后 120s，`last_error` 记下失败端点；`docker start ragflow-server` 恢复后第 3 次投递成功（`state=done`、`attempts=3`、`last_error=null`），`content_refs.sync_state` 回到 `synced`
- **解析失败回写**：上传结构损坏的 PDF（RAGFlow 接受上传、解析阶段报错），轮询后 `parseStatus=failed`、`parseError` 写入 RAGFlow 原始日志「14:32:18 [ERROR][Exception]: cannot convert float NaN to integer」；`POST /api/parse/run` 返回 `failed:1` 并在 `errors[]` 带 `refId` / `documentId`
- **两个新发现**（详见 `07_PLAYBOOK` 问题 107、108）：① 语义检索的 3 秒超时在 RAGFlow 刚重启 / 冷启动时会误报 `timeout`，界面提示与真正不可用混在一起；② RAGFlow 拒绝不支持的扩展名时（`broken.bin`）被包成 `500 INTERNAL`，这其实是客户端可纠正的输入问题，更适合 400
- **环境状态**：实测结束后 `scripts/autostart.ps1 -App` 重新拉起全部依赖与应用（3000，`AUTH_MODE=logto`），health 200、首页 200、`/search` `/graph` 匿名 307 回首页

## 2026-11-13（Phase 6E：大模型配置 · 内容预览 · 图谱失败自愈）

- **起因**：图谱页长期「什么都看不到」，排查后发现不是渲染问题，而是本机模型抽取全部超时失败、一个实体都没产出；同时换模型只能手改 `infra/lightrag/.env` 并重启服务。三条线一起做：把大模型配置搬进界面（ADR-025）、给作品 / 资产加统一内容预览（ADR-026）、让图谱失败可见且可重抽
- **ADR**：新采纳 **ADR-025**（大模型供应商配置与凭据存储，修订 ADR-010 的 LLM 固定条款）与 **ADR-026**（知识内容预览），索引表与 ADR-010 状态行同步更新；需求与设计稿见 `18_REQUIREMENTS_LLM_PREVIEW.md`、`19_DESIGN_LLM_PREVIEW.md`
- **凭据存储**：新变量 `SETTINGS_ENC_KEY`（独立于 Logto 的 Cookie 密钥，轮换登录密钥不会让已存 API Key 解不开）；`src/server/security/secret-box.ts` 用 AES-256-GCM + HKDF-SHA256 派生密钥，密文格式 `v1.<iv>.<tag>.<ct>`（b64url），非密钥字段与 API Key 一起整段加密，避免「漏加密一列」；密钥缺失时接口直接报错，绝不降级为明文落库
- **数据层**：`drizzle/0009_settings.sql` 新增 `settings` 表（`key` / `value_encrypted` / `updated_at` / `updated_by`，`updated_by` 存 sub 快照、不建外键）；迁移只建表不写默认行，没有行时接口按 `infra/lightrag/.env` 推导当前生效值。权限目录新增 `settings:read` / `settings:write`（仅 owner / admin），总数 **13 → 15**，`assertAuthzCatalog()` 启动时核对代码常量与数据库两边
- **接口**：`GET /api/settings/llm`（密钥只回掩码与 `hasKey`）、`PUT /api/settings/llm`（未提交 `apiKey` 时沿用已存值）、`POST /api/settings/llm/test`（向供应商发 `max_tokens: 8` 的最小请求，失败仍以 200 返回业务结果）、`POST /api/settings/llm/apply`（备份 `.env` → 只重启 `lightrag-server` → 60 秒轮询 `/health` → 失败自动回滚 `.env` 并重启回原配置）；`POST /api/graph/retry`（`objectIds` 1–20 个，权限 `content:sync`，逐条回 `resubmitted` / `skipped` / `failed`）
- **设置页**：新路由 `/admin/llm`，目录「系统」下加入口（`settings:read` 可见，无权限走与其它 admin 页一致的拒绝页）；四张卡——当前生效 / 模型服务（预设 OpenAI、DeepSeek、通义千问、自定义 OpenAI 兼容、本机 Ollama）/ 连接测试 / 应用并重启；保存与应用分开，应用前确认弹窗写明重启 10–30 秒、在途任务会中断、失败自动回滚
- **内容预览**：`ContentPreviewDialog`（原生 `<dialog>`）+ `PreviewProvider` 单一宿主；打开状态写进 URL `?preview=<objectId>`，可后退关闭，关闭后焦点回到触发元素；PDF 同源 iframe、Markdown 复用零依赖渲染器、纯文本、图片内联，其它类型给下载；显示解析状态与失败原因（超时 / 连接 / 不支持格式 / 空内容四类），附件可切换，移动端全屏。本轮接入工作台列表标题点击与详情页「预览」，检索与图谱入口留到下一轮
- **交互取舍**：列表行普通单击改为就地预览，⌘ / Ctrl / Shift 单击仍是原来的详情页链接；弹窗内「打开详情」保留当前筛选
- **下载接口**：`GET /api/objects/{id}/content/{refId}` 新增 `?inline=1`，`Content-Disposition` 在 `inline` 与 `attachment` 之间切换；`Content-Type` 优先用本地 `content_refs.mime`，因为 RAGFlow 对 PDF 常回 `application/octet-stream`，照搬会让浏览器把内联打开变成下载
- **图谱失败归因**：`describeGraphFailure` 把 LightRAG 原始错误归一为六类——「抽取超时：本地模型过慢」「抽取服务连接失败…」「抽取失败：模型接口的密钥或权限被拒绝」「抽取失败：模型接口限流或额度不足」「抽取失败（未返回原因）」「抽取失败：<首行>」（超过 120 字截断）；原始错误串始终一并返回。`GET /api/graph/status` 只上报当前账号拥有的对象，失败项可直接在页面上展开原因并重抽
- **空图根因（实测）**：本机 Ollama `deepseek-r1:7b` 纯 CPU 约 7 tok/s，单请求上限 300 秒，两篇长文双双 `ReadTimeout`，图谱不是「还没抽完」而是**一个实体都没有**；换成外部模型或调小分块后需重新抽取
- **验收**：真实数据下 `/graph` 页显示 1 个失败项、可读原因与「重新抽取」入口；`/admin/llm` 与预览弹窗在明暗主题下用浏览器实际打开核对
- **质量门（本轮实跑）**：`tsc --noEmit` 退出 0；`eslint .` 0 error / 14 warning（既有）；`vitest run --maxWorkers=2` **50 文件 737 项（734 通过 / 3 跳过）**；`check:theme` 129 名 · 0 失败 · 字面量 26（未新增）；`check:contrast` 37/37
- **未做 / 未验证**：`apply` 未在验收实例触发（会重启 LightRAG，需单独安排窗口）；真实供应商 API Key 的连接测试未跑；多轮问答仍缺对话模型 key；PDF 内嵌在 Chrome / Edge 的实机渲染、浏览器后退关闭弹窗、移动端 `100dvh` 全屏未逐项实测；检索与图谱的预览入口未接入

## 2026-11-13（Phase 6F：列表点击语义 · 模型应用真重启 · 图谱恢复）

- **起因**：用户实测两条反馈——预览弹窗右上角「打开详情」点了没反应；作品目录点标题周围整片区域都会弹预览，与「全部内容」区「点名称才跳详情」的习惯不一致。同时图谱页三个对象全部抽取失败，界面只写「未返回原因」。
- **「打开详情」修复**：原生 `<dialog>` 在自身点击处理器里被卸载，`<Link>` 的默认导航随 DOM 一起取消；`dismiss()` 里的 `window.history.replaceState` 又抹掉 `?preview=`，与 App Router 状态失同步（表现为「跳一下又停回列表」）。改为 `preventDefault()` → `onDismiss()` → `router.push(detailHref)`；移除 `replaceState`；新增 `suppressCloseRef` 区分程序化关闭与用户关闭
- **列表点击语义统一**：`record-list.tsx` 改成 stretched link——铺满整行、`z-index:0` 的 `<Link>` 负责详情，标题是 `z-index:1` 的 `<button>` 只负责预览；⌘ / Ctrl / Shift 单击仍走详情；无预览上下文时标题退化为纯文本。工作台「全部内容」与「作品目录」共用同一结构；样式落在 `globals.css` 的 `.record-row-*`
- **`apply` 假成功的三层根因**：① `findLightragProcesses` 的 PowerShell 脚本用空格拼接语句，`if (...)` 被当成 `Select-Object` 的参数，exit 1、stdout 为空；② 代码不检查退出码与空结果；③ 旧 `lightrag-server` 没被杀掉，新实例抢不到 9621，`/health` 由旧进程回答。修法：脚本分号分隔；`defaultRunPowerShell` / `killProcessTree` 非 0 退出抛 `DomainError`；`restartLightrag` 查不到进程时抛错并回滚 `.env`；`spawn` 带 `PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8`（stdout 重定向到文件时 GBK 编码遇 emoji 会 `UnicodeEncodeError`）
- **真实生效并恢复图谱**：重启后启动日志为 `openai/deepseek-chat @ https://api.deepseek.com/v1`；三篇文档（江苏篇 29 块、OpenMausBot 指南 4 块、浙江篇 29 块）全部重抽为 `processed`，图存储累计 **1256 节点 / 1521 条关系**
- **失败可诊断**：新增 `src/server/services/model-endpoint-probe.ts`（只读）：按当前生效配置直连 `GET {base}/models`（Ollama 原生走 `/api/tags`），3 秒超时、30 秒内存缓存、密钥只进请求头、永不抛错；`GET /api/graph/status` 在存在失败对象时附带 `diagnosis`（`checkedAt` / `ok` / `latencyMs` / `message`），图谱页在失败面板与进度区用 `DiagnosisNote` 展示；接口契约同步写入 `06_API.md` §9.4
- **测试与门禁**：新增 `tests/server/model-endpoint-probe.test.ts`；`llm-apply.test.ts` 补「查不到进程必须失败并回滚」与「脚本必须含分号」两项；`tsc --noEmit` 退出 0；`eslint .` 0 error / 14 warning（既有）；`vitest run --maxWorkers=2` **51 文件 757 通过 / 3 跳过**；`check:theme` 129 名 · 0 失败 · 字面量 26；`check:contrast` 37/37
- **未做 / 未验证**：浏览器后退关闭弹窗、移动端预览全屏未复测；`diagnosis` 的文案只在注入场景下验过，未在真实断网下复现；抽取耗时未重新统计

## 2026-11-13（ADR-027：/graph 全屏星图画布 + 液态玻璃浮层）

- **起因**：用户实测 `/graph` 页面「布局别扭、星图太小」，希望整页背景都是星图，头部控制区与右侧实体详情改成不挡星图的透明液态玻璃板
- **ADR**：新增 **ADR-027**（决策索引表已加行）；只写决策与边界。同时按代码事实校正 ADR-025——应用密钥是专用 `SETTINGS_ENC_KEY`（**不存在** `AUTH_SECRET` 回退链），HKDF salt 为 `pakp.settings.salt.v1`、info 为 `pakp.settings.aes-256-gcm`，**没有 AAD**，解密失败给固定文案且不得自动清空该行
- **布局边界**：作用域是图谱模块内容区（含页头），左侧导航不动；`.graph-page` 去掉 `max-width: 1180px`，画布 `position: absolute; inset: 0` 铺满作背景层；控制条并为顶部玻璃条，详情改为右侧玻璃浮层，**画布不再为其让位**（显式覆盖 `16_GRAPH_DESIGN.md` §3.2 的避让规则，需设计稿回改）
- **玻璃令牌**：新增 3 个令牌写在既有 `[data-surface="graph"]` 块内——底色 `color-mix(in srgb, var(--graph-canvas) 72%, transparent)`、边框 22% accent、1px 内高光 6% 白；`backdrop-filter: blur(14px) saturate(130%)`，模糊上限 18px。因此 `check:theme` 名字总数与字面量基线 26 均不变
- **可读性硬约束**：玻璃内的文字与图标只能用 graph 面令牌，禁止用主题 `--text-*` / `--surface-*`（pine / sand 是浅色主题，混用会出现深底深字）；`check-contrast.mjs` 增加 `graph.glass` 分组（文字 4.5:1、图标与边框 3:1）
- **降级链**：不支持 `backdrop-filter` → 92% 实色；`prefers-reduced-transparency` → 同上；`low` 档 → 同上；无 WebGL → 沿用现有 2D 规则。2D 聚焦模式同样铺满 + 玻璃，列表模式保持文档流且不挂 WebGL
- **交互与可访问性**：浮层容器 `pointer-events: none`、每块浮层 `auto`，禁止整屏透明遮罩吞掉画布交互；焦点顺序 控制 → 画布 → 详情；浮层可折叠但不整体消失；`prefers-reduced-motion` 契约不变
- **性能口径**：画布变大意味着像素更多，但 ADR-022 的 150 / 300 / 600 节点预算、2 / 1.5 / 1 的 DPR、8 个 draw call、Worker 抽取与 `__graphStats` 全部不变，不得用缩小预算换帧率
- **未做（当轮）**：只改 `docs/`，未跑 `check:theme` / `check:contrast`，未实测任何帧率或节点读数——实现与实测见同日下一条

## 2026-11-13（ADR-027 v1.1 实施：左上控制卡 + 右上详情卡 + 液态玻璃三层）

- **起因**：用户看过第一版实机效果后提出——顶部绿色框选的整条控制区往左收缩到左上角、按键区随之调整；红色框选的实体详情上移到右上角，与收缩后的控制区保持水平；所有浮在星图上的方框都做成参考代码那种「会动的高光 + 边缘不均匀」的液态玻璃
- **版式**：控制区改为 `position:absolute; top/left:16px; width:max-content; max-width:min(880px, 100% − 356px − 48px)` 的紧凑玻璃卡，控件允许两行；实体详情改 `top/right:16px`、宽 356（≤1000px 为 300）、最高 60%、内部滚动；两卡顶边同线、中间留 16px；问图谱仍贴右下；画布层保持 `inset:0`，选中实体不再改变画布尺寸
- **液态玻璃**：`[data-surface="graph"]` 新增 6 个令牌（指针高光 core 30% / mid 12%，斜向反光四段 18/3/8/14% 白），`.graph-glass` 增加 `::before` 径向高光（`--mx/--my`）、`::after` 160° 反光（`mix-blend-mode: screen` + `isolation: isolate`）与 `perspective(1200px)` 下 ≤3° 倾斜；坐标用 ref + `style.setProperty` 写入、`requestAnimationFrame` 合并，`pointermove` 挂在每张卡自身；`prefers-reduced-motion` / 触屏只保留静态层；`low` 档与不支持模糊时回 92% 实色
- **取景**：新增 `src/lib/graph-camera.ts`（45° FOV、仰角约 14.5°、94% 填充率、24 步求方位角），`starfield.tsx` 按视口宽高比重新取景并同步 `controls.maxDistance`；配套 `tests/lib/graph-camera.test.ts` 18 例
- **列表点击语义**：`record-list.tsx` 标题补 ⌘/Ctrl 分支（跳过预览直接进详情），与行内其余位置一致
- **实测读数**：1440 控制卡 736×249 @ (316,16)、详情卡 356×183 @ (1068,16)、顶边差 0、间距 16、画布 1140×900；1920 控制卡 880×201、间距 352、画布 1620×1080；390 控制条 298×63、抽屉 436px（55dvh）、选中实体下沿 304 < 抽屉顶 400；指针移入 `--mx` 82%、移出后变量移除、倾斜回正
- **质量门**：`tsc` 0；`eslint` 0 error / 14 warning（既有）；`vitest` **51 文件 774 通过 / 3 跳过**；`check:theme` 129 名 · 0 失败 · 字面量 26；`check:contrast` **41/41**
- **独立验收**：临时库 + 假 LightRAG + 无头 Chromium，对 **生产构建（`next start`）** 跑 34 项断言全过——含两卡顶边差 0、间距 16、画布 1140×900 全幅、指针高光/倾斜、每卡各自监听 `pointermove`（工作区与 window 无监听）、四主题文字色、1920 与 390 断点、列表模式不套玻璃；截图见 `docs/screenshots/graph-glass-*.png`
- **未验证**：真实 Logto 身份下的三栏截图未重拍；低端集显帧率与触屏真机手势未实测

## 2026-11-14（/graph 三处实测问题：Shift 看路径 · 问图谱换底部搜索卡 · 相关文档）

- **起因**：用户截图标出三处问题——① 详情卡写着「Shift + 单击另一个实体，可以直接连线看路径」但点了没反应；② 右下角「问图谱」用的是本机模型，且版面与样式要改成首页检索那种、贴在图谱页最下方居中、统一液态玻璃；③ 详情卡里要加「相关文档」入口，点了进文章详情
- **问题1 根因**：3D 画布的指针桥只把「选中」意图抛给容器，`PointerEvent` 上的 `shiftKey` 在中间层被丢掉；同时容器把 3D 的 `select` 直接写成 `setSelectedId`，绕过了 2D 用的 `handleSelect`。修法：`starfield.tsx` 的意图回调带上第三参 `{ shiftKey }`（新增 `SceneIntentOptions`），`graph-explorer.tsx` 的 `handleIntent` 一律走 `handleSelect(id, options)`——Shift 看路径与「查看路径」按钮在 2D / 3D 共用同一套语义
- **问题2**：后端把「检索」和「生成」拆开——LightRAG 用 `only_need_context` 只取上下文（1.5.7 支持，`references` 里的 `file_path` 按 `<SEP>` 拆分并逐个过 ADR-011 归属过滤），答案改由「设置 → 大模型」里**绑定的模型**通过 OpenAI 兼容 `/chat/completions` 生成；新增 `graph-answer-service.ts`（中文系统提示、按 provider 给 4000 / 12000 字符上下文预算、800 token 上限、密钥只进请求头、上游错误体整体丢弃只按状态码给中文文案）。`POST /api/graph/query` 返回 `{ question, response, references, model, provider }`。前端删掉右下角面板，新增 `graph-search-bar.tsx`：贴底居中 `min(720, 100%−32)` 的搜索胶囊 + 浮在它上方的同宽结果卡，两张都是 `.graph-glass`，结果卡写明「由 provider/model 生成」并列出引用文档；容器把 dock 高度写进 `--graph-search-h`，左下提示条与缩放按钮据此让位
- **问题3**：新增 `GET /api/graph/entity/documents?label=`，按实体在 LightRAG 的 `file_path` 反查本账号对象（最多 10 条、按标题排序，来源为空时用词法检索兜底，查不到返回空数组而非 404）；详情卡新增「相关文档」折叠区，展开现取（票据 + AbortController 丢弃跨实体的迟到响应），列表项链接到 `/workspace/{id}`；展开时把该段滚进详情卡可视区，避免列表落在折叠线以下
- **版式实测（生产构建，1440 / 1920 / 390）**：1440 内容区 1140 宽，搜索卡 720×58 @ (510,826)，中心 870 = 内容区中心，底距 16；1920 搜索卡 720 @ (750,1006)，底距 16；390 内容区 314 宽，搜索卡 290 @ (88,778)，左右各 12、底距 12，详情抽屉（464 高）打开时搜索卡 `display:none` 让位、无重叠；3D 下搜索卡同为 720×58 @ (510,826)
- **行为实测**：2D 单击「知识管理」→ Shift 单击「卡片笔记」出现路径条「知识管理 → 卡片笔记 · 1 跳」，选中仍停在起点；「相关文档」展开后首条「玻璃验收样本 1」在可视区内，点击落在 `/workspace/6e0b1f10-…7c01` 且详情栏 `data-selected=true`；底部搜索框提问后结果卡出现，mock 绑定模型收到 `Bearer` 密钥、`model=round3-fake-model` 与 LightRAG 检索上下文，卡片署名「由 custom/round3-fake-model 生成」，4 个实体胶囊、1 条引用可点进详情；页面不再出现「本机模型 / 本地模型」
- **独立验收**：`scripts/verify-graph-round3.mjs`（临时库 + 假 LightRAG + 假绑定模型 + 无头 Chromium，对 `next start` 生产包）全部断言通过；`scripts/verify-graph-glass.mjs` 由 `next dev` + `.next-glass` 改为对生产 `.next` 跑 `next start`，提问卡选择器改到 `.graph-ask-dock` / `.graph-ask-form`，ADR-027 的 34 项回归全部通过
- **质量门**：`tsc --noEmit` 退出 0；`eslint` 0 error / 14 warning（既有）；`vitest` **54 文件 794 通过 / 3 跳过**；`check:theme` 129 名 · 0 失败 · 字面量 26；`check:contrast` 41/41
- **未验证 / 边界**：3D 画布里「真按 Shift 点两个实体」没有做像素级复现（无头下节点投影位置不可确定），已用「3D 单击画布中心选中实体」+ 2D 同一 `handleSelect` 的行为验收覆盖；真实账号 + 真实供应商密钥下的问答未跑（验收用假模型，真实链路只有 LightRAG 检索这一段是实测的真实接口）；`<SEP>` 只影响来源路径，实测线上关系原文不含该分隔符

## 2026-11-14（Phase 6I：规格 v2.0 · 作品实践自动沉淀 / AI 提炼 / 六维打分 / 内库价值分级）

- **起因**：按《个人知识与资产平台 —— 内容流转与沉淀规格说明（v2.0）》核对现有实现，发现三处结构性偏差——内库可以放作品（旧 CHECK `objects_external_not_practiced` 要求「先迁内库才能已实践」）；资产没有来源类型、AI 评分与价值等级，进内库凭人工判断；AI 提炼、六维打分、5 维价值评估整条链路缺失。本轮按规格第 3–8 节重建
- **ADR**：新增 **ADR-029**（按规格 v2.0 重构资产生命周期），取代 ADR-008「外库作品不得直接 practiced」一条，其余条款继续有效；决策索引表加行；`00_SCOPE` 与 `01_ARCHITECTURE`（新增 §5.12）同步
- **作品只存在外库**：`draft → finished → published → practiced` 逐级前进，`practiced` 是终点。创建、跨库迁移、状态迁移三条写路径都拒绝「作品进内库」（`409 WORK_MUST_BE_EXTERNAL`）；数据库 CHECK `objects_work_must_be_external`（`type = 'asset' OR library = 'external'`）与 `objects_practiced_requires_external` 兜底，旧的 `objects_external_not_practiced` 撤除
- **「已实践」= 单事务沉淀**：外库已发布作品由用户手动确认（`POST /api/objects/{id}/practice`，可带 `metrics` 数据快照），同一事务内依次：新建内库资产（`source_type = practiced_work`、`origin_work_id` 回指作品）→ 5 维评估赋 S/A/B/C → 作品写 `practiced` / `practiced_at` / `practice_metrics` / `settled_asset_id` → 审计 `object.practice` → 资产与作品各入队一条 `sync_jobs`。任一步失败整笔回滚；重复结算返回 `409`（`settled_asset_id` 已有值 + 该列上的部分唯一索引）。**作品留在外库、不再自动归档**——正文照常可检索、预览、进图谱，历史不被藏起来
- **AI 提炼**：`POST /api/objects/{id}/extract`，只接受外库作品的**草稿**；产物一律落外库（`source_type = ai_extract`、`ai_status = unscored`、`origin_work_id` 回指草稿），不改变作品状态；同一草稿重复提炼 → `409 EXTRACT_DUPLICATE`（删掉旧资产后可再提炼，覆盖会抹掉人工编辑过的内容）；作品没有可读正文 → `422 NO_CONTENT`。提炼后逐条打分，单条打分失败只让那条停在 `unscored`，不回滚整批
- **六维打分**：完整度与结构 20 / 洞察深度与非显而易见性 25 / 可操作性与可落地性 20 / 与已有内库资产的关联互补 15 / 时效性与长期价值 10 / 来源可信度与验证痕迹 10，总分 `Σ(分 × 权重) / 100` 四舍五入，**权重计算在服务端完成、忽略模型自报总分**；`≥75` 同事务转内库并挂 5 维评估（`auto_pass`），`60–74` 进待复核池（`needs_review`），`<60` 记低价值留外库（`low_value`）。模型未绑定 / 返回脏数据时打分直接失败，不做兜底——它决定资产去留，编不出来就是不通过
- **进内库的三条合法出口**：AI 高分自动通过、人工复核通过（`POST /api/objects/{id}/review`，`decision: approve | reject`，只接受 `needs_review`，备注 ≤ 500 字，复核痕迹并进 `ai_score_detail.review` 不另建表）、实践结算。三条都在同一事务里完成 5 维评估并写 `value_level` / `value_scores` / `value_assessed_at`，数据库 CHECK `objects_internal_asset_requires_value` 兜底「内库资产必有等级」。模型不可用时走确定性兜底（全维 2 分 → C 级）并标 `value_scores.source = fallback`（人工 / 模型评估标 `model`，迁移回填标 `migration`）；只有用户主动点「重新评估」（`POST /api/objects/{id}/value-assess`）在模型失败时直接报错，不静默降级
- **跨库迁移收紧**：`POST /api/objects/{id}/library` 只剩「内库 → 外库」；作品迁内库 → `409 WORK_MUST_BE_EXTERNAL`，外库资产迁内库 → `409 LIBRARY_ENTRY_DENIED`（手工改库别会绕过打分与 5 维评估）。新建内库资产仍允许：服务层在写库前当场评估，建好就带等级
- **迁移 `drizzle/0010_asset_pipeline.sql`**：存量内库作品 → 内库资产（`source_type = practiced_work`、`origin_work_id` 回指、标签随资产复制、`settled_asset_id` 回填），原作品回到外库并**保留**（不归档、不伪造 `practiced`）；存量资产回填 `source_type`（`ai_extracted` → `ai_extract`，其余 → `external_direct`）与 `ai_status = unscored`，内库资产统一兜底 C 级并标 `value_scores.source = migration`，外库资产 `value_*` 保持 `NULL`（打分后才会有值）
- **数据层**：`objects` 新增 14 列——作品侧 `published_at` / `practiced_at` / `practice_metrics` / `settled_asset_id`，资产侧 `source_type` / `ai_status` / `ai_score` / `ai_score_detail` / `value_level` / `value_scores` / `value_assessed_at` / `use_count` / `last_used_at` / `origin_work_id`；新增 CHECK 8 条（库别与字段互斥、`source_type` / `ai_status` / `ai_score` / `value_level` 取值域、内库资产必有等级）；新增 `(type, ai_status)`、`(type, value_level)` 索引与 `origin_work_id` 上的部分唯一索引（一个作品最多沉淀出一条资产）
- **接口**：新增 5 条——`POST /api/objects/{id}/extract`、`/practice`、`/score`、`/review`、`/value-assess`（均需 `object:write`；契约见 `06_API.md` §4.13–4.17）；`GET /api/objects` 新增 `aiStatus` / `valueLevel` 筛选；`POST /api/objects/{id}/status` 传 `to = practiced` 时内部改走实践结算并返回作品
- **前端**：详情页新增 AI 评分面板（六维明细 + 开始打分 / 重新打分 + 通过 / 拒绝复核弹窗）与价值评估面板（5 维明细 + S/A/B/C + 重新评估），统一在 `asset-insights.tsx`；「标记已实践」改成弹窗（平台 / 浏览量 / 跳出率 / 反馈摘要全部选填）并说明「已发布 ≠ 已实践」；草稿作品出现「AI 提炼」入口；列表筛选加「复核状态」「价值等级」；新建弹窗里作品锁死外库、资产选内库时提示会当场评估；`lifecycle.ts` 统一阶段与等级的展示文案
- **验收脚本**：新增 `scripts/verify-lifecycle-v2.mjs`（端到端走一遍提炼 → 打分 → 复核 → 发布 → 实践沉淀 → 价值重评），全部断言通过
- **质量门（本轮实跑）**：`tsc --noEmit` 退出 0；`eslint` 0 error；`vitest` **870 通过 / 3 跳过**；`next build` 生产构建通过
- **未验证 / 边界**：真实 RAGFlow 解析链路下的提炼（提炼读的是已解析正文，本机 RAGFlow 上的长文解析原先就有超时记录）只在假内容源上验过；模型质量本身（六维给分是否合理、5 维评级是否贴合）未在真实语料上评过，当前不把模型的给分当质量基线；动态调整（`use_count` 自动升降级、长期未调用提醒）只落字段未实现
- **文档**：`00_SCOPE`（口径与规则）、`01_ARCHITECTURE`（§5.3 CHECK / §5.12 生命周期）、`03_DECISIONS`（ADR-029）、`09_USER_GUIDE`（新流程、常见问题、术语表）、`02_PHASES`（Phase 6I）、`06_API`（5 个新接口与列表筛选）

## 2026-11-14（第二轮：六项界面体验问题 + 规格 v2.1：真实模型校准 / 有效调用与动态升降级 / 评估历史 / 正文快照）

- **起因**：用户对 v2.0 交付提了 8 条复查意见（阈值口径、`§6.3` 动态调整未做、评估无历史、沉淀资产依赖作品正文、两种模型失败语义、新建可直接进内库、真实模型质量未评、含密钥的 `.env.bak` 未处理），并列出 6 个界面问题；随后给出《迭代提示词 V2.1》，要求按 P0 → P1 → P2 严格顺序补齐。本轮先出差距与实施计划（文件 / 接口 / 迁移级），再分派前端与主程并行实现，最后由总管做门禁、生产构建、端到端与界面验收
- **ADR**：新增 **ADR-030**（有效调用定义、动态升降级、评估历史与轻量快照）；阈值 `75 / 60 / S≥21 / A≥16 / B≥11` **保持不变**（真实模型校准只跑出基线，未取得人工标注集，改阈值留待数据齐后另行决策）
- **界面问题1（正文编辑器）**：`纯文本 / Markdown` 顺序改为 **Markdown 在前**并成为默认（`isMarkdownContent` 判定已存内容，纯文本作品仍按纯文本打开）；左右分栏滚动联动——任一侧滚动按百分比镜像另一侧，用「归属令牌 + `requestAnimationFrame`」避免互相打架导致的抖动，程序化滚动不抢焦点
- **界面问题2（目录层级）**：`分类与标签`（管理分类 / 管理标签）与 `账号`（用户 / 角色）改为子一级，复用作品进程的 `.dir-group.is-nested`（缩进 16px，实测左边缘 104 与草稿 / 已完成一致，父项 88）
- **界面问题3（内外库混排）**：列表上方新增三档类型切换 `全部 / 资产 / 作品`（`?type=`），当前档 `aria-current`；切换保留库别、复核状态、等级等其他筛选
- **界面问题4（分栏过窄）**：目录与详情之间加可拖拽分隔条（`--list-width` CSS 变量，300–560px，双击复位 340，键盘 ←/→ ±16、Home/End 到端点），宽度存 `localStorage`，≤1100px 自动隐藏
- **界面问题5（首页指标）**：五个指标全部可点——全部内容 `/workspace`、资产 `?type=asset`、作品 `?type=work`、本周新增 `?added=7d`、待人工复核保持原筛选；`GET /api/objects` 新增 `added=1d|7d|30d`（映射 `createdSince`），列表顶部显示「近 7 天」筛选胶囊可单独摘除
- **界面问题6（提炼太碎）**：提炼提示词改为**模板化契约**——每条必须是可独立理解的知识单元、摘要 60–120 字结论先行、适用场景 ≤40 字、要点 2–4 条、`excerpt` 必须逐字摘自正文连续原文 100–300 字；解析器改为**严格模板校验**（缺字段 / 摘要过短 / 摘录非逐字一律丢弃并记日志），描述统一拼成 `摘要｜适用场景：…｜要点：…`，不再允许一句话碎片成条
- **P0-1 真实模型校准**：新增 `scripts/calibrate-model.mjs`——用 SQLite backup 复制真实库到临时目录、起独立端口 `AUTH_MODE=mock` 实例，只读真实库磁盘副本、绝不改 3000 上的库；对真实外库资产逐条打分并输出六维明细。**首轮基线（5 条真实资产）**：总分 39 / 46 / 44 / 44 / 50，全部 `low_value`；拖分最重的是「关联与已有内库互补」（25–35）与「来源可信度」（30–40）。冷启动期内库近乎为空，「关联」维度系统性压低，属于已知偏差，写入 `docs/evaluation/model-calibration-v2.1.md`。**验收标准（一致率 ≥85%、等级偏差 ≤1 占 80%）尚缺人工标注集，未达标也未判定**
- **P0-2 有效调用与动态升降级**：定义「一次有效调用」= 详情页停留 ≥8 秒 / 打开原文 / 复制 / 引用到新作品，前端在明确动作时上报 `POST /api/objects/{id}/use`（`kind = detail_dwell | open_source | copy | reference`，同资产同动作同人 **1 小时去重**，重复上报返回 `recorded: false`）；服务端写 `asset_usage_events`、`use_count += 1`、`last_used_at` 与审计 `object.use`——**上报只记数、不当场调级**
- **动态规则（第一版）**：由 `POST /api/admin/usage-review` 统一按 30 天窗口判定，复用维度按近 30 天调用次数重算（≥10 → 5 分，≥5 → 4，≥3 → 3，≥1 → 2，0 → 1）。降级优先——闲置 >90 天或「90 天内有 60 天零调用」降一级；升级——近 30 天 ≥5 次且最近调用在 30 天内升一级；**单次最多动一级、S 封顶 C 兜底、同一资产 24 小时内只自动调整一次、锁定的资产跳过**；调级只替换复用维度后按原阈值重算，等级永远由分数推导，不出现「只改等级」；每次调级先写历史再改主表。**当前没有后台定时任务，「用时触发 + 每日补偿」未做，只能手动跑这一轮**
- **P1-1 评估历史**：迁移 `drizzle/0011_usage_value_history.sql` 新增 `value_assessment_history`（append-only：`trigger` ∈ create / settle / review / manual_reassess / auto_upgrade / auto_downgrade / migration，另存 `prev_level` / `prev_scores` / `reason` / `assessed_by`）。所有写 `value_*` 的路径（创建、复核、重评、动态调级、实践结算、批量重评）**先插入历史再更新主表，同一事务**；迁移时为 6 条存量内库资产各补一条 `migration` 初始记录。详情页新增「评估历史」时间线，展示 `B → A`、触发方式与原因
- **P1-2 正文轻量快照**：沉淀与新建内库资产时写入 `content_hash`（正文 SHA-256）、`content_snapshot`（前 2000 字）、`content_snapshot_at`；详情页优先展示快照并标注「完整原文见原作品」，`origin_work_id` 仍作为完整原文入口。作品被删或大改后，内库资产仍能独立说明自己从哪来
- **P2 收紧新建入口**：新建对话框里「选内库」默认禁用，需勾选「我知道这会跳过外库打分与复核」才可启用，勾选后显示「保存后直接进内库：不再走 AI 打分与人工复核，创建即做 5 维评估」；后端继续允许（兼容既有调用），但用户侧默认走两条正路——AI 高分通过、实践沉淀
- **P2 兜底可观测性与批量重评**：`POST /api/objects/reassess` 支持按 `{ids}` 或 `{filter:{level, source}}` 批量重评（单次 ≤50 条，逐条独立，一条失败不影响其余，失败写审计 `value.reassess_failed`）；`GET /api/admin/value-metrics` 返回今日 / 近 7 天兜底数、近 7 天重评失败数、内库 S/A/B/C 分布；列表页支持勾选后「批量重评」
- **锁定等级**：`POST /api/objects/{id}/value-lock`（`{locked: true|false}`）给内库资产加锁，锁后自动升降级跳过并在判定文案里注明「已锁定」——重要资产不会被自动降级
- **数据层**：`objects` 新增 5 列 `content_hash` / `content_snapshot` / `content_snapshot_at` / `value_level_locked` / `last_level_adjust_at`；新增表 `asset_usage_events`（`kind` CHECK、`asset_id + occurred_at` 索引）与 `value_assessment_history`（`trigger` CHECK、`asset_id + assessed_at DESC` 索引）
- **接口**：新增 6 条——`POST /api/objects/{id}/use`、`GET /api/objects/{id}/value-history`、`POST /api/objects/{id}/value-lock`、`POST /api/objects/reassess`、`POST /api/admin/usage-review`、`GET /api/admin/value-metrics`；`GET /api/objects` 新增 `added` 筛选
- **密钥处理**：`.gitignore` 增加 `infra/lightrag/.env.bak-*`（本地环境备份含密钥，永不入库）；该备份文件仍在磁盘上，删除与否由用户决定
- **验收（本轮实跑）**：`scripts/verify-lifecycle-v2.mjs` 提炼夹具升级到新模板契约后**全部断言通过**（提炼 1 条、重复提炼 409、资产数不变、≥75 进内库、60 留复核、内库资产 0 条缺等级、4 个页面与 0 个脚本异常）；`scripts/verify-v21-ui.mjs`（1440 / 390、目录缩进、类型切换、拖拽分栏与持久化、首页五指标、编辑器顺序与双向滚动联动）全部通过；`scripts/verify-v21-batch2.mjs`（本周新增胶囊、快照面板、停留 8 秒计次、打开原文计次、评估历史三条、锁定 / 解锁、新建内库二次确认、批量重评、390 / 1024 断点）全部通过
- **质量门**：`tsc --noEmit` 退出 0；`eslint` **0 error** / 16 warning（既有，均为未使用的 `fail`）；`vitest` **66 文件 916 通过 / 3 跳过**；`check:theme` 129 名 · 0 失败；`check:contrast` 41/41；`next build` 通过。生产实例（端口 3000）已迁移至 0011 并重启，6 条内库资产均有等级，`/api/health` 正常
- **未验证 / 边界**：真实模型质量仍未达「一致率 ≥85%」的验收——缺 30–50 条人工标注集，本轮只有 5 条真实资产的基线（全 `low_value`，含冷启动偏差）；`excerpt` 逐字校验对换行 / 全角空格的容错只按「压缩空白后子串」处理，模型若改写仍会被丢弃；动态升降级只在夹具时间上验证，未经历真实 90 天尺度；批量重评会真实消耗模型额度，未做按账号配额
- **文档**：`05_CHANGELOG`（本节）、`06_API`（6 个新接口 + `added` 筛选 + 新字段）、`02_PHASES`（Phase 6J）、`09_USER_GUIDE`（有效调用 / 锁定 / 评估历史 / 快照 / 新建内库确认）、`10_BACKLOG`（第 12–18 条闭环情况）、`03_DECISIONS`（ADR-030）、`docs/evaluation/model-calibration-v2.1.md`（新增）

## 2026-11-14（第三轮：目录缩进统一 + 筛选工具条全部改为按钮组）

- **起因**：用户看图指出两处——①左侧目录的「浏览」「归属」两组条目与分组标题齐平，看不出从属；②列表上方的「全部 / 资产 / 作品」胶囊条与下方「类型」下拉做的是同一件事，重复且样式不统一，他更接受按钮的点选方式，要求所有下拉都改成按钮
- **目录缩进**：去掉 `DirGroup` 的 `nested` 开关，改为**所有分组的条目统一缩进一层**（`margin-left: 16px` + 从属竖线，选中变绿）。实测分组标题左缘 88、条目 104，工作台 / 检索 / 图谱 / 后台四处一致
- **筛选工具条**：类型、库别、状态、标签、复核状态、价值等级、排序**全部由 `<select>` 改为平铺按钮组**（`FilterChips` + `.chip`），每个条件一行「标签 + 按钮」，点一下即生效，条件之间互不清除；资产下「状态」整行置灰并保留「资产没有状态」提示
- **类型入口合并**：「全部 / 资产 / 作品」成为唯一的类型入口，放进工具条第一行「类型」；顶部独立的 `.type-switch` 胶囊条与对应的 `.type-switch` / `.type-option` 样式一并删除，避免两处入口互相打架
- **实现**：`src/components/object-filters.tsx` 重写为 URL 驱动的 `<Link>` 按钮（刷新与前进后退照常），搜索框仍用 `router.push` 并保留未提交文字的同步逻辑；`globals.css` 用 flex 竖排替换四列网格，紧凑模式（列表窄栏）单独收紧按钮尺寸
- **验收**：`scripts/verify-v21-ui.mjs` 的断言改为按 `[data-filter]` 定位按钮组，实跑全绿——1440 无横向溢出、目录四组条目左缘同为 104、点「资产」写进 `?type=asset` 且列表剩 2 行、刷新保持、390 宽无溢出；`tsc --noEmit` 0；`eslint` 0 error / 16 warning；组件与 lib 测试 23 文件 385 通过；生产包重建并重启 3000，`/api/health` 正常
- **文档**：`09_USER_GUIDE` 的「3.5 筛选与查找」与目录说明同步为按钮组与统一缩进的现状

## 2026-11-14（第四轮：查看原文内联展示、复制兜底、去掉重复的「编辑」）

- **起因**：用户点开作品详情发现内容文件行的两个按钮都不对——「查看原文」变成下载文件，「复制」提示复制失败；同时行内「编辑」与上方「编写正文」是同一个动作
- **查看原文**：链接改为 `?inline=1`。响应头按内容类型决定：文本类（`text/*`、JSON、XML、`.md/.txt/.csv` 等）内联时统一降为 `text/plain; charset=utf-8`——浏览器对 `text/markdown` 会直接下载，`text/html` 还会在本站源里执行脚本；PDF、位图图片原样内联。纯函数抽到 `src/server/http/content-disposition.ts` 并加单测（6 条）
- **复制**：先走 Clipboard API；`navigator.clipboard` 不存在（局域网 http 访问不是安全上下文）或被拒时，退回「隐藏 textarea + `execCommand('copy')`」；两者都失败才提示「浏览器没有允许写入剪贴板，可以点查看原文手动全选」
- **去重**：删掉内容行里的「编辑」按钮，改正文只保留工具栏的「编写正文 / 编辑正文」（同一个编辑器，已有文本主内容时打开原文）
- **验收**：`tsc --noEmit` 0；`eslint` 0 error / 16 warning；`vitest` **67 文件 922 通过 / 3 跳过**（新增 6 条响应头单测）；`next build` 通过；3000 已重启至新构建。浏览器内的真实点击验收未做（需要 Logto 登录态），改动以单测 + 生产构建为据

## 2026-11-14（第五轮：工作台作品星系视图）

- **起因**：用户要求把工作台除左侧目录外整块做成「作品 + 资产」的星系，用来一眼看整体结构（目标规模 1,000–2,000 件）；筛选收成左上可折叠小卡，详情收成右上可开合小卡（默认收起），单击选中、拖动旋转、双击打开，并保留列表作为另一种形态
- **视图状态只认 URL**：缺省 `/workspace` 渲染星系，`?view=list` 显式回列表；详情仍是 `/workspace/{id}`，收起详情回到带完整筛选参数的星系地址。筛选、目录、排序、`added` 在两种形态间共用，前进 / 后退都能还原
- **布局**（`src/lib/object-galaxy.ts`）：确定性阿基米德螺线，一次 O(n) 算完、同输入同输出，按分类扇区分布，越靠核心越新；`GALAXY_LIMIT = 2000` 兜底，`featuredIds` 最多 16 个标签
- **渲染**（`src/components/galaxy/`）：独立 R3F Canvas（`next/dynamic`、`ssr:false`），节点与标签各一次 `InstancedMesh` 绘制，圆点 / 菱形用 SDF + `fwidth` 抗锯齿，外加一圈柔光让单点在远景仍有存在感；中心 `CoreGlow` 用加法混合做出引力核，背景 900 点尘埃；`frameloop="demand"`，静止时不重绘
- **交互**：拖动 / 滚轮由 OrbitControls 处理，位移超过 6px 的按下 - 抬起不算点击；单击选中并在底部出现提示条（标题 + 「打开详情」+ 取消），双击直接开详情卡；Esc 无条件回 `/workspace`。触屏没有双击，走提示条上的「打开详情」
- **两张浮卡**：左上筛选卡默认收起，只显示「筛选」、当前范围标题与「N 颗星 · 作品 · 资产」，展开后是完整筛选与「新建」；右上详情卡 440px、内部滚动、默认不存在。两张卡的折叠状态存 `localStorage`（`pakp.galaxy.filters` / `pakp.galaxy.spin`），同标签页用自定义事件同步，不进 URL
- **视觉返工**：首版星点过小过暗、缺少中心引力、窄屏标签互相遮挡。调大点径（`NODE_SIZE_SCALE` 1.6 → 2.2）、加外圈柔光、加 `CoreGlow`、尘埃 600 → 900；<768px 只保留选中项的标签；截图在 1440 与 390 两种宽度复核
- **React Compiler 规则适配**：不使用 `useEffect` 同步状态，改用 `useSyncExternalStore` 读挂载态、媒体查询与 `localStorage`，事件处理器只写 `event.currentTarget` 的样式——`react-hooks/set-state-in-effect`、`immutability` 均 0 error，没有关闭任何规则
- **降级**：无 WebGL 给 2D 说明卡；首帧未挂载给「正在铺开星系…」占位（与服务端渲染一致，无 hydration 警告）；场景异常由 `SceneBoundary` 接住，页面其余部分仍可用
- **验收**：新增 `scripts/verify-galaxy.mjs`（CDP + 无头 Chrome + SwiftShader，隔离端口、`AUTH_MODE=mock`、临时库 10 条），断言覆盖默认星系、筛选卡默认收起、计数与图例、单击选中、双击开卡、Esc 关闭、筛选卡展开 / 收起与刷新保持、切列表 10 行、390×844 无溢出且标签只剩选中项；开发实例（3137）与生产 `next start`（3138，与 3000 同一份 `.next`）各跑一遍，全部通过。脚本另登记进 `07_PLAYBOOK`
- **质量门**：`tsc --noEmit` 0；`eslint` 0 error / 16 warning（既有）；`vitest` **68 文件 932 通过 / 3 跳过**；`check:theme` 98×4 全通过；`check:contrast` 41/41；`next build` 通过；3000 已重启至新构建
- **未验证 / 边界**：生命周期（在用 / 已归档）筛选仍在页面层用 `filterByLifecycle` 过滤，未下推 SQL；超过 2,000 件时的取舍未在真实规模实测；浏览器验收走软件渲染，未在真实 GPU 上比对帧率
- **文档**：`03_DECISIONS`（ADR-031 及索引）、`02_PHASES`（Phase 6K）、`07_PLAYBOOK`（验收脚本与基线）、`09_USER_GUIDE`（第 2 步、3.5、界面地图）

## 2026-11-14（第六轮：批量导入、AI 分类与自动提炼）

- **起因**：用户希望一次导入一批形态各异的文档（PDF / Word / PPT / Excel / TXT / Markdown / 图片），统一转成 Markdown 落到草稿，再由 AI 判断类型、补标签，并从草稿自动提炼一批外库资产；每次实际 ≤10 份、上限 ≤100 份，不可能逐份手工点「AI 提炼」。同时提供 [Filee](https://github.com/KnifeLemon/Filee) 供参考
- **Filee 的结论：不引入**。核实它是 C# / Avalonia 桌面应用（MIT，约 2.7 万星），263 种格式靠拖放互转，没有服务端库或 HTTP API，输出取向是 PDF / Office / 媒体互转而非 Markdown；引入等于为一条批处理链路多养一个 GUI 进程。**改用已在链路上的 RAGFlow**：PDF / DOCX / PPTX / XLSX / TXT / MD / 图片 OCR 都能解析成分块，把分块按顺序拼成 Markdown 即可，不新增依赖
- **一个新页面 `/import`**（ADR-032）：左侧「选择文件 + 导入选项 + 作业名 + 开始导入」，右侧作业列表与详情。工作台工具栏与「新建」对话框各加一个入口；对话框里只做说明 + 跳转，不重复搭上传器
- **一份文件 = 一条目 = 一个外库草稿**：`origin=imported`、`source=imported`（迁移 `0012` 重建 `objects` 并扩展 CHECK）、`type=work`、`library=external`、`status=draft`，自动挂「批量导入」标签；详情里该维度显示「外部导入」，与「来路」的「导入」区分
- **原文件保留，Markdown 是加工产物**：原文件以 `role=attachment` 上传并解析，分块拼成 `# 标题` + 正文后作为 `role=primary` 上传；`.md` / `.txt` 直接作主内容；附件不删不改名
- **处理顺序由后台 worker 推进**：进程内 5 秒 tick，每轮只推 1 条，阶段 `uploaded → parsing → converting → classifying → ready → extracting → done / failed / skipped`；单条失败指数退避重试 2 次，连续 5 条失败整单停止；进程重启靠库里的 `stage` 续跑
- **AI 分类与词表**：输入文件名 + 正文前 4000 字 + 现有分类 / 标签，输出 `{ title?, category, tags[], confidence, summary }`；标题置信度 ≥0.7 才改写；作业内最多新建 5 个标签、2 个分类（分类需置信度 ≥0.8），归一化重名复用，新建项在作业总结列出
- **提炼不开第二套**：直接复用「从草稿提炼」+ 六维评分链路（≥75 自动进内库）；默认开启、可关闭；单作业模型调用上限 200，超限停止并在总结写明原因，草稿留在「待提炼」
- **本轮修掉的口径问题**：① 作业总结的 `newCategories` 落库改成 `{code,label}` 对象（原先存字符串，前端按对象读会渲染成空白分类）；`modelCalls` / `assetsCreated` 不再写进 JSON，改由列与条目汇总现算，避免两份真相；② 默认作业名改用本机时间（原先用 `toISOString()` 切片，显示的是 UTC，比本地早 8 小时）；③ 停止原因现在会显示在作业总结里，不再只存在库里
- **验收（本轮实跑）**：`tests/server/import-live.test.ts`（`IMPORT_LIVE=1`，临时库 + 真 RAGFlow + 真模型）三份文件（MD / TXT / HTML）跑通全链路：HTML 走「附件解析 → 拼 Markdown 主内容」、分类落到「文章 / 课程」、按需新建标签、提炼出 3 条外库资产、作业 `done`、总结数字与逐条累计一致，跑完删净自己建的 RAGFlow 文档；`scripts/verify-import.mjs`（生产包 + 端口 3139 + mock 身份 + 临时库）在 1440 与 390 两种宽度断言作业标题 / 状态、总结四个数字、新建标签与分类、停止原因、四条逐条阶段、失败重试入口、无横向溢出，全部通过
- **质量门**：`tsc --noEmit` 0；`eslint` 0 error / 16 warning（既有）；`vitest` **72 文件 973 通过 / 4 跳过**；`check:theme` 129 名 · 0 失败；`check:contrast` 41/41；`next build` 通过；生产库已迁移至 `0012`，3000 已重启至新构建（`/api/health` 正常）
- **未验证 / 边界**：PDF / DOCX / PPTX / XLSX / 图片只按白名单放行，本轮实机未跑这些格式（图片还依赖 RAGFlow OCR 配置）；100 份上限、连续失败整单停止、退避重试只有单测；「达到上限后整单继续提炼」没有接口，只能逐份在草稿上提炼；模型给的 `excerpt` 少于 100 字时该条候选会被丢弃（实机里一份短文档 4 条候选全部因此丢弃），这是既有提炼规则，不是导入新增
- **文档**：`03_DECISIONS`（ADR-032 及索引）、`02_PHASES`（Phase 6L）、`05_CHANGELOG`（本节）、`06_API`（5 个新接口）、`07_PLAYBOOK`（验收脚本与基线）、`09_USER_GUIDE`（批量导入用法）

## 2026-11-14（第七轮：图谱与星系的视觉补齐——玻璃卡、透明度、玻璃主题、层级星图）

- **起因**：用户一次提了六件事——① 图谱解析的到底是作品还是资产；② 中心一换图谱就变，该怎么选该看哪个中心；③ 图谱页要能拖拽调卡片透明度；④ 工作台资产星云上的卡片要和 `/graph` 的卡片一个效果；⑤ 把「深空银河」的全部效果改成图谱卡片那种，单独做一个主题；⑥ 作品星云要连起来：发光球做中心 → 大类 → 小类 → 作品，并且旋转要顺
- **口径（回答问题1）**：图谱抽的是**有正文的作品**。作品与资产都能入队同步，但只有 `content_refs` 里有正文的对象才会成为 LightRAG 文档；AI 提炼出的资产只带 2000 字 `contentSnapshot`，不进图谱。图谱页状态行已写明「实体来自已上传正文的作品；资产需自己上传或编写正文后才进图谱」
- **ADR**：新增 **ADR-033**（玻璃卡统一材质、透明度滑杆、第五套主题、层级星图），ADR-031 第 7 条（半径 = 新旧）与第 10 条（不做连线）由 ADR-033 取代
- **问题2（中心怎么选）**：图谱本来就是「以一个实体为中心看它的邻域」，没有哪个中心更权威。控制条里的中心改成**可搜索下拉**（按名称过滤、回车选中），旁边一行说明「换中心 = 换一片关系网；双击画布上的实体也能设为中心」。不做「推荐中心」——那需要一套用户没要求的评分
- **问题3（透明度）**：控制条新增「卡片透明度」按钮，浮层里是 30–100 的滑杆 + 百分比 + 「恢复默认 72%」。改的是全局变量 `--graph-glass-alpha`，`/graph` 三张大卡与工作台星系两张浮卡同时生效；值存 `localStorage`（`pakp.graph.glassAlpha`），刷新保留。修掉一个真 bug：原先 `--graph-glass-alpha` 在 `html` 与 `[data-surface="graph"]` 各声明了一次 72%，行内改 `html` 会被更具体的那条盖住，数字变了卡片没变——现在默认值只留在 `html`，`--graph-glass-bg` 引用变量
- **问题4（星系卡片）**：删掉 `.galaxy-card` 里那份重复的玻璃配方，两张卡只挂 `.graph-glass`（组件里加类），材质从此只有一份；同时把 `/graph` 的指针跟随高光与 3° 倾斜搬到星系外壳，两张卡不再只有静态反光
- **问题5（玻璃星海主题）**：新增第五套主题 `glass`「玻璃星海」。98 个令牌取自深空银河，但表面改成暖棕半透明 `rgba(44,35,28,.58)` 一档，`.nav-rail / .directory / .panel / .object-panel / .overview / .dialog / .toast` 统一 `blur(14px) saturate(130%)` + 金色发丝边 + 160° 静态反光；`.app-frame` 与 `.record-detail` 让开页面底，body 的星云与星点透上来；降级链（无 `backdrop-filter` / 减少透明）回到 92% 实色。主题菜单从 4 个变 5 个，网格 3 列；`check-theme` 按 5×98 校验
- **问题6（层级星图）**：`object-galaxy.ts` 从螺线改成三层同心结构——星核（发光球）→ 大类（第一环，按词表顺序分扇区）→ 小类（第二环，唯一归属：标签×分类计数最多者，并列按分类码点序）→ 对象（外环，绕小类散开；无标签对象直连所属大类，落在标签环以内）。连线两张 `LineSegments`：骨架线 34% 不透明度、叶边 20%，`depthWrite=false`、不参与拾取。点击大类 / 小类 = 写筛选（分类写 code、标签写展示写法，再点取消）；「未分类」不参与点击。超过 600 个对象时叶边按子集抽样（`GALAXY_LOD_THRESHOLD`），2,000 上限不变
- **本轮补的稳定性改动**：① 扇区角度按「词表里有对象在用的大类」固定，筛选到单个大类时它留在原位，不再整盘重排（`layoutObjectGalaxy` 新增 `categoryOrder` 选项）；② 换大类时顺手清掉旧标签，避免「分类 A + 标签只属于 B」的空图；③ 标签层加屏幕空间去重叠，按「选中 → 星核 → 大类 → 小类 → 对象」先到先得，撞上的先藏、转开再出现；④ 自转是时间累加的 0.05 rad/s，与帧率无关
- **验收（本轮实跑，生产包）**：`scripts/verify-galaxy.mjs` 在 `APP_MODE=prod` 下对着 `next start` 的同一份 `.next` 全部断言通过（默认星系、单击选中、双击开卡、Esc、筛选折叠记忆、切列表、390 无溢出、对象标签 0、层级标签 ≤12、1440 下标签互相压住 0 对）；`scripts/verify-graph-glass.mjs` 全部通过，新增断言：五套主题下玻璃标题同色、透明度默认 72%、拖到 30% 后变量与卡片底色一起变、写入本地偏好、刷新保留、恢复默认回 72%；截图见 `docs/screenshots/theme-glass-workspace-1440.png` 与 `.shots/galaxy-hierarchy/`
- **质量门**：`tsc --noEmit` 0；`eslint` 0 error / 16 warning（既有）；`vitest` **72 文件 990 通过 / 4 跳过**；`check:theme` 129 名（31 几何 + 98 主题）× 5 通过 · 字面量 26；`check:contrast` 41/41；`next build` 通过；3000 已重启至新构建
- **未验证 / 边界**：旋转顺滑度只在无头 Chromium 的软件渲染上看，未在真实 GPU 上测帧率；2,000 件规模下的层级密度与 600 的 LOD 阈值未用真实数据验过；30% 最透时卡片压在亮星点上正文会变难读（用户可自行调回，未做对比度下限）；小类归属按当前筛选结果统计，筛到单个大类时同一标签可能换挂到另一个大类（扇区角度已稳定，节点位置不会整盘跳）；窄屏保留星核 / 大类 / 小类标签，多标签时靠去重叠隐藏
- **文档**：`03_DECISIONS`（ADR-033）、`02_PHASES`（Phase 6M）、`06_API`（无接口变化，未改）、`07_PLAYBOOK`（验收脚本与坑）、`09_USER_GUIDE`（主题、透明度、中心选择、层级图例）、`10_BACKLOG`、`01_ARCHITECTURE`

## 2026-11-14（第八轮：主题菜单错位、玻璃主题下的卡片配色）

- **起因**：用户切换主题后发现两处不对——① 主题菜单弹出后掉到页面下方、压在目录上；② 卡片的底色和新主题对不上，希望卡片颜色与效果跟主题保持一致
- **问题1（菜单错位）根因**：「玻璃星海」给 `.nav-rail` / `.directory` / `.panel` 加了 `backdrop-filter`，而**带滤镜的祖先会成为 `position: fixed` 后代的包含块**。主题菜单的 `.theme-switch-layer` 是 `fixed inset: 0`，于是不再相对视口，而是缩成侧栏那一小条，面板的 `left: 88px / bottom: 16px` 把它推到栏外。凡是切到带滤镜的主题都会出现，深空银河等实底主题不会
- **问题1 修复**：菜单改用 `createPortal` 挂到 `document.body`，挂载后才渲染（`useSyncExternalStore` 读挂载态，不在 effect 里 setState）；浮层同时带上 `theme-switch--rail|home` 类，原有定位与主题覆盖规则照旧命中。今后任何带滤镜的祖先都不会再困住菜单
- **问题2（卡片颜色）**：玻璃星海只把「面板」换成了暖棕玻璃，图谱页的 `.graph-glass` 仍按 `--graph-canvas` 取近黑色，同一页里面板与浮卡两种材质。现在在 `[data-theme="glass"] [data-surface="graph"]` 里把浮卡底色改为 `--card-glass × (--graph-glass-alpha × 1.4)`（乘 1.4 是为了让默认 72% 刚好落到 `--card-glass` 本来的 50% 不透明度，与目录、面板同浓度；滑块 30–100 照旧生效），边框改用 `--card-glass-border`，两层反光（`--graph-glass-sheen-*`）从白色换成强调色，和主题面板的 160° 斜向反光同族。舞台本身仍是深空，只有卡片换材料
- **踩到的坑**：`--surface` / `--surface-2` 在 `[data-surface="graph"]` 里已被重定义成画布与强调色的混合，拿它们当卡片底色会得到一层灰白（实测 `rgba(246,227,198,0.07)`）；只有 `--card-glass` 还是主题原值
- **验收（生产包 + 独立实例）**：`scripts/verify-graph-glass.mjs` 新增两组断言并全部通过——① 玻璃星海下 `.graph-bar` 的背景是暖色 `rgba(48,38,30,.50)`，合成后与目录（实测 `28,24,22`）同层，且与深空银河的 `rgba(6,5,10,.72)` 不同；② 打开主题菜单后，面板 `left=88 / 距底 16 / 宽 272`，完整落在视口内，浮层父节点是 `BODY`。截图 `docs/screenshots/theme-menu-glass-1440.png`、`graph-glass-2d-glass.png`
- **质量门**：`tsc --noEmit` 0；`eslint` 0 error / 16 warning（既有）；`vitest` 72 文件 990 通过 / 4 跳过；`check:theme` 129 名 × 5 · 0 失败 · 字面量 26；`check:contrast` 41/41；`next build` 通过；3000 已重启至新构建
- **未验证 / 边界**：只调了玻璃星海这一套；深空银河等四套的图谱卡本来就是中性深色，与各自面板一致，未改。菜单挂到 body 后，`/` 首页右上角入口的定位同样改为相对视口（规则本来就是 `right: 24 / top: 64`），截图未覆盖首页入口
- **文档**：`05_CHANGELOG`（本节）、`07_PLAYBOOK`（两条坑 + 验收口径）、`02_PHASES`（Phase 6M 补记）、`01_ARCHITECTURE`（5.13 补充）

## 2026-11-14（第九轮：深空银河换成冷调星云，目录与浮卡统一玻璃）

- **起因**：用户在深空银河下提了两点——① 目录（左栏、列表列）和卡片在颜色与效果上不是一种东西，他喜欢卡片那种效果和底色；② 深空银河不该是一套橙色，真实的深空配色应该更漂亮
- **诊断**：主题的底色本来就是带紫的深空黑（`--surface #0e0c13`），「橙」来自强调色暖金 `#e9c08a`——它铺在按钮、选中项、头像、图标上，整站读起来就是橙色；同时目录是实色块 + 一条细线，浮卡是 72% 画布玻璃 + 细边 + 160° 斜向反光，两者确实是两套材质
- **ADR**：新增 **ADR-034**（冷调星云配色、常驻容器与浮卡共用玻璃、玻璃星海同步冷调）
- **配色**：强调色从暖金改为月白星辉 `#b4bcff`（hover `#d2d8ff`、按钮文字 `#0a0a15`），`--gold-*` / `--brand-*` 一并换成月白；表面保持冷底（`#0c0c17` / `#131322` / `#1a1a2c`），文字 `#eef0fa` / `#b9bed2` / `#8c92a8`；页面底星云改成紫 + 深蓝两层，星点改月白。状态色不动：成功绿、警告琥珀、危险红仍是语义色
- **材质统一**：`.nav-rail / .directory / .record-list / .panel / .object-panel / .overview / .dialog / .toast / 主题菜单 / 非玻璃工具条` 统一用 `--card-glass` 底 + `hairline` 细边 + 14px 模糊 + 160° 强调色反光；`.app-frame` 与 `.record-detail` 让出实色底，页面星场透上来，半透明才有东西可模糊。浮卡额外保留指针跟随高光与 3° 倾斜，不扩散到常驻面板。无 `backdrop-filter`、`prefers-reduced-transparency` 两条降级回落实色
- **星系浮卡**：`[data-theme="galaxy"] [data-surface-galaxy]` 让两张浮卡引用同一份 `--card-glass`（默认 72% × 1.2 正好等于目录的 86%），细边与文字换成主题冷调；`/graph` 舞台的 12 个令牌与节点色不动，图谱页配色不受影响
- **玻璃星海**：同步换成冷调玻璃（半透明表面 + 更强星场），它与深空银河从此是同一配色的玻璃版与实色版，不再是暖棕 / 冷黑两个家族；主题提示改为「默认，冷调星云」
- **验收（生产包）**：`check:theme` 129 名 × 5 · 0 失败 · 字面量 26；`check:contrast` 41/41（门槛未降）；`tsc` 0；`eslint` 0 error / 16 既有 warning；`vitest` 72 文件 990 通过 / 4 跳过；`next build` 通过；`scripts/verify-galaxy.mjs`（`APP_MODE=prod`，1440 + 390）全部断言通过、无横向溢出、标签重叠 0；`scripts/verify-graph-glass.mjs` 全部断言通过（主题菜单位置、透明度 72→30→刷新保留→恢复 72、玻璃卡为冷调且与银河不同）
- **实测取色**（1440 生产包）：页面底 `4,4,10`；目录 `12,12,24`；强调按钮 `180,188,255`；玻璃主题图谱卡 `srgb(0.102,0.102,0.180)/0.5`
- **边界**：首页银河与登录页的固定深色体系（`[data-surface="cosmic"]` + `GALAXY_PALETTE`）是独立配色，本轮未动；暖金仍留在星系的作品节点与图例里，作为「星」的点缀，不再是界面装饰色；深空银河与玻璃星海现在同族不同材质，主题菜单的色点会比较接近
- **文档**：`03_DECISIONS`（ADR-034）、`02_PHASES`（Phase 6M 补记）、`07_PLAYBOOK`（两条新坑）、`09_USER_GUIDE`（3.10 主题表）、`01_ARCHITECTURE`（5.13）

## 2026-11-14（第十轮：舞台跟着主题走——图谱、作品星系、首页星系）

- **起因**：用户在深空银河下提了三处不一致——① `/graph` 的图谱星系切了主题没有变化，和页面风格不是一个体系；② 他喜欢工作台那张玻璃浮卡（「筛选 / 11 颗星·作品 4·资产 7」）的材质，希望这种玻璃星海效果铺到全局，尤其图谱星河里也要跟着变；③ 首页搜索框后面的旋转星系是暖棕色，希望也能跟着主题换色
- **诊断**：三处都不读主题——图谱的 12 个舞台令牌写在 `[data-surface="graph"]` 的固定深色块里（ADR-022 的有意设计）；作品星系的层级色（大类 / 小类 / 骨架 / 叶边）是 `object-scene.tsx` 的常量；首页场景用常量 `GALAXY_PALETTE`，`--cosmic-*` 也是暖色。第 ② 点的玻璃材质在第九轮已经统一（目录、浮卡、图谱卡同一份 `--card-glass`），真正缺的是舞台配色
- **ADR**：新增 **ADR-035**（舞台跟着主题走）；ADR-034 第 5 条与「首页固定深色」的结论由它取代
- **图谱舞台（问题1）**：新增 `[data-theme="X"] [data-surface="graph"]` 覆盖——画布、六类节点、星盘底、正文、两级边、强调色，加上作品星系的 6 个层级色；2D 阅读面另给画布与边色。实测五套主题的 `--graph-node-concept` 分别是 `#c9c2f7`（深空银河 / 玻璃星海）、`#a9d3b5`（松林绿）、`#e9c08a`（暖沙，沿用原暖金）、`#a9c4f5`（午夜蓝）；画布 `#06060f / #06060f / #060c09 / #06050a / #060912`。玻璃令牌从画布派生、状态色保留语义，不重复写
- **运行时换色**：新增 `useThemeId()`（MutationObserver + `useSyncExternalStore` 订阅 `<html data-theme>`）。图谱 3D 在主题变化时重读令牌并同步 `setClearColor`；工作台星系把配色注入 React Context，外层按 `key={theme}` 重建画布；首页场景按主题重建渲染器
- **首页星系（问题3）**：`GALAXY_PALETTES` 给五套主题各一组 13 色（深空 / 玻璃为冷调月白紫、松林为绿、午夜为蓝、暖沙保留暖金），`createGalaxyRenderer` 与粒子构建器接受 `palette`；`--cosmic-*` 同步按主题覆盖（标题渐变、占位文字、星云、玻璃浮层）。实测 pine 标题 `rgb(238,244,239)`、galaxy `rgb(238,240,250)`
- **静态底图**：`/galaxy/poster?theme=X` 支持显式配色，`phase5-capture.mjs poster` 一次产出 `public/galaxy/{galaxy,glass,pine,sand,midnight}-{1920x1080,1170x2532}.jpg` 共 10 张（165–256KB，均低于 400KB 上限）；`galaxyPosterFor(theme)` 选图，未知主题回落到深空银河。首页实测 pine → `/galaxy/pine-1920x1080.jpg`、galaxy → `/galaxy/galaxy-1920x1080.jpg`
- **踩到的坑**：① 午夜蓝的冷蓝强调色作 22% 发丝边只有 1.46:1（看不见），该主题单独改用 26% 的正文色作玻璃描边；② `check-contrast` 原先对玻璃令牌只认 `var(--x) N%` 与 `var(--x) var(--alpha)` 两种写法，玻璃星海的 `calc(var(--graph-glass-alpha) * 1.4)` 与午夜蓝的 `var(--card-glass-border)` 直接 rg​ba 都要单独认；③ 舞台令牌会被更早的主题作用域规则（玻璃星海的玻璃底色）覆盖，校验时必须把主题块、舞台底座、主题覆盖按层叠顺序合并
- **验收（生产包）**：
  - `check:theme` 129 名 × 5 · 0 失败 · 字面量 26；`check:contrast` 从「舞台只算一次」改为逐主题合并覆盖后计算，**5 × 41 组全部通过**（午夜蓝玻璃边修好后从 1.46 提到 1.57）
  - `scripts/verify-graph-glass.mjs` 全部断言通过：五套主题的舞台节点色、画布、强调色均可读，暖沙仍为暖金、深空银河不再是暖沙那套色；「五套标题同色」的旧断言改为「标题 = 自己的 `--graph-core`」（实测五套逐一相等）
  - `scripts/verify-galaxy.mjs`（生产包，1440 + 390）全部断言通过，作品星系在深空银河下已是冷调
  - `scripts/phase5-capture.mjs theme`（隔离 mock 登录端口）全部通过：菜单 5 个选项、方向键切到玻璃星海、回到午夜蓝、Esc / 点外关闭、强刷 10 次首帧稳定、**首页配色与静态图都跟着主题走**
  - 截图：`docs/screenshots/graph-glass-2d-{glass,pine,sand,midnight}.png` 等；静态图在 `public/galaxy/`
- **质量门**：`tsc --noEmit` 0；`eslint` 0 error / 16 warning（既有，新增的 3 条已清理）；`vitest` 72 文件 993 通过 / 4 跳过（新增 3 条：逐主题静态图、主题配色、未知主题回落）；`next build` 通过；3000 已重启至新构建
- **未验证 / 边界**：切换主题会重建 3D 场景，真实 GPU 上的重建耗时未测；10 张静态图按需下载，首页只加载当前主题那张，但部署时需要把 `public/galaxy/` 一起带上；`content.jpg` 仍是未跟踪文件，未纳入
- **文档**：`03_DECISIONS`（ADR-035，ADR-034 状态更新）、`02_PHASES`（Phase 6M 补记）、`07_PLAYBOOK`（三条坑 + 验收口径）、`09_USER_GUIDE`（主题表补「舞台与首页也跟着变」）、`01_ARCHITECTURE`（5.13）

## 2026-11-14（第十一轮：导入作业指定大类、推进租约与姜胡说知识库全量导入）

- **起因**：用户在「得到大脑」里把自己订阅的抖音作者「姜胡说」的历史作品全解析成了文字笔记，要求一次倒进本项目——**大类固定「姜胡说知识库」，小类由 AI 判断**，直接落外库
- **诊断**：ADR-032 的流水线只有一条——模型从现有分类里挑，挑不中才新建；既不能强制大类，也让 AI 的产出浪费在猜分类上。另外 587 条按 5 秒一条的单线程推进要跑几个小时，多开推进者又没有互斥
- **ADR**：新增 **ADR-036**（指定大类 + 推进租约）
- **指定大类**：`import_jobs.category_code`（迁移 `0013`）；`createImportJob({ category })` 接受名称或 code，有就复用、没有就按词表规则新建，停用的分类拒绝建作业；导入页加「指定大类」选择器，留空＝交给 AI
- **小类按主题起名**：指定大类时分类清单收敛为这一个，计划阶段强制不新建分类；同时换掉系统提示词里「优先复用现有标签」那一条，改成「这份资料的小类，2–3 个 2–8 字主题词，只有主题确实相同才复用」；每作业新建标签上限由 5 放宽到 10（`IMPORT_TOPIC_MAX_NEW_TAGS`，经 `VocabularyBudget.maxNewTags` 覆盖默认值）
- **推进租约**：`import_items` 新增 `claimed_at` / `claimed_by`（迁移 `0014` + 索引）；`advanceImportOnce` 先用 `UPDATE … WHERE claimed_at IS NULL OR claimed_at <= now` 做一次性 CAS 认领，默认租约 10 分钟，阶段跑完 `finally` 释放，推进者崩溃后到期自动回到队列
- **全量导入（真实数据）**：`scripts/import-jiaohushuo.ts`（`seed` / `drive` / `status`）把 587 份 Markdown 分 8 个作业（≤100 份/作业）灌入，全部 `done`：
  - 587 个外库草稿，`library=external` / `status=draft` / `origin=imported`，大类全部「姜胡说知识库」
  - 标签全部由 AI 按本篇主题生成，共 **102 个**，Top：个人成长 154、内容创作 128、思维方法 81、学习方法 76、赚钱思维 66、短视频 65、行动力 57、经验分享 41、自媒体 35、低成本创业 35
  - 无标签对象 **0**；每条都写了 40–80 字摘要；按设置停在「待提炼」（未开启自动提炼）
  - 时间跨度 2025-01-12 → 2026-11-13，与用户给的起始日期一致
- **踩到的坑**：① 文件名带 4 字节 emoji（`🐮`）被 RAGFlow 拒——`Illegal mix of collations (utf8mb4_unicode_ci,IMPLICIT) and (utf8mb3_general_ci,COERCIBLE)`，改名后单独补导成功；② RAGFlow 单容器并发解析约 16 篇/分钟，587 篇排队约 35 分钟，前端看到的「解析中」是队列而不是卡死；③ 驱动脚本一开始 `continue` 不停顿，90 秒里空转 56,973 次，改成 `parsing` 阶段轮询退避 400ms
- **质量门**：`tsc --noEmit` 0；`vitest` 通过（新增「指定大类的作业用更宽的标签上限」「指定大类时换掉标签提示词规则」两组断言）；`next build` 通过；3000 已重启至新构建
- **未验证 / 边界**：上传侧尚未自动清洗 emoji 文件名；RAGFlow 解析并发由容器自身决定，未调参；租约只保证不重复跑同一阶段，不保证顺序
- **文档**：`03_DECISIONS`（ADR-036）、`02_PHASES`（Phase 6N）、`07_PLAYBOOK`（三条坑）

## 2026-11-15（第十一轮补齐：平移、三维星系、资产每日复核、编辑弹窗、三套新主题）

- **起因**：用户在上一轮之后提了五件事——① `/graph` 与工作台的星系只能转不能挪，想看清画面边上一团节点只能反复转向或缩放；② 作品星系摊成一张薄盘，读不出「星系是一个体积」；③ 资产的降级规则写全了却没人触发，问「它到底会不会自己跑」；④ 编辑弹窗太窄，长标题与多标签挤成一列；⑤ 主题只有五套，要再加暖金深色、冷青科技与低饱和紫三种取向，**布局与信息层级完全不动，只换配色与氛围**
- **ADR**：ADR-037 / ADR-038 / ADR-039 由「实施中」转「已实施」；索引表补 ADR-033 ~ ADR-036 四行（此前只加在正文、漏了索引）
- **平移（ADR-037）**：`/graph` 的 3D 舞台与工作台作品星系都支持右键拖拽、空格 + 左键拖拽平移，左键仍是旋转，2D 图谱原本就能左键平移、本轮不动。空格是修饰键不是快捷键：按下期间页面不滚动、不触发节点选中、悬停切换与双击打开；`input` / `textarea` / `select` / 按钮 / `contenteditable` / 链接内不拦截空格，照常输入；窗口失焦与可见性变化清空按键状态，避免切回来时长按判定残留。新增客户端模块 `src/lib/space-pan.ts`（引用计数的键盘状态 + 失焦 / 可见性变化清空），两处舞台共用一份
- **相机复位**：换主题、换布局等触发重新取景的路径，`OrbitControls.target` 与相机位置一起复位到原点——只复位相机不复位 target 会让视角越切越偏
- **三维星系**：`layoutObjectGalaxy` 由「薄盘 + 高度抖动」改为三维体积分布——大类 ±0.30、小类 ±0.34（带倾角）、作品 ±0.26，`spherical()` 用 lift 与 `planar = √(1 − lift²)` 摊开，包围盒半径改用 `hypot(x, y, z)`。星核 → 大类 → 小类 → 作品的层级、连线、`hash01` 唯一随机源、O(n)、2,000 上限与 >600 LOD 全部不变，标签与点选跟随新坐标；新增「三维体积」单测
- **资产每日自动复核（ADR-039）**：规则早就写全（ADR-030 的 C/B/A/S 四级、最低 C、90 天未用或 60 天未用且近 30 天零调用、同资产 24 小时最多一次、锁定跳过），落地的却只有 `POST /api/admin/usage-review` 一个手动接口——没人点就一天也不会跑。本轮加进程内调度器：随 Next instrumentation 在 Node 运行时挂载，unref 定时器，首次检查 45 秒、之后每 10 分钟轮询，默认本地 03:10 之后跑当天一次；`settings` 表落 `usage_review:last_run`，用单条 UPSERT `WHERE value_encrypted <> today` 做原子去重，失败回滚释放；身份 `sub=system:usage-review`；复核逻辑本身不改，仍走 `runUsageReview`。`/admin/system` 新增「资产复核」面板：规则摘要 + 「立即复核」按钮（需 `settings:write`），跑完显示 扫描 / 调整（升级 · 降级）/ 锁定跳过 / 失败
- **编辑弹窗加宽**：`object-actions.tsx` 编辑态加 `dialog-edit` 类，`globals.css` 用 `.dialog.dialog-edit { width: min(870px, calc(100vw - 32px)); }` 双类名压过各主题的 `.dialog` 宽度——单类名会被各主题更具体的规则盖住
- **三套新主题（ADR-038）**：主题由 5 套扩到 8 套，新增 **青磁脉冲**（`#05080F` / `#0A101C` / `#22D3EE` / `#06B6D4` / `#E0F2FE` / `#94A3B8` / `#1E293B`）、**琥珀深渊**（`#0C0A09` / `#1C1917` / `#F59E0B` / `#D97706` / `#FEF3C7` / `#A8A29E` / `#292524`）、**雾紫极简**（`#0F0B14` / `#1A1523` / `#A78BFA` / `#8B5CF6` / `#EDE9FE` / `#A1A1AA` / `#2E2A3A`），每套 7 个基色严格按给定值，98 个主题令牌块与现有五套块集合完全相等。同步了主题注册表、3×3 主题菜单、主题 token 完整性检查（E1–E8，字面量基线 26）、对比度检查、图谱舞台（3D 的 12 舞台 token + 6 个星系节点色，以及 2D 阅读面）、首页 cosmic 配色、`GALAXY_PALETTES`；每套生成桌面 / 移动两张首页底图 `public/galaxy/{qingci,amber,mist}-{1920x1080,1170x2532}.jpg`。页面布局与信息层级未动
- **踩到的坑**：① **五套主题的令牌都写在 `globals.css` 一个文件里**，多人并行改必然冲突，本轮做了一人一文件的所有权划分（三套主题 + 舞台 + 弹窗宽度由前端设计负责，星系布局由图谱 Coder 负责，复核后端由主程负责，文档由文档负责），构建与重启只由总控做一次；② **并行改动期间 Designer 跑测试撞上 图谱 Coder 正在改的 `object-galaxy.ts`**（`polar is not defined`），对方完成后自然恢复——并行开发时不要把别人改到一半的测试失败当成回归；③ **用合成 pointer 事件在浏览器里模拟右键拖拽**会触发 `setPointerCapture` 的 `NotFoundError`（没有真实 pointer id），这是合成事件的产物不是应用 bug，3D 平移要在真实浏览器里手拖验证；④ **隔离验收实例**必须用同一份 `.next` 构建 + `AUTH_MODE=mock` + 临时库副本，但 mock 身份 `sub=mock-local-user` 与真实库的 `owner_sub` 不一致会看到 0 条数据，只能改临时库副本，不能动真实库；⑤ **主题新增的固定成本**是「一份令牌块 + 两处脚本登记 + 舞台 / 首页两套覆盖 + 两张底图」，漏任何一处切主题后都会留一块旧配色，`galaxy-config.ts` 的 `Record<ThemeId, GalaxyPalette>` 由类型检查兜底
- **验收（生产包）**：
  - 平移：图谱 Coder 在真实浏览器实测右键拖拽把 WorkBuddy 从 (800,470) 移到 (1030,573)；空格 + 拖拽可平移；空格期间不滚动、不选中；相机复位后中心回到原点；2D 图谱原有平移不受影响
  - 复核：点「立即复核」返回 扫描 3 条 / 调整 0 条（升级 0 / 降级 0）/ 锁定跳过 0 / 失败 0
  - 弹窗：编辑弹窗 870px、库别迁移弹窗仍 580px、删除弹窗 420px
  - 主题：菜单 8 个选项；三套主题的 7 个基色与给定值逐字相等；工作台与 `/graph` 截图配色正确、星系有纵深
- **质量门**：`npm run verify` 通过——`check:theme` 129 名 × 8 套 0 失败、`check:contrast` 8 × 41 组全部通过、`typecheck` 0；`npm test` 73/75 文件、1,020 通过 / 4 跳过；`npm run build` 通过；3000 已重启至新构建，健康检查 200
- **未验证 / 边界**：3D 平移的视觉确认由图谱 Coder 的真实浏览器测试承担，总控自己的合成拖拽受 `setPointerCapture` 限制未能直接截图对比；三套新主题在真实 GPU 上的切换重建耗时未单独测；每日复核调度器按 03:10 的真实自然触发未等到（用 `runUsageReviewTick` 单测 + 面板手动入口覆盖）
- **文档**：`03_DECISIONS`（ADR-037/038/039 转已实施、补 ADR-033–036 索引）、`02_PHASES`（Phase 6O）、`07_PLAYBOOK`（本轮五条坑与隔离验收口径）、`09_USER_GUIDE`（平移手势、三维星系、每日复核与「立即复核」、870px 正文编辑窗、八套主题表）、`05_CHANGELOG`（本节）

## 2026-11-15（第十二轮：导入未提炼可见、批量补提炼、可配预算）

- **起因**：ADR-040 落地前，库里 588 条导入条目中有 **587 条其实是「停在待提炼」**（`stage=done`、`error` 全是「已按设置停在待提炼（未开启自动提炼）」），8 个作业也全部显示 `done`、`auto_extract=0`、没有任何一次提炼调用。也就是说「587 篇卡在待提炼」在界面上表现为「全部完成」。三个成因：① 200 次上限是常量且把分类调用一起算进去（100 份的分类就要 100 次，走到提炼必然越线）；② 停在提炼前也写 `done`，状态机里没有「未提炼」这个值；③ 没有整单续跑入口，只能逐份打开草稿手动提炼
- **ADR**：新增 ADR-040（索引与正文同步），实施完成后由「实施中」转「已实施（2026-11-15）」
- **条目与作业状态**：条目新增终态 `pending_extract`（界面「未提炼」），`done` 只表示「真处理完」；`activeImportItemStages` 不含它（worker 眼里是终点），`terminalImportItemStages` 加它。作业新增 `partial`（「部分完成」）：`无进行中条目 && pending_extract > 0` 由 `refreshJob` 派生，视为收尾态——上传与取消闸门都拦它，只能「提炼这批」
- **停法统一归位**：未开自动提炼 / 达到本批上限 / 今日额度用完 / 未绑大模型，四条路径都落 `pending_extract`，并在同一次推进里把本作业其余未被租约的 `ready` 一并归位（一条 `UPDATE`，不调模型、不跨作业），避免 587 条逐条空转 49 分钟；连续失败熔断改为只数本批窗口内的失败（`updated_at >= extract_started_at`），作业被判 `failed` 时同样归位 `ready`
- **「提炼这批」**：新增 `POST /api/import/jobs/{id}/extract`，一个事务里 CAS `partial|failed → running`、把批次基线重置为当前 `extract_calls`、把 `pending_extract`（含遗留 `ready`）改回 `ready`，只入队不跑长任务；重复点击 / 正在推进 / 已取消都是 409，`done` 且无未提炼返回 `200 { queued: 0 }`；单条重试对 `pending_extract` 返回 409，文案指向「提炼这批」或草稿侧单独提炼
- **预算改设置项**：`import:extract:batch_limit`（默认 400）、`import:extract:daily_limit`（默认 1200），0 表示不限，合法值 0 或 20–20000；只约束提炼，分类不计入。新增 `GET` / `PUT /api/settings/import`（`settings:read` / `settings:write`），越界 400 并指名 `details.field`，保存写审计 `settings.import.update`。新服务 `import-budget-service.ts`；当日用量存 `settings` 的 `import:extract:daily_used:<本地日期>`，原子 UPSERT，缺失或脏值按 0 计并 warn；`/import` 顶部新增「提炼预算」小卡
- **视图与文案**：`ImportJobView` 增 `pendingExtract` 与 `extractCallsUsed`，`modelCallLimit` 保留字段名、语义改为「本批提炼上限」（取设置项）；作业列表每行「未提炼 N」、详情头部指标、逐条「只看未提炼」开关（本地状态，不进 URL）；进度条分母仍是 `total`，`pending_extract` 计入「已收尾」但用另一段颜色，caption 为「完成 D · 未提炼 N · 失败 F · 跳过 S」，否则会出现「100% 且 587 篇未提炼」的自相矛盾画面
- **迁移 0015**：按 0012 的「建新表 → 拷贝 → 删旧表 → 改名 → 重建索引」重建 `import_jobs`（`status` 增 `partial`，新增 `pending_extract` / `extract_calls` / `extract_budget_base` / `extract_started_at`）与 `import_items`（`stage` 增 `pending_extract`，`resume_stage` 不加）；只按三条固定停止文案回填，拿不准的行留在 `done`。**0016 更正**：0015 只重算了作业上的 `pending_extract`，`done` / `failed` / `skipped` / `total` 还是旧缓存，同一个条目既算完成又算未提炼（界面出现「已收尾 2 / 1 份」）；0016 按 `import_items.stage` 重算四个计数。不直接改 0015：drizzle 的 SQLite 迁移器按 journal `when` 判断跳过（只执行 `when` 大于库里最后一条 `created_at` 的迁移），已执行的文件改了也不会重跑——现有库永远停在旧 SQL、新装库拿到新内容，两边分叉。journal 到 `idx: 16`，共 **17 条**迁移
- **实测（生产库 `data/app.db`，只读查询）**：迁移 17 条；`import_items` 588 条 = **587 `pending_extract` + 1 `failed`**；8 个作业全部 `partial`，`sum(pending_extract) = 587`、`done` 合计 0，每个作业都满足 `done + failed + skipped + pending_extract = total`（8 个分列 3 / 100 / 100 / 99 / 100 / 100 / 84 / 1，其中 100 那个作业含 1 条失败）
- **实测（生产包隔离实例：现成 `.next` + mock 身份 + 库快照）**：作业列表 8 行，行内「部分完成 · 未提炼 N」，合计 587；详情「已收尾 1 / 1 份 · 100%」+ 图例「完成 0 · 未提炼 1 · 失败 0 · 跳过 0」；提炼预算卡「本批上限 400 次调用 · 今日已用 0 / 1,200（含默认值）」；「只看未提炼」计数正确；1440 宽无横向溢出（390 宽由前端设计单独验证）
- **实测（批量链路）**：对 3 条未提炼的作业并发发两次 `POST .../extract` → 一次 `200 { queued: 3 }`、一次 `409`「作业正在推进，不能重复提炼」；12 秒后作业回到 `partial`、`pendingExtract=3`、`stopReason` 为「未开启自动提炼：本作业 3 篇草稿已停在未提炼。」，worker 日志走完 `partial → running → partial`
- **迁移演练**：新增 `scripts/rehearse-import-extract-migration.mjs`，在 `VACUUM INTO` 快照的副本上从 0000 跑到最新；报告 `ok`、`failures` 为空。新增三条断言：每个作业四个计数之和 = `total`、作业 `done` 合计 = `done` 条目数、迁移条数 = journal 条数；另核对索引齐全、外键自检为空、重复打开不二次执行
- **质量门**：`tsc` 0；`eslint` 0 error / 16 条旧 warning；`vitest` 76 个文件、1,038 通过 / 4 跳过；`npm run build` 通过；3000 已重启至新构建，健康检查 200
- **复核时发现的口径问题**：`npm run lint`（`eslint .`）现在会扫到 `.shots/tmp/import-prod-verify/chrome/` 下无头浏览器留下的临时 profile，报 43 个 error（全是第三方扩展文件，`.shots` 已在 `.gitignore` 里）；源码口径以 `eslint src scripts tests` 为准（0 error / 16 warning）。临时 profile 应在验收结束后删除，已写进 `07_PLAYBOOK` 5.4.5
- **未验证 / 边界**：① 每日上限触发与「未绑定大模型」的真实停因没有在真实模型环境跑到耗尽，只用单测 + 关闭自动提炼的真实链路覆盖；② `GET /api/settings/import` 的 `source` 只在两个上限都保存过时返回 `saved`，否则 `default`（前端「含默认值」文案与该口径一致），未做成逐字段来源；③ 预算在进入提炼前判定，最后一条最多越界 6 次调用；④ 每日计数与模型调用不同事务（先调用、后计数），进程崩溃会少计最近一次调用
- **文档**：`06_API`（12.8 / 12.9 两条新接口、`pending_extract` / `partial`、`pendingExtract` / `extractCallsUsed`、`modelCallLimit` 语义、端点总数 59 → 62）、`03_DECISIONS`（ADR-040 转已实施 + 0016 说明）、`07_PLAYBOOK`（本轮五条坑）、`02_PHASES`（Phase 6P）、`09_USER_GUIDE`（未提炼、提炼这批、提炼预算与四种停法）、`05_CHANGELOG`（本节）

## 2026-11-15（第十三轮：批量导入分区与一键提炼、立体扇面星系、2D 拖拽、列表真分页）

- **起因**：用户贴了导入页截图：「布局有些混乱」，要左侧一个「批量导入 / 批量提炼」的小目录、点哪边右边显示哪边，并直说「提炼我一个一个点着不太友好，我需要最少的操作量实现我的需求」。当时库里 587 篇草稿分散在 8 个作业里，旧做法要进每个作业各点一次「提炼这批」，合计 8 次点击；导入页又把上传、选项、作业列表、作业详情挤在一条纵向长页里，作业标签横向溢出。同一轮还顺手修了作品星系看不出扇面、标签只有一部分有名字、2D 图谱不能拖、工作台列表按取样算数字偏少这几处
- **ADR**：新增 ADR-041（索引与正文同步，状态「已采纳·已实施（2026-11-15）」）；ADR-040 的预算、停因与「提炼这批」语义全部保留，不被取代
- **分区导航（ADR-041 第 1–3 条）**：`/import?tab=import|extract`，缺省 `import`；`parseImportTab` 只认两个值，其余静默回 `import`。左侧窄目录两栏「批量导入」「批量提炼」，角标分别是作业数与剩余未提炼篇数（`unrefinedCount` = 停在未提炼 + 本批在跑，否则刚点完一键提炼角标就掉到 0）；窄屏降级为两枚分段按钮，DOM 与读屏文案不变。分区状态由服务端 `searchParams` 首屏渲染、客户端 `useSearchParams` 跟随，刷新 / 前进后退 / 分享链接都回到同一屏。批量导入分区内容与行为原样保留，只调栅格
- **批量提炼分区**：四个数字「待提炼（篇）· 可提炼作业 · 今日已用 / 上限 N · 今日可提炼（篇，按每篇约 4 次调用折算）」；默认全选所有还有未提炼的作业，取消勾选后主按钮从「一键提炼全部（N 篇）」变为「提炼选中 N 篇」；额度提示分四档（不限 / 选中量在额度内 / 额度只够一部分「其余 M 篇会停在未提炼，明天额度重置后再点一次」/ 今日额度已用完且「草稿不会丢」）；行内保留「提炼这批」与「看进度」（跳回导入分区并定位作业）；列表脚注「共 N 个作业 · M 篇未提炼」
- **一键提炼接口**：新增 `POST /api/import/extract`（`object:write`、只处理本人作业）。body 可省略，`{ jobIds?: string[] }`：省略 / `null`＝本人全部「`partial` / `failed` 且有未提炼」的作业（按建作业时间正序），显式 `[]`＝一个都不选；元素去空去重后 ≤100 个，形状或数量不合法 400 且 `details.field = "jobIds"`。逐单复用 `queueExtractBatch`（同一事务、同一套 CAS）并单独 try/catch，**单个作业的 404 / 409 只进 `blocked`，整次请求仍是 200**；响应 `{ queued, jobs:[{id,queued}], blocked:[{id,reason}], skipped }`，`blocked` 文案统一为「不存在或无权访问 / 作业已取消，不能提炼 / 作业正在推进，不能重复提炼 / 作业没有待提炼的草稿 / 入队失败，请稍后重试」；日志 `[import] bulk extract jobs=… queued=… blocked=…`
- **本批进度**：作业视图新增 `extractBatch`（`total` / `done` / `failed` / `remaining` / `startedAt`）；「本次提炼进度」面板显示百分比 `(done + failed) / total`、「已完成 D / 共 T 篇」、「失败 F」「剩余 R」与四种状态文案（后台在跑 / 全部跑完 / 今日额度用尽 / 其他原因停下）。归属只看 `import_items.extract_batch_at`（入队时刻，与 `extract_started_at` 同值，重试与租约归位都改不到它）；面板按「本批没跑完的作业」汇总，避免把上一批已 100% 的篇数并进分母；跑到一半的批次在本页见过它在跑，收尾时面板不会突然消失
- **迁移 0017**：`import_items` 加 `extract_batch_at` 与 `(job_id, extract_batch_at)` 索引；回填只照顾迁移瞬间 `status='running'` 且本批窗口内更新过的条目，历史批次保持 `NULL`（接口返回 `null`，不臆造数字）
- **立体扇面星系**：同一小类的对象由「围绕小类的球」改为**从小类向外张开的立体扇面**——张角 124°、绕径向外轴倾斜 18°（正对默认机位也能看出扇骨层次）、顶点在小类外侧 `GAP + R` 且只朝外张（不会回头蹭星核或相邻分支）、半厚从顶点 3.6 线性加厚到外缘 0.18R（整片约 0.36R，是实心扇面而非布片）；面内半径用 `R·√u` 分层铺满并按面积均匀、极角走黄金比例低差异序列且关于径轴对称、厚度走 R2 序列填满体积；星团半径 `∛N` 亚线性增长并封顶 64（1–3 个成员 17–20，200 个约 42，587 个约 56）。层级读数、骨架 / 叶边、`hash01` 唯一随机源、O(n)、2,000 上限与 >600 LOD 全部不变
- **标签去掉配额**：`buildLabels` 不再「16 件作品 / 24 个小类 / 每个大类 6 条」，标签池给当前视图的全部对象；一屏放不下交给屏幕空间网格（`LABEL_GRID_CELL = 128` px，只比同格与邻格）去重叠，挤不下的先藏、转角度或放大后自然露出来；次序即优先级（选中 → 星核 → 大类 → 小类 → 作品）；顺带把逐帧 O(n²) 的标签包围盒比较换成网格分桶
- **2D 拖拽**：`graph-stage-2d.tsx` 左键或右键拖拽都能平移；右键走独立指针路径并 `preventDefault`（不弹右键菜单），位移超过 4px 才算拖拽，拖完 300ms 内吞掉 click 免得松手误选节点，双指仍走缩放，拖拽中光标为 `grabbing`
- **列表真分页**：工作台列表每页 100 条（`LIST_LIMIT`），页码进 URL（只在 >1 时写 `page`，改筛选一律回第 1 页），越界页码夹到最后一页，列表脚注「共 N 条 · 第 x / y 页」；侧栏 / 概览计数改走 SQL `count(*) GROUP BY type, library, status`，不再拿「最近 N 条」当全库（曾经取样 200 条，数字比真实库少）；星系视图仍一次铺全部（上限 2,000）
- **单测**：`tests/lib/object-galaxy.test.ts` 补「立体扇面」2 条（局部坐标系正交归一并绕径向外轴倾斜 18°、200 成员铺满 ±A/2 且中位数在 0）；新增 `tests/server/import-extract-batch.test.ts` 7 条（从未入队为 `null`、入队总数、跑完递增、额度停下 `remaining` 不归零、跨批不串、批次外重试不算、空批返回 `null`）；`tests/server/import-service.test.ts` 补一键入队 4 条与 `jobIds` 形状 / 上限；`tests/lib/workspace-filters.test.ts` 补 `page` 解析、URL 不写 `page=1`、改筛选回第 1 页
- **质量门**：本节按代码逐条核对写成，文档侧没有重跑 `tsc` / `vitest` / `build`；需要验收数字时按 `07_PLAYBOOK` 7.1 跑一遍再补
- **未验证 / 边界**：① 新分区没有在真实浏览器走查（1440 / 390 宽的目录降级、角标与进度面板的轮询观感），2D 右键拖拽也未实机手拖；② 每日 1200 次没有在真实模型环境跑满，「额度用尽」文案只由单测与既有链路覆盖；③ `extractBatch` 对历史批次是 `null`，要重新入队一次才有进度；④ 显式 `jobIds` 上限 100，作业超过 100 个时需分批（缺省集合不截断）
- **文档**：`06_API`（12.10 一键提炼接口、`extractBatch` 与 0017 口径、端点总数 62 → 63）、`03_DECISIONS`（ADR-041 同轮写入，本轮文档未改）、`02_PHASES`（Phase 6Q）、`07_PLAYBOOK`（5.7 怎么一键提炼全部 / 怎么看本批进度 / 额度怎么调）、`09_USER_GUIDE`（左侧两个入口、提炼进度、每日 1200 的含义）、`05_CHANGELOG`（本节）

## 2026-11-15（第十四轮：首页常驻左栏、右上工作台图标、三条流程说明页、圆锥扇体）

- **起因**：用户对着首页提了三条改动——① 左侧那个小三角「点一下才弹出来目录」，要去掉，直接把目录里的入口放到首页最左侧，字体、字号、特效都要跟首页一致；② 右上角进工作台的文字链接「设计得有点简陋」，想要一个图标点进去、不用做提示；③ 最右侧加三个入口，把作品流转的三条流程讲清楚，名字要通俗易懂、**不要叫「状态机」**。同一轮反馈里还提到作品星系的扇形又变成了「水平的薄盘」，要的是从节点向空间发散、有厚度的效果
- **ADR**：新增 **ADR-042**（首页常驻左栏取代三角抽屉、右上角图标进工作台、三条流程说明页与 `FLOW_ENTRIES` 单一来源、竖线钉在来源节点）与 **ADR-043**（作品簇圆锥扇体的几何口径与纬度保险丝改径向回收），索引与正文同步；ADR-018 的抽屉一项标注被 ADR-042 取代、ADR-037 的「三维体积分布」标注由 ADR-043 具体化；`12_REQUIREMENTS_V3.md` R5 与 `13_DESIGN_V3.md` §4 开头加「已取代」说明（正文保留为 v3 历史快照，不逐条回改）；`/import` 侧沿用 ADR-041，不变
- **首页常驻左侧栏**：新增 `src/components/galaxy-rail.tsx`，登录后直接渲染（未登录不渲染，品牌留在顶栏）。条目读 `src/lib/nav-items.ts`：工作台 / 检索 / 图谱，管理员多「系统」；底部是头像、用户名、「本地保存」与退出（仅 Logto 下有退出链接）。样式取首页 cosmic 令牌：半透明玻璃底 + 1px 细描边、悬停只让描边与淡底微微亮起、选中态只用左侧一道强调细线。旧的 `.galaxy-handle` / `.galaxy-drawer` / `.galaxy-overlay` 三套 DOM 与样式整体删除，`src/` 里已无残留；原先写进 Phase 4 的抽屉焦点环、Esc 关闭等行为随组件一起消失（常驻导航不需要焦点陷阱）
- **三种宽度**：≥1025px 212px 带文字；≤1024px 68px 图标条（文字隐藏，`title` 与 `aria-label` 保留，当前项靠图标与底色区分）；≤720px 56px、行高降到 38px。宽度由 CSS 变量 `--galaxy-rail-w` 驱动整页：中间搜索区按「左栏 − 右侧流程列」重新居中，顶栏从栏右起算，未登录时变量归零
- **右上角工作台图标**：`「进入工作台 →」`文字链接换成 38px 圆形图标按钮（`grid` 图标、`aria-label="进入工作台"`），悬停 / 键盘聚焦才浮出一条小提示（`data-tip` + `::after`），点击进 `/workspace`；旁边仍是主题切换。未登录时这一格是「登录」胶囊（`is-text`，不叠提示）或「登录尚未开放」
- **三条流程说明页**：新增 `/flows/main`（一条内容的一生：五个岔路口——统一先落外库 → 外库分作品线与资产线 → 已实践即沉淀 → AI 综合分三条去向 → 内库再分 S/A/B/C）、`/flows/work`（作品怎么推进：四态一条直线 + 四态释义表 + 「已发布 ≠ 已实践」强调块 + 草稿可交 AI 提炼的支路）、`/flows/asset`（资产怎么升级：两关——AI 综合分分流、五维评估分级 + 五维释义 + 等级会变的四种情形 + 「为什么要有 C 级」）。`/flows` 直接 `redirect("/flows/main")`。三页共用 `FlowShell`（左侧同一条常驻栏，条目是三条流程 + 「返回首页」）与 `flow-diagram.tsx` 的原子件（玻璃节点、竖线箭头、横排链、分叉横杆、分区、强调块）；全部是纯静态 Server Component，不读会话、不拉数据，**未登录也能看**，只有 `metadata`
- **文案口径**：页面名固定为「一条内容的一生 / 作品怎么推进 / 资产怎么升级」，页面上不出现「状态机」三个字；三条流程的唯一定义在 `src/lib/flows.ts` 的 `FLOW_ENTRIES`，首页入口卡与流程页左栏都从它读，改一处两处同时变
- **首页右侧三张入口卡**：`<aside class="galaxy-flows" aria-label="内容流程">` 渲染三张卡（小标「主流程 / 作品线 / 资产线」+ 标题 + 一句话 + 箭头）。≥1241px 贴右侧一列（`--galaxy-flow-w` 292px、垂直居中）；≤1240px 改成贴底部三列栅格；≤720px 收成一条横排、只留小标与标题，描述与箭头隐藏，免得在 390px 里挤成三行小字
- **圆锥扇体（取代上一轮的平面扇面）**：同一小类的对象从小类顶点朝外张成**三维圆锥扇体**——平面张角仍 124°，新增半仰角 Φ=31°（`OBJECT_CLUSTER_FAN_ELEVATION`）、顶点空腔 0.16R（`OBJECT_CLUSTER_APEX_RADIUS`），绕径向外轴的 18° 倾角不变。球坐标 `point = center + out·(r·cosθ·cosφ) + side·(r·sinθ·cosφ) + up·(r·sinφ)`；`r = R·√(apex² + (1−apex²)·u)`（u 按 order 分层并加抖动）、θ 走黄金比例低差异序列、φ 走 R2 序列（`√2−1`）。旧的 `±half` 线性加厚与 `OBJECT_CLUSTER_THICKNESS_CENTER/OUTER` 已删除；外缘半厚 = `R·sin31° ≈ 0.51R`，与横向展开同量级，默认机位侧看就是实心锥体。星团半径 `∛N` 亚线性增长并封顶 64、层级读数、骨架 / 叶边、`hash01` 唯一随机源、O(n)、2,000 上限与 >600 LOD 全部不变
- **纬度保险丝改径向回收**：点越过纬度带 `|y| ≤ 0.79·planar` 时不再削平 y，而是沿「顶点 → 点」射线二分回缩（`fitToLatitudeBand`），扇体不会被压成一层平盖
- **导入页文案对齐**：`/import` 一键提炼汇总行由「跳过 N 篇」改为「跳过 N 个作业」——`skipped` 的计数单位是作业
- **单测**：`tests/lib/object-galaxy.test.ts` 的扇体断言同步改成圆锥口径（方位角铺满 ±A/2 且中位数为 0、半径从 0.16R 顶点空腔铺到 R、全部成员在顶点前方；587 成员时径向伸到 ~R、横向张开 >1.2R、外缘半厚 `> R·sinΦ·0.8`、厚宽比 0.45–0.7、内圈 |lift| <0.2R、r>0.6R 的 `lift` 标准差 >0.18R 且至少 10 个 0.1R 高度层、`lift=0` 时点几乎全不相同、最近的成员也在小类之外、坐标未被纬度带压平）
- **复核中修掉的缺陷（竖向连线挂错节点）**：`FlowChain` 原先是「flex 居中排 + 中间一枚 `FlowArrow`」，竖线落在整排的水平中心，而不是来源节点的下方——`/flows/work` 的「已发布 → 已实践」箭头停在「已完成」中线（x≈835），`/flows/main` 的「AI 自动提炼：只认草稿」停在两列之间。改法：链容器改 `minmax(0,1fr) 84px minmax(0,1fr) 84px minmax(0,1fr)` 栅格，新增 `tail` 与 `from` 参数，尾巴占第二行并按 `gridColumn: 来源*2-1` 落在来源列；`/flows/work` 的 `from` = 3（已发布）、`/flows/main` 的 `from` = 1（草稿），连线标签移到竖线一侧并在窄宽下换行
- **实测（生产包，3000 端口，1440 × 900 无头 Chrome）**：左栏 212px（≤1024 68px、≤720 56px），页面上 `.galaxy-handle` / `.galaxy-drawer` / `.galaxy-overlay` 计数全为 0；右上角入口是 38px 图标按钮，`aria-label="进入工作台"`、`innerText` 为空；三张入口卡 `x=1148 / w=260`，与 640px 宽的搜索框 `overlap: []`；首页与三张流程页正文均不含「状态机」；1440 / 1180 / 390 三档与三页的 `overflowX` 全为 0
- **实测（竖向连线，生产包 DOM 测量）**：`/flows/work` 来源「已发布」中线 1192.66 = 竖线 1192.66 = 目标「已实践」1192.66，偏差 **0.00px**，竖线顶 477.19 = 来源节点底 477.19；`/flows/main` 来源「草稿」与目标「外库资产」同为 459.33，偏差 **0.00px**，竖线顶 889.31 = 来源节点底 889.31；同一组数字在隔离实例（3140，同一份 `.next` + 库快照）上逐项相同
- **实测（圆锥扇体，真实库 598 个对象）**：入簇 582、最大簇 587 成员；R 55.54、纵向展开 55.07（半厚 0.51R）、最大横宽 90.08（1.62R）、厚宽比 0.625、r>0.6R 处 `lift` 标准差 0.251R、11 个高度层、587/587 `dot(p−center, out) > 0`、重复运行坐标逐字节相同、纬度保险丝 0 次触发；标签筛选后的近景与侧倾截图能看出锥状纵深，不再是薄盘
- **质量门**：`tsc --noEmit` 0；`eslint src scripts tests` 0 error / 16 条旧 warning；`vitest run` 80 个文件（77 通过 / 3 跳过）、1,091 条（1,086 通过 / 5 跳过）；`npm run build` 通过（`/flows`、`/flows/asset`、`/flows/main`、`/flows/work` 均为静态页）；3000 已重启至新构建，`/` 与 `/flows/work` 均 200
- **未验证 / 边界**：① 右上角图标的悬停小提示只在 DOM 层确认存在，没有截到悬停态画面；② 三条流程页是手写静态内容，与接口/状态机的真实行为没有自动校验，改流程规则时要同时改这三页与 `FLOW_ENTRIES`；③ 本轮没有新增接口，`06_API` 端点总数仍是 63 条；④ 未登录也能看流程页，这是刻意选择；⑤ 默认缩放下的标签密度仍未做逐屏人工核对（此前实测 712 条标签里约 29 条可见）
- **文档**：`03_DECISIONS`（新增 ADR-042 / ADR-043，ADR-018 与 ADR-037 加替代标注）、`12_REQUIREMENTS_V3` / `13_DESIGN_V3`（开头加「已取代」说明）、`02_PHASES`（Phase 6R，并在 6Q 的「立体扇面」条目后加了一句「同日后续改为圆锥扇体」）、`07_PLAYBOOK`（5.8 三个流程入口在哪、想改文案改哪里）、`09_USER_GUIDE`（§4 首页左栏与右侧三入口、三条流程页的用途与入口）、`05_CHANGELOG`（本节）；`06_API` 本轮无接口与字段变化，未改

## 2026-11-15（第十五轮：左栏去底板、入口卡对齐、稠密作品簇点径回调）

- **起因**：用户对第十四轮的两处交付提反馈——① 作品簇「这个改的效果可以，但是太密集了」；② 左栏「样式和首页右侧的那几个卡片效果大体保持一定，左下角的用户和退出都去掉」，随后又补一张截图明确「我只要这 4 个，不需要它的背景，不需要目录，我只需要把这 4 个修改成它右边 3 个入口一样就行，保留资产工作台这个名称，然后把整列那个背景啥的都去掉……这四个上下要居中，不要贴到左上角」
- **ADR**：新增 **ADR-044**（左栏去底板、四项与 `.galaxy-flow-card` 同结构、说明行走 `GalaxyRailItem.description`、四项垂直居中、账户只在右上角）与 **ADR-045**（`objectClusterRadius` 改 `min(104, 12 + 5.2·N^0.45)`、新增 `clusterNodeScale` 与 `nodeScale` 字段、下限 0.7 的实测依据与已知边界）；索引表补两行；ADR-042 的「玻璃底 + 左侧强调细线 + 底部账户区」三项由 ADR-044 取代，ADR-043 的簇形态不变、密度口径由 ADR-045 细化
- **左栏：整列透明**：`.galaxy-rail` 删除 `background`、`border-right` 与 `@supports` 里的 `backdrop-filter`，只留定位 / 宽度 / 内边距 / `z-index`；三档宽度 212 / 68 / 56 与 `--galaxy-rail-w` 驱动的搜索区居中算法不动，避免整页横向跳动
- **左栏：四项与入口卡同结构**：`.galaxy-rail-item` 改为 `--cosmic-glass` 底 + 1px `--cosmic-hairline` + `--r-lg` + `var(--cosmic-inset)` + `padding: var(--sp-3) var(--sp-4) var(--sp-4)`，内部是「16px 图标（占流程卡 kicker 那一行）→ `--fs-15/600` 标题 → `--fs-12` 一句话说明 → 右上角悬停浮出的箭头」，间距 `--sp-3`；hover 底 6%、描边 `--cosmic-accent-55`、`translateY(-2px)`、投影与流程卡一致；当前页只换描边与标题颜色，不加实底
- **左栏：说明文案**：`GalaxyRailItem` 新增可选 `description`；首页 `galaxy-home.tsx` 按 `item.key` 传「外库与内库的全部内容 / 按标题、分类和标签找 / 实体与关系的知识网络 / 账号、词表与运行状态」，流程页直接用 `FLOW_ENTRIES.desc`。导航项仍只由 `nav-items.ts` 决定，未知 key 不渲染说明行。补了 `aria-label="标题，说明"`——窄屏标题与说明都藏起来，原来读屏拿到的链接名是空的
- **左栏：垂直居中**：`.galaxy-rail-nav` 撑满剩余高度并 `justify-content: center`，品牌钉左上、流程页「返回首页」钉底部且去掉原分隔线（整列没底板后那条线会悬空）。`.galaxy-rail-foot` / 头像 / 用户名 / 本地保存 / 退出整组删除，退出登录只剩右上角账号菜单
- **作品簇：半径与点径**：`objectClusterRadius = min(104, 12 + 5.2·N^0.45)`（587 → 103.6，改前 `min(64, 12 + 5.2·∛N)` → 55.5）；`layoutObjectGalaxy` 新增 `nodeScale: Float32Array`，`clusterNodeScale(N) = N < 24 ? 1 : max(0.7, (24/N)^0.45)`；`object-scene.tsx` 的实例缩放与拾取半径都乘 `nodeScale[index]`。锥体常量（124° / ±31° / 18° / 0.16R）一个未动
- **点径下限是实测回调的**：首版取 0.2（默认视图约 1px，成灰雾、点不中），发回重做后按连通域实测改为 0.7——0.4 只有 1.95px，0.7 默认 4.0px、滚轮 2.16× 时 10.9px，拾取半径 9 / ≥16px
- **实测（生产构建，首页 1440 × 900）**：`.galaxy-rail` computed `background: rgba(0,0,0,0)`、`border-right-width: 0px`、`backdrop-filter: none`；四张卡 188×90、间距 12、圆角 14，文字分别为「工作台 外库与内库的全部内容 / 检索 按标题、分类和标签找 / 图谱 实体与关系的知识网络 / 系统 账号、词表与运行状态」；导航区 76–884、卡片组 282–678，两者中心同为 480（整页中线 450，差值来自顶部品牌与底部内边距）；品牌在 (12, 16)、文案「知产工作台」；`.galaxy-rail-foot` 0 个；右上角只有工作台图标与主题切换；`overflowX = 0`。1180 同尺寸；390 下栏宽 56、方块 48×38、组中心 449、`overflowX = 0`
- **实测（流程页）**：`/flows/work` 左栏同为 212px 透明列，三张流程卡 188×108、间距 12，卡片组 276–624、中心 450 = 导航区中心 450；底部「返回首页」文字链 1 个；`/flows/work` 与 `/flows/main` 的竖向连线与来源节点中线偏差仍为 **0.00px**、竖线顶 = 来源节点底（dy 0）
- **实测（作品簇标签）**：默认缩放可见标签 16 个、两两矩形重叠 **0 对**；滚轮两档后 17 / 23 个、重叠均 0 对（上一版报的「重叠 0」是排除了容器元素后的同一口径，本轮在生产构建上复量确认）
- **质量门**：`tsc --noEmit` 0；`eslint` 五个改动文件 0；`vitest run --maxWorkers=2` 80 个文件（77 通过 / 3 跳过）、1,092 条（1,087 通过 / 5 跳过）；`npm run build` 通过；3000 已重启至新构建，`/` 与 `/flows/main` 均 200
- **未验证 / 边界**：① 3000 跑的是 Logto 真实登录，无头浏览器没有会话，首页与工作台的登录态读数取自**同一份生产构建**在 3140 以本地测试身份 + 库快照运行；流程页与连线是在 3000 上直接量的；② 默认视图点径 4px 是「相机按整场包围球取景」下的上限，再大需要把 `SceneCamera` 改成按内容取景（会改变所有视图手感），本轮未做；③ 锥轴接近视线方向的外缘仍会挤成一道细纹，属圆锥扇体的透视固有形态；④ 左栏 `overflow: visible` 的代价是导航项超过栏高会溢出而不是滚动，四项不会遇到
- **文档**：`03_DECISIONS`（新增 ADR-044 / ADR-045 与索引行）、`02_PHASES`（Phase 6R 勾掉本轮两项）、`07_PLAYBOOK`（左栏改为透明卡片列后「想改左栏样式改哪里」与作品簇点径口径）、`05_CHANGELOG`（本节）；`06_API` / `09_USER_GUIDE` 本轮无接口与操作步骤变化，未改

## 2026-11-15（第十六轮：首页入口卡与搜索框统一透明、批量导入分区只留上传、导入页宽度自适应）

- **起因**：用户圈了四处——首页中间搜索框与右侧三张入口卡「也改成透明的，效果和左侧的四个卡片效果一样」；`/import` 的「批量导入」分区右侧整列（作业标签、作业详情、提炼这批、本批统计、逐条进度）不要，因为「提炼相关的内容已经在批量提炼里面做过了」；左侧目录再往左拉一点；导入内容宽度「做成自适应的那种」
- **ADR**：新增 **ADR-046**（首页入口卡与搜索框统一为左栏同款透明玻璃；批量导入页只留上传，宽度随窗口自适应），索引表补一行。ADR-041 的「导入分区右侧常驻作业详情」一项由 ADR-046 取代：作业状态、提炼入口与失败计数只在「批量提炼」分区
- **首页入口卡**：`.galaxy-flow-card` 删掉 `@supports` 里的 `backdrop-filter: blur(16px) saturate(130%)`——上一版它比左栏四张卡多一层模糊，玻璃底便显得更实。现在与 `.galaxy-rail-item` 同一组令牌（`--cosmic-glass` 0.46 + 1px `--cosmic-hairline` + `--r-lg` + `--cosmic-inset`），悬停底色 `--cosmic-hover` 一致
- **搜索框**：`.galaxy-search` 由 `--cosmic-glass-solid`（0.82）换成 `--cosmic-glass`（0.46），静止态去掉外层投影只留 `--cosmic-inset`，悬停换 `--cosmic-hover`，聚焦环不动；另删掉文件中残留的第二段 `@supports`（它还在给搜索框叠 `blur(20px) saturate(145%)`，是首轮验收里唯一没对齐的一处）。首页中间那行提示文字跟着走同一块玻璃底，与左栏、右栏同色
- **导入分区只留上传**：删除 `src/components/import/import-job-view.tsx`（708 行）与 `import-client.tsx` 里整套作业详情状态（`activeJobId` / `detail` / `detailError` / `refreshing` / `cancelling` / `retryingItemId`、拉取与轮询两个 effect、`openJobInImport` / `refreshActive` / `cancelActive` / `retryItem`、`POLL_INTERVAL`）；上传失败重试改记 `lastJobIdRef`，`startImport` 结束后 `await loadJobs()` 并提示「进度可在「批量提炼」查看」。`ImportStateNote` / `jobTones` / `ImportPhase` 抽到 `import-shared.tsx`，提炼分区继续用同一份文案与配色
- **目录外移**：`.record-detail .workspace.import-workspace` 上限放到 1480px，≥1200px 时左内边距由 `--sp-12` 收到 `--sp-6`；1440 下目录左边从 148 移到 100（`--sp-6` 88 + 现有窗口内边距）
- **宽度自适应**：`.import-grid` / `.import-col`（固定两列 + 侧栏）换成 `.import-form { display:grid; gap:var(--sp-5); grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)) }`——窗口够宽就两列、不够就自然折成一列，内容始终撑满可用宽度；≤1000px 由媒体查询固定为单列
- **文案对齐**：导入选项的自动提炼开关改成「……超出的草稿会停在「未提炼」，可稍后在「批量提炼」里继续。」（避免导入分区出现「提炼这批」字样）；提炼分区底栏按钮由「去看导入进度」改为「导入新文件」，行内「看进度」按钮与 `onOpen` 一并删除；失败文案改为「失败的篇目可以重新拖进「批量导入」再处理一次」
- **实测（生产构建，无头 Chrome，6 组快照）**：1440 两列 `536px 536px`、目录 `left 100 / width 184`、上传卡与选项卡同顶 138；1180 目录 `left 116`、单列 `816px`（选项卡落到 408）；390 目录 `left 92 / width 282`、单列 `282px`；三档 `overflowX = 0`、`jobUi = 0`（作业标签 / 作业详情 / 「提炼这批」/ 逐条进度均不存在）；提炼分区 1440 下 1 行「选题库补录」、`未提炼 2 篇`、行内只有「提炼这批」、`bodyHasSeeProgress = false`、`jobPanel = false`、`overflowX = 0`，底栏点「导入新文件」跳到 `?tab=import`；首页三张入口卡与左栏同为 `rgba(10,10,22,0.46)`、圆角 14px、同一 inset 描边、`backdrop-filter: none`，搜索框背景同为 0.46，`overflowX = 0`
- **质量门**：`tsc --noEmit` 0；`eslint src/components/import scripts/verify-import.mjs` 0；`vitest run --maxWorkers=2` 80 个文件（77 通过 / 3 跳过）、1,092 条（1,087 通过 / 5 跳过）；`npm run build` 通过，3000 已重启至新构建（`/` 200、`/import` 未登录 307）
- **未验证 / 边界**：① 导入分区不再提供「取消作业」「逐条重试」「逐条进度」，这些只在「批量提炼」；② 提炼分区是唯一能看到失败篇目的入口，失败后按文案重新拖入即可；③ 首页三张入口卡与搜索框的读数取自隔离实例（同一份 `.next` + 库快照 + 本地测试身份），3000 上是 Logto 真实登录，无头浏览器无会话；④ 自动提炼开关文案已改，但开关行为本身未动
- **文档**：`03_DECISIONS`（新增 ADR-046 与索引行）、`02_PHASES`（Phase 6S）、`07_PLAYBOOK`（导入页改布局改哪里）、`09_USER_GUIDE`（批量导入只上传、进度去批量提炼看）、`05_CHANGELOG`（本节）；`06_API` 本轮无接口变化，未改

## 2026-11-15（第十七轮：批量提炼不再是黑盒——显式提炼打开自动提炼、停下带原因与下一步、逐条进度按需展开）

- **起因**：用户在 `/import?tab=extract` 看到 587 篇待提炼 / 8 个作业 / 今日已用 0 / 上限 1,200，点「一键提炼」后只有「已入队 587 篇（8 个作业）」、进度 0%，接着一句「这一批已停下：剩 587 篇停在未提炼，点上面的按钮可以接着入队」。用户原话：「我点击一键提炼这个按钮之外，我的操作太粗糙我不知道具体的处理细节，而且这个界面之后我不知道再怎么操作，像一个黑盒子」
- **根因**：日志里 8 行 `[import] batch stop job=… reason=auto_off used=0/400 pending=…`——这 8 个作业导入时关了「自动 AI 提炼」，`beginExtract` 的 `auto_off` 门槛对显式提炼同样生效，587 篇刚入队就被原地归位，形成「点按钮 → 入队 → 立刻停」的循环。界面上既没有停下原因，也没有逐篇明细和下一步
- **ADR**：新增 **ADR-047**（批量提炼从「黑盒按钮」改成四步可解释流程），索引表补一行
- **显式提炼即授权**：`queueExtractBatch`（单作业与批量共用）在把作业推到 `running` 的同一条 CAS 里写 `auto_extract = 1`，并清空上一批的 `stopReason / stopCode`；`auto_off` 门槛只约束后台自动推进。作业行标「导入时关了自动提炼」，按钮读作「开启提炼并入队」，勾选区再补一句「点提炼会一并为它们打开」
- **停因结构化**：`summary_json` 增加 `stopCode`（`auto_off` / `per_batch` / `daily` / `no_model`），由 `beginExtract` 停机处写入；`ImportJobSummary` / `StoredImportSummary` / `EMPTY_IMPORT_SUMMARY` / API 归一化同步，非法值回落 `null`。前端按 code 生成「为什么停 + 下一步」：`auto_off` →「不是失败，N 篇草稿都还在」+「继续提炼 N 篇」；`no_model` →「去设置 → 大模型」；`per_batch` → 继续或调高本批上限；`daily` → 明天额度重置后再来；没有 code 时回退原始 `stopReason`
- **旧作业兼容**：上线前停住的那批 summary 里没有 `stopCode`，页面用「自动提炼关着 + 还有未提炼」补判 `auto_off`，8 个旧作业刷新后同样读到「不是失败」与「继续提炼」
- **逐条进度按需展开**：作业行新增「看逐条 / 收起逐条」，展开后调已有的 `GET /api/import/jobs/{id}`，四档筛选（进行中 / 未提炼 / 失败 / 全部）带计数、最多 200 行；每行显示阶段徽标、文件名（有 `objectId` 时链到 `/workspace/{id}`）、更新时间、产出资产数、尝试次数与错误。作业在跑或有条目进行中时每 4 秒刷新，页面不可见时跳过，收起即停——ADR-046 删掉的常驻详情没有回来
- **四步说明**：顶部固定「1 入队 → 2 后台逐篇处理（每 5 秒取一篇：解析 → 转 Markdown → AI 分类 → 提炼打分，每篇约 4 次调用）→ 3 逐篇落地 → 4 停下与继续」，按下按钮之前就能预期结果
- **实测（生产构建 + 生产 `next start`，隔离实例 + 无头 Chrome，8 组快照全 PASS）**：夹具含「有 `stopCode` 的 auto_off 作业（2 篇）」与「只有 `stopReason` 的旧 auto_off 作业（1 篇）」——四步说明 4 条；2 行「导入时关了自动提炼」；停因文案「这 2 个作业导入时关闭了「自动 AI 提炼」…不是失败，3 篇草稿都还在」；按钮「继续提炼 3 篇」；「看逐条」展开后 2 行「抖音合集-01.md / 02.md」、徽标「未提炼」、筛选 `进行中 0 / 未提炼 2 / 失败 0 / 全部 2`；行按钮「开启提炼并入队」；点「继续提炼」后库里两个作业 `auto_extract` 均为 1
- **质量门**：`tsc --noEmit` 0；`eslint` 改动文件 0；`vitest run --maxWorkers=2` 80 个文件（77 通过 / 3 跳过）、1,093 条（1,088 通过 / 5 跳过）；`npm run build` 通过，3000 已重启至新构建（`/api/health` 200）
- **未验证 / 边界**：① 用户那个 3000 标签页是重启前加载的，需要刷新才吃到新构建；无头浏览器在 3000 上没有 Logto 会话，界面读数来自**同一份生产构建**的隔离实例 + 库夹具；② 显式提炼会改动作业的 `auto_extract` 设置（依据是「按下提炼」即授权），想长期保持关闭需在批量导入时重新关掉，本轮没做「只入队本次」的开关；③ 逐条面板只列前 200 条，更多用筛选缩小范围
- **文档**：`03_DECISIONS`（新增 ADR-047 与索引行）、`02_PHASES`（Phase 6T）、`07_PLAYBOOK`（提炼页看不懂 / 卡住改哪里）、`09_USER_GUIDE`（批量提炼怎么读、为什么停下、怎么看逐条）、`05_CHANGELOG`（本节）；`06_API` 本轮无接口变化，未改

## 2026-12-04（阶段 0：AI-Native 增量增强，只落地文档）

- **决策**：新增 **ADR-048**（在现有项目基础上采用 AI-Native 增量增强），状态为已于 2026-12-04 由用户确认锁定。不推翻 ADR-001～ADR-047，因此未改 `00_SCOPE.md` / `01_ARCHITECTURE.md`。
- **新增文件**：`skills/ai-native-philosophy/SKILL.md`（V7.1 原文）、根目录 `goal.md`、`plan.md`、`docs/REGRESSION_CHECKLIST.md`。更新 `AGENTS.md`（保留 Next.js 规则块）。
- **阶段**：阶段 0 文档与回归清单落地。阶段 1（内容生命周期最小自动化 + monetize-export）未开始，须用户确认阶段 0 完成后再进入。未改 `src/`。
- **质量门**（均退出码 0，明细见回归清单「阶段 0 记录」）：`tsc --noEmit`；`eslint .` 0 error / 16 条既有 warning；`vitest run --maxWorkers=2` 80 文件（77 通过 / 3 跳过）、1,093 条（1,088 通过 / 5 跳过）；`check:theme`；`check:contrast` 每套 41/41。未跑 `npm run build`。

## 2026-12-04（阶段 1：未打分资产自动评分 + 只读知识包）

- **决策**：新增 **ADR-049**。不改 ADR-001～ADR-048 的已实施行为，不改写 `00_SCOPE.md` / `01_ARCHITECTURE.md`。
- **生命周期**：新增 `lifecycle_jobs`（迁移 `0018`）。认领与退避沿用 `sync_jobs` 的做法，但不往内容同步队列加动作。只对未打分外库资产调用现有 `scoreExternalAsset`。后台每轮 1 条；`POST /api/lifecycle/score` 一轮最多 5 条。不自动实践，不自动复核。
- **知识包**：`GET /api/export/knowledge-pack` 只读导出等级不低于 A 的内库资产（Markdown 内嵌元数据）。库内子图是资产到来源作品的关系。LightRAG 失败不影响导出。不计费、不上架。
- **入口**：工作台（星系与列表）和「系统状态」增加「评分未打分」「导出知识包」。
- **质量门**：见回归清单「阶段 1」表。新增路由，已跑 `npm run build`。

## 2026-12-04（阶段 2：只读 agent-tools）

- **决策**：新增 **ADR-050**。不改 ADR-001～ADR-049 的已实施行为，不改评分权重、75 / 60 分档、实践结算，也不改阶段 1 的队列和知识包写出规则。
- **入口**：`GET /api/agent-tools` 返回目录；`POST /api/agent-tools` 执行一个只读工具。成功体是 `{ tool, data }`，`data` 与所映射的现有接口相同。工具：`search`、`get_asset`、`list_assets`、`list_asset_content`、`query_graph`、`list_graph_labels`、`list_graph_documents`、`get_knowledge_pack`。
- **契约**：新增错误码 `UNKNOWN_TOOL`（400）与 `NOT_AN_ASSET`（422），只有这个入口抛出。他人或已删除的对象仍是 404。入口要 `object:read`，知识包另要 `object:export`。`query_graph` 映射邻域查询，不映射会调用模型的图问答。
- **不做**：不开始阶段 3，不升级 Next.js，不封装写入、评分或原文下载。
- **质量门**：见回归清单「阶段 2」表。新增路由，已跑 `npm run build`（第一次被 Next.js 安全提示拦住，重试退出码 0，没有升级）。

## 2026-12-04（阶段 3：零业务 core 与四模块服务边界）

- **决策**：新增 **ADR-051**。不改写 ADR-048 / ADR-049 / ADR-050 的决策正文，只追加状态指针。不改写 `00_SCOPE.md` / `01_ARCHITECTURE.md`。
- **壳**：新增 `src/core/`（导航组装、路由归属、事件总线、模块注册、Skills 入口、只读工具名收集器）。根布局仍在 `src/app/layout.tsx`。
- **模块**：content / asset / graph / admin 的服务实现迁入 `src/modules/<id>/logic`。跨模块调用只经 `src/shared/contracts`。旧的 `src/server/services` 与两份 lib 文件改为重新导出，HTTP 路径不变。
- **未搬**：页面、图谱 Worker、导入编排、适配器、对象仓储与内容仓储、词表、用户、审计、大模型设置。原因见 ADR-051。
- **不做**：不开始阶段 4，不升级 Next.js，不改评分、实践结算、阶段 1 队列与知识包、阶段 2 工具契约。
- **质量门**：见回归清单「阶段 3」表。`npm run build` 第一次被 Next.js 安全提示拦住，重试退出码 0，没有升级。

## 2026-12-04（阶段 4：评分失败可见，Agent 仍只走 agent-tools）

- **决策**：新增 **ADR-052**。不改写 ADR-048～ADR-051 的决策正文，只追加状态指针。不改写 `00_SCOPE.md` / `01_ARCHITECTURE.md`。
- **Worker**：评分失败三次后仍停在 `failed`，后台不自动重排。当前用户在原「评分未打分」旁能看到「已停止」和最近原因；系统总览的最近失败增加「评分」。空队列不额外加字。
- **Agent**：`GET` / `POST /api/agent-tools` 增加只读工具 `get_lifecycle_status`。没有新的 HTTP 路径。阶段 2 已有八个工具的入参、成功体和错误码不变。不提供重排或打分。
- **降级**：新增 `tests/server/bridge-degradation.test.ts`，钉住 RAGFlow / LightRAG / Logto 未配置或主动失败时的错误码，以及同步 / 导入 worker 在缺 RAGFlow 时不启动。未接真实服务。
- **不做**：不自动实践，不自动通过 `needs_review`，不改 75 / 60，不升级 Next.js，不开始阶段 5。
- **质量门**：见回归清单「阶段 4」表。改了 Worker 启动条件的判断函数（行为与原来相同）并改了工作台页面的数据读取，已跑 `npm run build`。

## 2026-12-04（阶段 5：清理残留并按当前状态验收）

- **决策**：新增 **ADR-053**。不改写 ADR-048～ADR-052 的决策正文，只追加状态指针。不改写 `00_SCOPE.md`、`docs/archive/01_PHASE1_DESIGN.md`（当时路径为 `docs/drafts/01_PHASE1_DESIGN.md`）、`docs/10_BACKLOG.md`，也不改写 `02_PHASES.md` 里的 Phase 0–6 记录。`goal.md` 没有方向变化，未改。
- **删除**：`agents/backups/` 中 2026-10-27 的五份过期快照（正文仍写「所处阶段：Phase 0」）。备份目录会在下次写入前重新创建。
- **注释**：RAGFlow 客户端与 `src/server/adapters/ragflow/README.md` 改为与现有方法一致。`content-store` / `object-repository` 端口注释不再把适配器或服务说成占位。`src/server/services/README.md` 写明哪些文件是重新导出、哪些实现仍留在原处。
- **文档指针**：`plan.md`、`AGENTS.md`、`docs/02_PHASES.md` 的增强轨道一句、`README.md` 的当前计数与 `docs/01_ARCHITECTURE.md` 的一段指针，与阶段 0–5 已合入状态对齐。总览表不再写「阶段 4 未开始」。
- **不做**：不删阶段 3 兼容重新导出，不改评分、实践结算、知识包与 agent-tools，不升级 Next.js，不开始阶段 6。
- **质量门**：见回归清单「阶段 5」表。`npm run build` 第一次被 `SecurityFatalError` 拦住（退出码 1），重试同一命令退出码 0。

## 2026-12-04（阶段 5 之后：需求主题记录，不是阶段 6）

- **决策**：新增 **ADR-054**。不改写阶段 0–5 的计划正文。完整后续约定写在 `docs/20_FOLLOWUP_BLUEPRINT.md`。可复制的开工提示是根目录 `HANDOFF_PROMPT.md`。
- **模块 demand**：新表 `demand_topics` 只存题目和来源说明，不存评论者。待审核可点通过或拒绝。每天 04:10 之后只调抖音开放平台热点词和 X 官方近期搜索；没密钥就跳过。入口在「系统 → 需求主题」，不改首页。不打分，不进知识库。
- **还没做**：生成知识包与「生成内容」标记、闲鱼官方管家上架发货、只记闲鱼每日收入的看板、销售反馈评分。顺序以蓝图和 `HANDOFF_PROMPT.md` 为准。
- **文档**：过期或一次性材料移到 `docs/archive/`，不删除。总目录是根目录 `INDEX.md`。

## 2026-12-05（后续工作第 1 步：结果驱动的生成知识包）

- **决策**：新增 **ADR-055**。不改写阶段 0–5 的计划正文，也不改 ADR-054 的决策正文。
- **模块 studio**：新表 `generated_packs`。只从已通过审核的需求题目生成；结合当前账号最多 6 项内库资产；结构化 JSON 统一渲染成 Markdown。每次生成追加一版，旧版本不覆盖。
- **生成内容标记**：正文开头固定写「生成内容」，元数据固定 `generated: true` 与 `marker: generated-content`；下载原样返回，不做二次加工。
- **隔离**：不写 `objects`、不写内容引用、不排评分任务；六维 / 五维评分、75 / 60 阈值与实践结算保持冻结。
- **入口**：`/admin/generated-packs` 与详情页；已通过的需求题目那一行出现「生成知识包」。首页入口不变。查看 / 生成 / 下载分别沿用 `system:read` / `settings:write` / `object:export`，不新开权限。
- **质量门**：`tsc --noEmit` 通过；新增 `tests/modules/generated-pack.test.ts`，与架构边界测试一起 11 条通过。全量单测与构建在四步做完后统一跑。

## 2026-12-05（后续工作第 2–4 步：闲鱼上架、收入看板、销售反馈）

- **决策**：新增 **ADR-056**、**ADR-057**、**ADR-058**。不改写阶段 0–5 的计划正文，也不改 ADR-054 / ADR-055 的决策正文。
- **闲鱼上架**：新表 `commerce_listings`。只走闲管家开放平台官方接口（`open.goofish.pro` 的 `product/create` 与 `product/publish`，MD5 签名）。配置不全时只记 `skipped`，不发请求；失败记 `failed` 与原因。每条上架生成随机交付 token，公开下载链接正文自带「生成内容」标记。
- **自动发货的边界**：公开资料明确闲管家没有无物流发货接口。系统不调用不存在的发货 API，而是把交付链接交给管家侧的自动发货消息发送；这一步需要一次性人工配置。
- **收入看板**：新表 `revenue_entries`。只记闲鱼收入，不记 AI 成本或其他开支；按本地日期汇总今日 / 近 7 天 / 近 30 天 / 累计；订单号防重；可归因到上架记录。入口 `/admin/revenue`。
- **销售反馈**：新维度只作用于生成知识包，按近 30 天归因成交给 0–5 分；不写 `objects.value_*`、不改六维 / 五维评分、不自动降级或归档。没卖出只提示可换标题、封面、价格，明确不否定内容本身。
- **测试**：新增 `tests/modules/xianyu-listing.test.ts`、`tests/modules/revenue.test.ts`；同步平台模块数、路由公共白名单与迁移条数。全量 91 个测试文件 1,157 条通过、5 条跳过；`tsc --noEmit`、lint 0 error、`next build` 通过。
- **未实测**：本环境没有闲管家凭据，没有发出真实上架请求；真实接口字段与签名以官方文档为准。

## 2026-12-05（真实库执行一次：生成知识包 + 上架尝试）

- **真实生成**：在 `data/app.db` 追加一条已通过的需求主题，并用本机已保存的 DeepSeek 配置真实生成一份知识包（`01M911F3M744Y8TB4RSV3CK3QR`）。正文带「生成内容」，引用 5 项内库资产，未写 `objects`、未打分。全文导出在 `data/agent-output/01M911F3M744Y8TB4RSV3CK3QR.md`，商品草稿在同目录 `-listing.md`。
- **真实上架尝试**：对这份知识包调用了一次上架服务；因为缺少闲管家凭据、店铺名、类目、图片和地区编码，记录为 `skipped`，没有发出网络请求，也没有伪造商品编号或发货。
- **确认**：生成链路已经真实可用；上架链路只差外部账号与配置。
- **未做**：没有创建闲管家账号，没有使用个人 Cookie，没有购买套餐，没有升级 Next.js。

## 2026-12-05（闲管家真实账号操作：店铺已绑定，未订购开放平台套餐）

- **决策**：新增 **ADR-059**。不改写阶段 0–5 的计划正文，也不改 ADR-054～ADR-058 的决策正文。
- **已完成**：在闲管家网页完成注册，并通过闲鱼授权绑定真实店铺（店铺「章鱼博士」，闲鱼号「埃怖柏科瑞」）。授权回调页会留一个空白页，回到「店铺管理」刷新后能看到店铺。
- **卡点**：创建自研应用时，闲管家要求先订购开放平台套餐（7 天免费试用，或 ERP专业版 ¥118/年、铂金版 ¥198/年、高级版 ¥138/年）。用户选择先不订购。
- **结果**：没有创建应用，没有 `app_id` / `app_secret`，没有付款，没有点自动续费。系统上架仍只记 `skipped`，未发请求、未伪造成功。
- **未做**：没有用免费试用替用户做决定，没有抓网页或使用个人 Cookie，没有升级 Next.js。

## 2026-12-06（交付改为聊天内全文 + 上架 3 件新商品）

- **交付方式**：放弃外链。百度网盘空间已满（上传返回「空间不足309KB」），夸克网盘未登录，域名不买；改为把全文直接写进自动发货卡券文本（844 字），买家不用登录、不用下载、链接不会失效。原来的隧道守卫脚本已停用。
- **新商品**：用本机 DeepSeek 生成 3 份知识包（`pack-xhs` 小红书起号选题、`pack-virt` 首单交付、`pack-note` 笔记整理），已上架 `1105831869243`、`1103752319659`、`1103752251919`，各 ¥1.99，自动发货卡券已绑定。
- **成本**：本次生成约 2,754 tokens，记 ¥0.02 到 `ops/ledger.json`（不进平台收入看板）。
- **现状**：5 件在售，今日快照显示 5 个关键词前 30 名都没有命中；收入 ¥0。
- **未做**：没有买域名、没有买网盘会员、没有刷单、没有多账号。


## 2026-12-06（按搜索词重发商品、开启自动擦亮、接上运营闭环）

- **决策**：新增 **ADR-064**。
- **重发**：旧商品 `1103744031267`（标题无搜索词、封面还写着 ¥8）已下架删除；新品 `1104700050941` 标题改为「【秒发】虚拟资料副业｜7步把笔记做成能卖的知识包」，封面重画成 ¥1，分类带 `channel_cat_id` 发布成功。卡券已改绑到新品，文本与描述同步更新。
- **擦亮**：账号开启每日自动擦亮，实跑一次成功（`mtop.taobao.idle.item.polish`）；已下架的三条本地记录被任务自动清理。
- **闭环**：`D:/projects/_tools/ops/agent.py` 每 10 分钟同步订单进 `revenue_entries`、每天存搜索排名快照、算收支平衡；成本记在 `ops/ledger.json`，不进收入看板。
- **未验证**：新品尚未被搜索索引命中（刚发布）；订单链路目前没有真实订单可验证。
- **未做**：没有刷单、没有多账号、没有花钱。


## 2026-12-06（补齐买家咨询自动回复与交付地址守卫）

- **发现**：工具库里关键词规则 0 条、默认回复 0 条，买家发消息没人应。
- **已配**：关键词 5 条（在吗 / 在不在 / 发货 / 怎么用 / 退款）+ 账号级默认回复 1 条（`reply_once`，只回一次）。文案不承诺收益、不夸大内容。
- **已加**：`D:/projects/_tools/watch_delivery.py`，隧道地址变化时自动重写卡券文本，避免卡券里留着死链。
- **未解决**：已经发出去的旧链接在新隧道地址下仍会失效；固定地址需要域名或托管账号，未花钱、未注册。
- **未做**：没有改工具源码，没有调平台侧代码。


## 2026-12-06（发货消息升级为分区结构，拒绝照搬对标商品）

- **决策**：新增 **ADR-063**。不改写 ADR-054～ADR-062 的决策正文。
- **对标**：`1083218678600`（小六杂货铺，腾讯云 FDE 模拟题库，¥5.40，132 想要 / 3931 浏览 / 已卖 357 件）。只取结构，不取内容。
- **拒绝**：不复刻其题库，不转发其赠品（Netflix 纪录片、PC 游戏、写真壁纸合集）。
- **已改**：交付卡券文本升级为「商品名称 / 领取方式 / 你会看到 / 温馨提示 / 备注 / 好评福利」六段；福利为自家三角度文案，已挂到同一交付地址。开源工具的卡券文本不支持变量替换，订单号一项未做。
- **已知风险**：交付地址是临时隧道，重启会换，已发出的链接会失效；正式放量前需固定地址。
- **未做**：没有改开源工具源码，没有新增商品，没有花钱。

## 2026-12-08（自媒体视频 V1 骨架 · 第一期）

- **决策**：新增 **ADR-099**，条目 44。第一期只做生成与审；草稿箱上传、剪映工程导出与平台推送留给第二期。
- **数据**：迁移 `0041_video_studio.sql` 给 `structure_templates` / `structure_samples` 只增 `kind`（默认 `article`）与视频字段（时长 / 钩子类型 / 分镜数 / 字幕风格 / CTA），样本链接改为可空；新建 `video_jobs`（来源、平台、模板 id、标题、状态、脚本 / 分镜 / 检查 JSON、导出路径）。旧行保持原值，不删数据。
- **生成**：新增 `src/modules/video/`。来源只接生成知识包与已通过需求；按平台注入启用中的视频结构模板；产出 3 个标题、3 秒钩子、分段口播、逐行字幕、分镜表、素材清单、封面、话题与预计时长。模型不可用 / 非 JSON / 缺关键字段时整次失败，原因写 `qa.reason`，不编内容。
- **页面**：`/admin/media` 新增「视频工位」区并进页内目录：新建、列表、详情、重生成、标记已审、导出素材包。结构模板区加「图文 / 视频」筛选、手工视频样本与按类型分组的生成按钮。
- **导出**：`data/exports/video-<id>/` 写 `script.md`、`subtitles.srt`、`storyboard.md`、`materials.json`；素材路径只是占位，重复导出只覆盖同名文件。
- **接口**：`GET/POST /api/admin/media/video-jobs`、`PATCH /{id}`、`POST /{id}/regenerate`、`POST /{id}/export`；读 `system:read`，写 `settings:write`。
- **真实库**：已按既有 `openDatabase` 路径应用迁移 `0041`，应用前 `VACUUM INTO` 备份为 `data/app.db.bak-2026-12-08T14-34-43-294Z`。迁移后 `__drizzle_migrations=42`、`video_jobs` 存在且 0 行、模板 9 行与样本 14 行数量未变且旧行均为 `kind=article`、`foreign_key_check=0`、`integrity_check=ok`。未登录接口返回 401，页面返回 200；只读 `listVideoJobs` 返回空列表。
- **验证**：新增 3 个单测文件覆盖生成降级、状态流转、导出文件结构与重复导出；结构 / 平台相关既有测试同步通过；`tsc --noEmit` 通过。
- **未做**：没有发布任何视频，没有上传草稿箱，没有生成剪映工程，没有合成视频或做 TTS；未接未审核题目；未改公众号流程、图文发布、反馈与收入逻辑；未存密钥；未删除数据或文件。

## 2026-12-08（自媒体视频 V1 骨架 · 第二期）

- **决策**：新增 **ADR-100**，条目 44。第二期补齐本地质检、剪映导入包与抖音 / 视频号草稿箱；仍不发布，视频号 / 公众号永远人点发表。
- **质检**：生成后自动跑八项纯本地规则（3 秒钩子、≤5 字/秒、单行字幕长度、时间码连续、总时长、素材清单、敏感词、平台标题 / 话题长度），任一 fail 即 `qa_failed`；`warn` 不失败。状态扩为 `draft / qa_passed / qa_failed / reviewed / exported`；质检失败标记已审必须填覆盖理由并写 `qa_json.review.override`。新增 `POST /{id}/qa`。
- **剪映**：本机 11.6.0 草稿 JSON 加密，现有工具只能修补已有工程，不能新建。因此导出第五个文件 `import-steps.md`，与 `script.md` / `subtitles.srt` / `storyboard.md` / `materials.json` 组成导入包；不伪造工程、不碰主人已有剪映草稿。
- **成片与草稿箱**：迁移 `0042_video_qa_drafts.sql` 增加 `final_video_path`、`draft_status`、`draft_url`、`draft_uploaded_at`、`draft_note`，扩展状态约束。页面支持填路径或上传 mp4；新增 `POST /{id}/video-file`、`POST /{id}/draft`。桥接新增 `/video-draft` 与 `video_douyin` / `video_wechat` 脚本，只填标题 / 简介 / 话题并点暂存，永点发布 / 发表；未登录或没桥接记 `skipped`。
- **真实库**：迁移 `0042` 已应用，自动备份 `data/app.db.bak-2026-12-08T14-45-34-809Z`；`__drizzle_migrations=43`、新列齐全、`foreign_key_check=0`、`integrity_check=ok`。
- **抖音真实验证**：记录 `01M9B1X5N0R0F1RZJVBD80TEEY`，标题「测试：抖音草稿箱上传验证 2026-12-08」，4 秒测试片；`draft_status=uploaded`，`draft_uploaded_at=2026-12-08T14:46:14.952Z`；用 ego 从草稿箱「继续编辑」复核标题 / 简介 / 视频都在，停在发布前。测试草稿保留，由主人决定是否删除。
- **视频号结论**：真实打开被重定向到登录页，记 `skipped`，备注「视频号没有登录，已跳过；本轮不自动扫码」；未伪造成功。
- **测试**：新增 `video-qa` / `video-draft` 单测；全量 136 文件通过 / 3 跳过，1516 条通过 / 5 跳过；lint 0 error、`tsc --noEmit`、`npm run build`、主题与对比度全过。
- **未做**：没有发布任何视频；不做视频号扫码登录、小红书 / B站 草稿箱、剪映工程文件、视频合成与 TTS；未改公众号流程、评分、收入与反馈；未删数据或文件。

## 2026-12-09（自媒体视频 · 本地成片合成）

- **决策**：新增 **ADR-103**，条目 44。已审脚本可在本机合成 mp4：edge-tts 优先、Windows SAPI 回退，知识包视觉图或渐变占位，按实测音频时长拼分镜，烧 ASS 字幕并做响度归一化。不接云渲染、GPU 或付费 TTS。
- **数据**：迁移 `0045_video_render.sql` 只给 `video_jobs` 增列：`render_status / render_started_at / render_finished_at / render_duration_sec / render_width / render_height / render_note / render_error / render_report_json`。成功写 `final_video_path` 并清空旧草稿结果；失败保留旧成片与中间产物。
- **模块**：新增 `timeline` / `probe` / `process` / `tts` / `render` / `render-service`；知识包视觉图经 `src/shared/contracts/media-visuals.ts` 只读读取，不跨模块碰表。
- **接口与页面**：新增 `GET/POST /api/admin/media/video-jobs/{id}/render`；`GET /video-file` 支持 Range 预览。视频工位新增「本地合成成片」：生成 / 重新合成、2 秒轮询进度、失败原因、成片预览与「去草稿箱」锚点。
- **真实库**：迁移 `0045` 已应用，备份 `data/app.db.bak-2026-12-08T16-02-58-609Z`，`__drizzle_migrations=46`，旧行 `render_status=none`。
- **真实成片**：`01M9B6A1FV4NRAX7JM4RBMNPNW`（应届生转行简历初筛通过法，8 段）→ `data/exports/video-01M9B6A1FV4NRAX7JM4RBMNPNW/final.mp4`，3,984,047 字节、106.033 秒、1080×1920、H.264 + AAC；edge-tts 8 段成功，最大段差 4.51 秒，字幕按音频重排，无占位镜。
- **状态互斥**：`rendering` 未超 20 分钟时，重生成与替换成片路径都返回 409；手工换成片会清空合成状态、时长、宽高与报告，页面不再显示过期参数。
- **测试**：新增 `video-render.test.ts`（15 条）与 `video-render-migration.test.ts`（2 条）；全量 143 文件 / 1561 条通过、5 条跳过；lint 0 error、`tsc --noEmit`、`npm run build` 通过。
- **未做**：不做云渲染、付费 TTS、Ken Burns / 转场 / BGM、剪映工程、自动发布；不改图文指标、反馈、评分、收入与交付；未删数据或文件。

## 2026-12-09（自媒体视频 · 结构与录屏 V3）

- **决策**：新增 **ADR-104**，条目 44。补本地录屏导入、公开视频样本采集、结构模板版本与按模板数据建议；不下载 / 搬运平台视频，不登录他人账号，不绕风控，录屏只在本机处理。
- **数据**：迁移 `0046_video_structure_loop.sql` 只增不删：`structure_samples` 增加 `source_type / author_followers / like_count / published_at / low_follower_high_like / confirmed_at / source_file_path`；`structure_templates` 增加 `version / root_template_id / parent_template_id`；`video_jobs` 增加 `render_recording_ids`；新增两个索引。迁移已应用到真实库，备份 `data/app.db.bak-2026-12-08T16-34-39-712Z`，`__drizzle_migrations=47`，旧行未改写。
- **录屏导入**：新增 `src/shared/media/video-analysis.ts`（ffprobe 时长 / 宽高 / 帧率 / 音轨，ffmpeg 场景切镜，10% / 50% / 90% 抽 3 帧）与 `structure/logic/recordings.ts`；文件复制到 `data/uploads/recordings/`，源文件不动。真实导入 `01M9B847J30YGB5S2X8E00XE6A`：12 秒、2 镜、节奏中、640×360、H.264 + AAC，抽 3 帧，未确认。
- **公开采集**：新增 `POST /api/admin/structures/video-collect` 与桥接同名路由，只读小红书 / 抖音 / B站公开搜索列表，视频号无公开搜索直接 `skipped`。真实一轮（关键词「简历」）小红书新增 3、B站新增 2、抖音空白 `skipped`、视频号 `skipped`；首轮误把列表里的 0 粉丝当真实值，已统一把 0 视为读不到并修正本轮 5 条样本，当前没有可判定的低粉高赞样本。
- **确认门槛**：视频样本必须人工补齐时长 / 钩子 / 分镜数 / 字幕风格 / CTA 并写 `confirmed_at`，才进入模板归纳；已用于归纳的样本不能再改。
- **模板版本与建议**：`POST /templates/{id}/versions` 生成新 `draft` 版本，旧行与旧任务引用不变；注入时同家族取最高 active 版本。`listVideoTemplateUsageStats` 按模板统计任务 / 发布 / 指标与观测天数，≥3 条作品且 ≥7 天才给保留 / 修改 / 淘汰建议，不足如实显示。
- **页面**：结构库视频筛选新增来源类型、低粉高赞、确认状态、模板版本、样本 / 任务 / 均指标与建议，以及导入录屏、采集、补全确认、改出新版本；视频工位显示模板名与版本，并可勾选本地录屏进入本地合成。
- **测试**：新增 `video-structure-v3.test.ts`（14 条）；全量 144 文件 / 1575 条通过、5 条跳过；lint 0 error、`tsc --noEmit`、`npm run build` 通过。
- **未做**：不下载 / 搬运视频；不做他人账号登录、代理池、验证码绕过；不做视频号公开搜索；不自动确认样本、不自动启用新版本、不自动淘汰模板；不改图文生成、评分、收入与交付；未删数据或文件。

## 2026-12-09（内容抓取 v1 · 公众号受限、B站可用）

- **决策**：新增 **ADR-107**，条目 42。内容抓取独立成 `capture` 模块；v1 先做公众号单篇与 B站公开搜索 / 视频元数据，其余平台如实降级；抓到即进素材池，转草稿复用现有生成链路。
- **数据**：迁移 `0049_content_capture.sql` 只增不删：新建 `content_items`（平台、规范 URL、标题、公开作者名、发布时间、摘要、正文纯文本、分类、标签、来源、状态、白名单 `raw_json`、失败原因与需求 / 生成包 / 草稿回指）与 `content_fetch_runs`（来源、方式、条数、失败原因）。`owner_sub + url_key` 唯一。迁移已应用到真实库，备份 `data/app.db.bak-2026-12-08T17-26-44-281Z`，`__drizzle_migrations=50`；`demand_topics=16`、`objects=988`、`radar_candidates=47`、`ai_news_items=29` 未变，`foreign_key_check=0`、`integrity_check=ok`。
- **B站真实抓取**：关键词「简历」读取公开搜索结果页 + 6 条视频元数据，抓 6 / 新增 6 / 重复 0，含「8分钟学会用Word制作简单的个人简历」（黛H老师）、「最强简历攻略」（取景框看世界）、「月薪2万！电气工程师的求职简历」（工控与或非）、「简历金圆券化」（扎姆）、「手把手带你做简历」（熊大胆来了）；视频链接 `BV1GJ411x7h7` 新增 1 条。不下载视频。
- **公众号结论**：`mp.weixin.qq.com/robots.txt` 为 `Disallow: /`；浏览器 UA 能拿到文章，但本项目标明用途的抓取 UA 收到 18KB 验证页（环境异常 / 完成验证）。按「robots 禁止就停、不绕验证码」没有伪装浏览器 UA，真实读取记为 `failed`；v1 保留单篇解析与原因，稳定读取需 ego 浏览器，本轮未接。关键词搜索也不做（无公开接口，Bing `site:` 被忽略、搜狗返回空）。
- **B站专栏**：`x/article/viewinfo` 匿名返回 `-352`，专栏 HTML 只有客户端壳；不换签名、不带 Cookie，记 `failed`。
- **入口与转草稿**：「运营」第二列新增「内容抓取」`/admin/capture`，含概览、关键词 / 粘贴链接抓取、素材列表、最近运行与平台能力表，AI 热点页可互相跳转。单条「转为草稿」建需求主题（用户点选即记通过、写备注）→ 现有 `generateKnowledgePack` → 自动建 `work / external / draft` 外库草稿，条目回写三个 id；生成物仍带「生成内容」标记，不自动打分、不进内库。
- **去重与调度**：链接去跟踪参数后按 owner 唯一；落库前查 AI 热点同链接不重复导入。运营循环每天 08:20 后按雷达关键词轮换一个抓一轮（每词最多 6 条、条目间 0.7 秒），公众号每天写一条 `skipped` 原因；手动抓取 5 分钟冷却。
- **测试**：新增 `capture.test.ts`（16 条）、`capture-migration.test.ts`（2 条）、`capture-api.test.ts`（4 条）；迁移计数断言 49 → 50，平台模块与技能清单补 `capture` / `capture.fetch` / `capture.convert`。全量 151 文件 / 1627 条通过、5 条跳过；lint 0 error（23 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 / 对比度检查通过；`/admin/capture` 返回 200，未登录接口 401。
- **未做**：不做小红书 / 抖音 / 视频号搜索或链接抓取；不做公众号搜索、UA 伪装或 ego 接入；不绕 B站专栏 -352；不下载视频、不自动发文；不改 AI 热点、需求审核、生成知识包、公众号发布与收入链路；未删数据或文件。

## 2026-12-09（公众号单篇走 ego 浏览器；运营循环重启到新代码）

- **决策**：新增 **ADR-108**。公众号仍是重点来源，但只读主人主动粘贴的单篇链接：由本机桥接在 ego lite 的真实浏览器空间里按正常登录态打开，等渲染后读标题、作者、发布时间与正文；不自动搜索、不做每日抓取、不伪装 UA、不绕验证码。ADR-107 的「不接 ego」由本条覆盖。
- **桥接**：`scripts/media-bridge.mts` 新增 `POST /capture/wechat`（token 鉴权，只接受 `mp.weixin.qq.com/s...` 单篇）；复用既有 Space 占用判定，页面停在验证 / 环境异常、文章删除或无正文时返回 `skipped` + 原因。
- **capture 模块**：新增 `src/modules/capture/logic/ego-wechat.ts`，通过 `MEDIA_BRIDGE_BASE_URL` / `MEDIA_BRIDGE_TOKEN` 调桥接；公众号 URL 模式改走 ego，不再直连文章页，失败也不回退爬虫。桥接未配置 / 连不上记 `skipped`，不影响 B站、转草稿与运营循环。
- **入库与页面**：仍是 `content_items`、`source_type=url`，`raw_json` 只增 `via: "ego"`、来源域名与字数；列表显示「via ego」。`/admin/capture` 新增独立「粘贴公众号链接」表单，原统一表单保留。
- **真实读取**：`https://mp.weixin.qq.com/s/b6C1gWa0X9YFMAkSU_6uCw` →《【活动通知】简历优化模拟训练活动通知》，作者「海医就业驿站」，页面时间「2022年11月17日 22:52」，正文 811 字；`fetchContent` 返回 `ok`，新增 1 条，`via=ego`、状态 `candidate`。
- **循环重启**：先停旧 `media-bridge / ops-loop / ops-watchdog`，按项目既有 `scripts/autostart.ps1` 的同一组启动命令拉起；发现脚本与手动启动短暂重复拉起两组进程，已停掉旧的一组，保留 pid 文件对应的 `loop=5940`、`watchdog=52152`。重启后 `status.json` 的 `loop_started_at=2026-12-08 17:38:54`（UTC，本机 01:38），新进程 `tick_count` 1→2（旧进程基线 148），`updated_at=2026-12-08 17:48:54`；`cost_snapshots` 新增 `2026-12-08T17:48:54.319Z`（DeepSeek 余额 1477 分、今日消耗 386 分）；`media.approved/scheduled/dispatched=0`、`assembly=skipped`、`pending-publish.days={}`，无发布动作。
- **测试**：`tests/modules/capture.test.ts` 增至 18 条（ego 读取与标注、验证页跳过、桥接未配置跳过）；全量 151 文件通过 / 3 跳过，1629 条通过 / 5 跳过；lint 0 error（23 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 / 对比度检查通过；`/admin/capture` 返回 200。
- **未做**：不做公众号关键词搜索或每日自动抓取；不做 UA 伪装、失败直连回退或验证码绕过；不存密码 / Cookie；不下载视频；不改 B站链路、评分、收入、交付与发布；未删数据或文件。

## 2026-12-09（运营页三段分组；登录状态页与发布前预检）

- **决策**：新增 **ADR-109**，条目 50。运营页不删区块，按生产 / 发布 / 数据三段用 Tab 收起；首屏只留一行待办 / 待发 / 异常加三个 Tab，默认「生产」。所有旧锚点保留并可跨组跳转；右侧第二列导航与发布、生成逻辑不变。
- **分组**：`src/lib/media-groups.ts` 声明三组与锚点；`src/components/media-tabs.tsx` 用隐藏 radio + CSS 控制可见性，所有面板常驻，切换不丢表单与展开状态；`AdminToc` 按新分组显示小标题并跳过隐藏目标。
- **登录状态**：新增 `src/modules/media/logic/login-status.ts` 与 `drizzle/0050_login_status.sql`（`login_status_snapshots` 只增不删：平台、检测时间、`ok | missing | unknown`、说明、来源）。覆盖抖音 / 小红书 / 视频号 / 公众号 / 闲鱼（工具 9000）/ RAGFlow / LightRAG。账号类平台由桥接 `POST /login-status` 在 ego 里只读打开后台判断是否跳登录页；闲鱼读本地 token 有效期；RAGFlow / LightRAG 读只读接口。桥接没配 / 连不上 / 返回 `null` 记「未知」并写原因，不猜成未登录。
- **页面**：`/admin/media` 发布组内嵌「登录状态」只读表与「立即刷新」（60 秒冷却），新增独立页 `/admin/media/login-status`（最新状态 + 最近 60 条历史）；新增 `GET /api/admin/media/login-status` 与 `POST` 刷新。
- **调度**：运营循环 `runMediaTick` 每天（本机日历）检测一次，摘要写 `status.json` 的 `media.login`；桥接未配置时整轮记未知，不阻塞发布。
- **发布前预检**：`publishEpisode` / `dispatchDueEpisodes` 支持 `loginGuard`，目标平台明确 `missing` 时不调桥接、文案置 `paused` 并写「未登录，已跳过」，审计记 `blockedPlatforms`，通过既有 `OpsNotifier` 提醒去登录；`unknown` 不拦截。全部文案已 `manual` / `paused` 的期不再被 tick 反复调度。
- **真实库**：迁移 `0050` 已按既有 `openDatabase` 路径应用，备份 `data/app.db.bak-2026-12-09T06-12-07-963Z`，`__drizzle_migrations=51`，`login_status_snapshots` 已建好。
- **测试与截图**：新增 `media-login-status.test.ts` 11 条，桥接脚本测试扩到 13 类（新增 `login_status`），迁移计数断言 50 → 51；全量 153 文件通过 / 3 跳过，1654 条通过 / 5 跳过；`lint` 0 error、`tsc --noEmit`、`npm run build`、主题 / 对比度通过。mock 实例截图核对三个 Tab 与登录页，1440 正常 / xl 字号均无横向溢出。
- **未做**：截图里的登录状态是临时库夹具，不是真实平台探活结果；未对 ego / 各平台 / RAGFlow / LightRAG / 闲鱼发起真实登录检测。不删区块、不改发布与公众号流程、不存 Cookie / 密钥、不自动扫码或续期、不绕风控。

## 2026-12-09（登录状态真实探活一轮）

- **重启**：先停掉旧 `media-bridge` / `ops-loop` / `ops-watchdog` 进程树，再按 `scripts/autostart.ps1` 重新拉起；桥接 `/health` 已带 `loginStatusReadOnly=true` 与四个账号平台，三个服务各一份实例，无重复拉起。新循环 `loop_started_at=2026-12-09 06:15:18`，`tick_count` 1（06:15:57）→ 2（06:25:57），`media.errors=[]`；第二轮 `media.login.checked=false`（当天已检测），不再重复开浏览器。
- **立即刷新**：调用页面按钮同一函数 `refreshLoginStatuses`（真实库、主人 `gdv8t04dw4ca`），写入 7 条 `manual` 快照。真实结果：抖音 已登录「创作中心可正常打开」、小红书 已登录「发布页可正常打开」、公众号 已登录「公众号后台首页已登录」、闲鱼 已登录「本机工具 token 有效，约剩 8 小时」、RAGFlow 可用「接口可达（HTTP 200）」、LightRAG 可用「接口可达（HTTP 200）」；视频号 未登录「视频号助手跳到扫码登录页」，只读判断，未扫码。
- **发布前预检**：用真实 `createPlatformLoginGuard` 依次检查四个账号平台，返回与刷新一致的 抖音 / 小红书 / 公众号 `ok`、视频号 `missing`，并写入 4 条 `pre-publish` 快照；登录状态页读取的最新快照就是这批真实记录。真实库 `login_status_snapshots` 共 18 条，`mock-local-user` 0 条，没有夹具残留。
- **未做**：当前应用是 Logto 模式，本机无可用登录会话，因此没有在浏览器里点页面按钮，改为调用同一服务函数；没有发布任何内容，没有扫码、续期或绕过风控。

## 2026-12-09（运营河系视图）

- **入口**：`/admin/media` 右上角新增「列表视图 / 河系视图」切换，`localStorage["pakp.operations-view"]` 记忆选择；列表仍是现有三 Tab，服务端先渲染列表，挂载后再应用偏好；带锚点与移动端首屏一律落列表。
- **配置**：新增 `src/lib/operations-galaxy.ts`，六个节点、行星、卫星全部声明式；自媒体运营的行星直接来自 `MEDIA_GROUPS`，卫星 id 就是原区块锚点。新增节点 / 行星 / 卫星只改这一份。
- **三层 + 抽屉**：河系中心黑洞复用 `/api/admin/keyword-cloud` 词云，外圈六节点顺时针闭环箭头与「内容抓取 → 需求主题」虚线弦；星系显示节点下的子区域；地月显示功能块；卫星打开右侧非模态抽屉，按需读现有接口摘要，需求待审 / 雷达候选可快捷通过或拒绝，其他操作回原页面。
- **防迷路**：面包屑逐级可点、右下位置雷达六节点跳转并在当前节点高亮、右上「白洞」回河系、「返回上一层」与 ESC 逐级返回（先关抽屉）。
- **性能与移动端**：河系组件 `next/dynamic`（`ssr: false`）点到才加载；动画只用 CSS transform，无 WebGL；`prefers-reduced-motion` 停掉旋转与淡入；移动端默认列表并提示可切河系，切入后隐藏词云、缩小节点，390px 横向溢出 0。
- **测试与截图**：新增 `tests/lib/operations-galaxy.test.ts` 17 条；新增 `scripts/verify-operations-galaxy.mjs`（临时库 + `AUTH_MODE=mock` + 3145），实测河系 → 星系 → 地月 → 抽屉、位置雷达、白洞、ESC、快捷审核 4 条、xl 字号不重叠、减弱动效与移动端；截图 `docs/screenshots/operations-galaxy-*.png`。全量 154 文件 / 1671 条通过，`lint` 0 error、`tsc --noEmit`、`npm run build`、主题 / 对比度通过。见 ADR-110。
- **未做**：不新增表或写接口、不改六项运营 URL 与页面内容、不删三 Tab、不做 WebGL / 拖拽缩放、不在抽屉里复制表单；截图里的数字来自临时库夹具，不是真实运营数据。

## 2026-12-09（运营河系视图 2.0：独立全宽入口 + 首页同源 3D）

- **入口**：新增 `/admin/operations` 作为运营第一入口，全宽、不渲染第二列目录；六个列表页（需求主题 / AI 热点 / 内容抓取 / 生成知识包 / 交付与经营 / 自媒体运营）仍是原 `AdminPageShell` + 第二列 + 页内目录，URL、锚点与深链全部不变。图标栏「运营」与目录第一条「河系视图」都指向新页。
- **偏好与回位**：`pakp.operations-view` 是唯一视图偏好；`pakp.operations-last-href` 记录最近访问的列表页与锚点。列表页挂载时刷新 last-href；河系的「列表」用整页跳转回到原页面与锚点（规避 Next 跨路由带 hash 重复拼接），「河系」写 last-href 后回 `/admin/operations`。带锚点、显式选过列表、或移动端首次进入都会落列表；服务端与首帧渲染等待页，避免水合不一致。
- **渲染复用**：从 `galaxy-three.ts` 导出粒子 shader、光晕纹理与 `createPointsLayer`；`operations-scene.ts` 复用首页的螺旋臂 / 尘埃带 / 星场 / 核球生成器、画质分档与调色板。高画质档 58,600 粒子、DPR 上限 2（窄屏 1.5）、60fps 上限；低性能或无 WebGL 走海报 + CSS 星点静态降级，不建场景；没有新增依赖或付费库。
- **3D 河系**：倾斜有厚度的银河盘、约 90 秒慢转、指针阻尼视差；六个轨道节点带轨道环、光晕、箭头与近大远小；中心黑洞由不透光黑球、canvas 吸积盘纹理（椭圆环 / 渐变 / 加色）、光子环与 sprite 光晕组成；60–80 词按黄金角撒在环绕黑洞的扁平环带，字号按权重、深度调透明度，中心留空。
- **屏幕覆层**：节点与词的位置每帧用 `Vector3.project(camera)` 投影，经 `onFrame` 直接写 DOM `transform`，不触发 React 渲染；静态降级用百分比坐标。`hasFrame` 为真时隐藏 CSS 黑洞。
- **雷达与镜头**：位置雷达从右下移到画布右上，圆形外圈 + 内环 + 24 个方位刻度 + 扫描扇形 + 六节点圆点（当前高亮）+ 层级标题，点圆点进入节点星系；点节点时相机推进、返回时回拉，`prefers-reduced-motion` 下只渲染一帧且扫描动画停止。
- **测试与验收**：`tests/lib/operations-galaxy.test.ts` 扩到 19 条（视图解析、last-href 清洗、3D 轨道与词云环带），`nav-items` 6 条改为新入口；全量 154 文件 / 1673 条通过，3 文件 / 5 条跳过；`lint` 0 error（23 条既有 warning）、`tsc --noEmit`、`npm run build`、主题 8 块与对比度 41/41 通过。`scripts/verify-operations-galaxy.mjs` 用 40 条 7 天内需求夹具生成 67 词，实测 1440 / 1920 节点重叠 0、雷达在右上、DPR 3→2、无 WebGL 静态降级、减弱动效 1 帧、移动端默认列表且 390px 溢出 0、深链 `/admin/media#media-data` 往返回到原锚点，console error 0。
- **截图**：`docs/screenshots/operations-galaxy-v2-{river-1440,river-1920,system-1440,moon-1440,drawer-1440,radar-1440,list-1440,theme-pine-1440,static-fallback-1440,reduced-1440,mobile-list-390,mobile-river-390}.png` 与 `home-galaxy-compare-1440.png`。性能（无头 SwiftShader）：首帧约 78ms、平均绘制约 2.1ms。
- **未做**：不改六个列表页的 URL / 内容 / 第二列；不删三层放大、抽屉、快捷审核与白洞 / ESC；词云仍是标签，不做点击筛选；移动端不默认进河系；不做节点拖拽 / 缩放；真实 GPU 的帧率体感未量化；不新增后端表或写接口；不推送远程仓库。见 ADR-111。

## 2026-12-09（运营河系视图 2.1：星系与地月 3D 化）

- **一个场景一台相机**：星系与地月不再新建 canvas 或跳页面，`OperationsScene` 增加 `level / nodeIndex / planetIndex / planetCount / satelliteCount`；点节点升起恒星，点行星冻结公转并让卫星绕它运行，相机在同一个场景里阻尼推近，路由、面包屑、白洞、雷达、抽屉与快捷审核全部不变。
- **星系层**：带临边昏暗着色与日冕 / 光晕 sprite 的恒星，0.21–0.40 本地半径的倾斜轨道（各自倾角与周期）上公转的球体行星，程序表面贴图 + 标准材质高光 + 菲涅尔大气边缘光，恒星点光源加相机方向补光；每颗行星缓慢自转。
- **地月层**：点中的行星放大 1.2 倍并加一圈透明度 0.12 的加色细环带，等角相位、半径错落的卫星绕行星公转，卫星小球带加色光晕；行星 / 卫星标签由场景每帧投影世界坐标回屏幕，DOM 只写 `transform` 与 CSS 变量，不触发 React 渲染，外排方向 + 屏幕半径避免压住球体，大字号下实测 0 重叠。
- **降级与复用**：复用 ADR-111 的画质分档、DPR 上限、60fps 上限、主题调色板与静态海报；无 WebGL / 低性能时星系与地月退回原静态舞台仍可点击，`prefers-reduced-motion` 建场景但只渲染一帧；进入深层时粒子银河与河系轨道按层级收暗（星系 26% / 3%，地月 12% / 0），不给整个 canvas 加 CSS opacity。
- **测试与验收**：`tests/lib/operations-galaxy.test.ts` 扩到 23 条（新增行星轨道铺开且确定、公转带 Z 纵深与周期性、卫星等角、相机距离把轨道装进画面）；全量 154 / 157 文件通过、3 跳过，1677 / 1682 条通过、5 跳过；`lint` 0 error（23 条既有 warning）、`tsc --noEmit`、`next build`、主题 8 块与对比度 41/41 通过。`scripts/verify-operations-galaxy.mjs` 实测交付与经营 7 颗 3D 行星、花费 3 颗 3D 卫星、河系 → 星系 → 地月 → 抽屉始终同一画布、xl 字号标签重叠 0、无 WebGL 静态层可点、减弱动效帧数 1→1、390px 溢出 0、console error 0。
- **截图**：`docs/screenshots/operations-galaxy-v2-{system-1440,system-xl-1440,moon-1440,mobile-system-390,mobile-moon-390,static-system-1440,static-moon-1440,reduced-system-1440}.png`，河系与首页对照图同步刷新。性能（无头 SwiftShader）：58,600 粒子下约 121 次 rAF / 秒、平均绘制约 2.1ms、首帧约 75ms。
- **未做**：不做行星拖拽 / 缩放 / 自由漫游；不做真实 GPU 帧率基准；不新增后端表或接口；不改六个列表页与 `/admin/operations` 的入口、路由与交互；不 push 远程仓库。见 ADR-112。

## 2026-12-09（运营河系视图 2.2：星体曝光、地月聚焦与小屏雷达）

- **恒星**：星面贴图改成暖金底 + 对流亮斑 / 暗纹 + 米粒组织 + 太阳黑子，去掉整条纯白亮带；临边昏暗加深到 `0.3 + 0.7 · pow(facing, 0.62)`，贴图做平方混合压高光；日冕中心留空、光线从星面外起笔，内 / 外光晕不透明度降到 0.24 / 0.14，点光源 8.5→7。
- **行星**：七颗行星各用地貌色（锈红 / 海蓝 / 苔绿 / 紫晶 / 沙金 / 冰白 / 青绿），贴图带南北明暗、纬向条带、斜向云带与陨石坑；大气边缘光、光晕、自发光从各行星强调色取色，不再都是灰蓝球。
- **地月聚焦**：新增 `moonFocus` 阻尼——父级恒星整组缩到 1.5%（保留点光源照明），兄弟行星缩到 3%，绕恒星轨道淡到 3%，银河背景压到 5%，中心黑洞随 `riverFade` 缩掉；中心行星放大 1.32 倍、大气壳同步放大并提高边缘光，环带透明度 0.34，相机最近距离 2.2→1.72，地月 fill 0.8（移动端 0.84），卫星轨道线在地月层更亮。
- **小屏雷达**：≤1100px 为 `clamp(112px, 15vmin, 142px)`；≤720px 为 `clamp(64px, 20vmin, 88px)`，隐藏标题与层级文字、缩小圆点；地月层增加径向暗角。390px 实测雷达 78px，与标签 / 说明重叠 0。
- **验收与截图**：新增 `operations-galaxy-v2-system-1920.png`、`-moon-1920.png`，三个层级均有 1440 / 1920 / 移动端截图；验收脚本增加 1920 星系 / 地月与移动端雷达检查，并等待列表切换栏挂载后再点击。全量 154 / 157 文件通过、3 跳过，1677 / 1682 条通过、5 跳过；lint 0 error（23 条既有 warning）、typecheck、build、主题 8 块 98 token、对比度 41/41 通过；xl 标签重叠 0、console error 0。
- **未做**：不改入口、路由、面包屑、白洞、雷达交互或 ESC；不做拖拽 / 缩放 / 自由漫游；不新增后端表或接口；不 push 远程仓库。见 ADR-113。

## 2026-12-09（闲鱼工具自动登录：refresh 失败后走账号密码兜底）

- **恢复链**：`xianyu-auth` 新增 `login / recover`。文件里的 access 失效时先 refresh；refresh token 缺失、过期或刷新失败时，用 `.env.local` 的 `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD` 调 `/api/v1/auth/login` 换新 access + refresh 并写回 `data/xianyu-auth.json`；`xianyuFetch` 遇 401 走同一条链后重试一次，`ensureFresh` 在无 token 时也直接登录。
- **并发与锁号**：refresh 与 login 各自 single-flight；密码登录失败后进程内冷却 5 分钟，冷却内不再发请求，错误信息不含密码。
- **页面**：登录状态页闲鱼项固定显示「自动登录可用 / 不可用」；新增 `POST /api/admin/media/login-status/xianyu` 与「重新登录」按钮，成功后真实请求 `/api/v1/items` 并显示商品条数与工具页面同步结果，失败显示具体原因。
- **ego 工具页面**：发布桥接新增 `POST /xianyu/page-login` 与 `npm run xianyu:page-login`，在 `media-publish` Space 把文件里的 token 写入工具页面 localStorage，再打开首页确认不再停在登录页；不输密码、不改工具代码、不打印 token。
- **真实验证**：故意换成坏 access + 坏 refresh 后，请求先 refresh 失败、再密码登录，写回新 token 并读到 9 条商品（`via=login`）；随后 `recover()` 返回 `via=refresh`，确认 refresh 优先。`reloginXianyu()` 端到端密码路径同样读到 9 条，工具页面「已带登录态」。
- **质量门**：全量 154 / 157 文件通过、3 跳过，1682 / 1687 条通过、5 跳过；lint 0 error（23 条既有 warning）、typecheck、build、主题 8 块 98 token、对比度 41/41 通过。
- **未做**：不改闲鱼工具本身代码；不新建 / 切换账号、不绕风控；不做跨进程登录冷却；不 push 远程仓库。见 ADR-114。

## 2026-12-09（运营河系视图 2.3：词云随盘转、六颗发光星球与往返叠影修复）

- **词云随盘转**：词云锚点与节点星球、闭环弧线一起挂进银河自转组，每帧投影回屏幕；三圈紧密环带（0.27 / 0.34 / 0.42）贴着黑洞聚拢，大词外圈、近大远小、远侧降透明；光子环椭圆 keep-out 保证词心不入黑洞，靠近节点星球的词自动淡出；桌面 36 词、移动端 22 词，字号随权重与全局字号缩放。
- **六颗孢子式星球**：删除紫色圆锥 / 纸片装饰，六个节点改为球体 + 菲涅尔大气边缘光 + 光晕 + 日冕 + 两颗微型卫星 + 极淡轨道；固定身份色、缓慢自转 / 轻脉冲、悬停提亮；节点与标签都跟随盘面旋转并绑定 3D 锚点，靠近边角自动改对齐 / 翻到上方，大字号下不出画布、互不重叠。
- **构图与厚度**：黑洞在桌面与移动端都回到视口垂直居中，`resolveOperationsComposition` 新增高度约束，1920 / 16:9 不再裁掉最靠近相机的那颗星球；盘面 z 分布按旋臂 2.2 / 薄雾 5.5 / 尘带 1.6 放大成有纵向厚度的飞碟状；去掉中心暗角，黑洞最亮、向外递减，节点星球保持明显亮度。
- **同皮肤与叠影**：星系恒星改用节点的共享灰度贴图、core 色 tint 与同款大气边缘光，进出同色系；返回河系时 `disposeSystem()` 拆掉恒星球与日冕，修掉两层贴图叠影，连续 3 次往返实测 `systemActive=false`、`nodePlanets=6`、单 canvas。
- **验收与截图**：36 词；词云 3.6 秒平均位移 47.4px；1440 / 1920 / xl 节点与标签越界、重叠均 0；压黑洞词 0；桌面 121 rAF/秒、星系 105 rAF/秒；移动端 22 词、默认列表与深链回位、静态 fallback、减弱动效均保持；console error 0。全量 155 文件 / 1691 条通过、5 跳过；lint 0 error（23 条既有 warning）、typecheck、build、主题 8 块 98 token、对比度 41/41 通过。截图 `docs/screenshots/operations-galaxy-v3-river-{1440-a,1440-b,1920,xl-1440,roundtrip-1440,mobile-390}.png`。
- **未做**：不改列表视图与六个列表页，不改入口、路由、面包屑、白洞、雷达、ESC，不新增后端表 / 接口，不引入付费库，不 push 远程仓库。见 ADR-116。
