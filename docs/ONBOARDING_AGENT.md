# ONBOARDING_AGENT.md · 迁移与 AI 快速上手手册

> 读者：换电脑后的你本人，以及第一次接触这个仓库、可能并不聪明的 AI。
> 目标：30 分钟内判断「这台机器能不能把整个流程跑起来」；跑不起来时，按症状找到原因。
> 先跑 `npm run doctor`。它是本手册的自动版；每一项的建议都指向下面的章节。

- 手册版本：2026-12-14（ADR-138：bootstrap 默认生产模式）
- 权威状态：`plan.md` 的「后续工作」、`docs/22_TODO.md`、`docs/03_DECISIONS.md`
- 事故记录：`docs/INCIDENTS.md`（重大失误只追加、不删历史；平台账号处罚事件见第一条）
- 工作约束：`AGENTS.md`、`skills/ai-native-philosophy/SKILL.md`
- 本文只写操作，不写真实密钥、token、账号密码、Cookie、平台会话。

---

## §0 新电脑一键初始化（推荐）

这一节是给「刚 `git clone` 下来、什么依赖都没有」的机器用的。目标是先让平台本体、Docker 依赖、LightRAG 和三条 ops 服务都就位；密钥和平台登录态仍然要主人自己填。

### 0.1 先装这四样系统软件

| 软件 | 版本 / 说明 | 下载入口 |
|------|-------------|----------|
| Node.js | **20.9 或更高**；本机实测 Node 24 可用。装 LTS 64 位 | <https://nodejs.org/en/download> |
| Git for Windows | 任意近期版本，自带 Git Bash | <https://git-scm.com/download/win> |
| Docker Desktop | 需要 Logto / RAGFlow 时安装；首次启动要等引擎就绪 | <https://www.docker.com/products/docker-desktop/> |
| Python | **3.10–3.12**，LightRAG 用；本机用 3.12。不要用 3.14（部分 wheel 缺失） | <https://www.python.org/downloads/windows/> |

可选：`ffmpeg`（视频合成）、`edge-tts`（配音，缺失回退 SAPI）、ego lite（发布与采集）、cua-driver（可选 GUI 自动化）。这些不装也能启动平台，只是对应功能降级。

### 0.2 从 clone 到跑起来

```powershell
git clone <仓库地址> pakp
cd pakp
npm run bootstrap
```

`git clone` 的地址由仓库托管方提供；本项目当前远程是 `origin`，用 `git remote -v` 看。

`npm run bootstrap` 会按顺序做：

1. 检查 Node / npm / git / PowerShell 执行策略 / Docker Desktop / Python / 端口占用；
2. 安装 npm 依赖：`node_modules` 不存在时用 `npm ci --ignore-scripts`，已存在但缺关键包时用 `npm install --ignore-scripts`（不删目录、不编译原生模块）；
3. 没有 `.env.local` 时从 `.env.example` 复制（只含占位符，**不写真实密钥**、不覆盖已有文件）；
4. 没有 `infra/logto/.env`、`infra/ragflow/.env`、`infra/lightrag/.env` 时从各自 `.env.example` 复制；
5. 引擎没起时自动探测并启动 Docker Desktop，等待就绪；然后对 Logto / RAGFlow 执行 `docker compose -f <file> up -d` 并等待容器 healthy；
6. 没有 `infra/lightrag/.venv` 时用 Python 3.12 创建，安装 `infra/lightrag/requirements.txt`；缺 embedding 模型时下载 `BAAI/bge-large-zh-v1.5`；用 `PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8` 启动 embedding(9381) 与 lightrag(9621)；
7. 数据库迁移交给应用自动执行；启动前后各做一次只读自检，确认迁移条数与关键表；
8. **生产模式**启动应用：先 `next build`（`.next/BUILD_ID` 存在且 `src/`、`public/`、`drizzle/`、根配置未变时跳过），再 `next start`；构建失败只报错、不启动新进程，也不动已在运行的服务。随后调用 `scripts/ops-autostart.ps1` 幂等拉起媒体桥(9400)、运营循环、看门狗；日志统一写 `data/ops/`；
9. 自检各端口 `/health`、页面 200、`npm run doctor`，最后打印「下一步要做什么」。

### 0.3 三种模式与开发开关

```powershell
npm run bootstrap          # 执行（默认生产模式：next build + next start）；重复执行安全
npm run bootstrap:check    # 只检查，不改文件、不启动进程
npm run bootstrap:dry-run  # 检查并打印“将会做什么”，不改文件、不启动进程
npm run bootstrap:dev      # 开发模式：不构建，直接 next dev；只在改代码时用
```

开发模式也可以写成 `npm run bootstrap -- -Dev`。生产模式下，已有 `.next/BUILD_ID` 且源码未变时会跳过构建；需要强制使用现有产物时加 `-SkipBuild`（没有 `.next` 会直接失败，不会启动空服务）。换端口验证可加 `-AppPort 3005`。

也可以单独跑数据库自检：

```powershell
npm run bootstrap:db-check
node scripts/bootstrap-db-check.mjs --expect-ready
```

### 0.4 幂等与安全边界

- 已在监听的服务不会重复启动；重复执行不会重复构建；已有 `.env.local` / `infra/*/.env` 不会被覆盖。
- 构建失败时只报错并跳过启动，**不会停掉已在运行的服务**。
- 不删 `node_modules`、不删 `data/`、不杀进程；`npm ci` 只在 `node_modules` 不存在时运行。
- 不执行 `docker compose down`，更不会带 `-v`。
- **闲鱼永久停用**：bootstrap 不启动 9000、不起闲鱼容器、不调用闲鱼接口。
- 不写入任何真实密钥；`.env.local` 里的必需键会列出来，由主人填。
- 不改产品功能、不改媒体发布逻辑。

### 0.5 跑完以后

1. 按 §2.2 填 `.env.local` 里缺的键（至少 `SETTINGS_ENC_KEY`、`MEDIA_BRIDGE_TOKEN`；用 Logto 时还有四个 `LOGTO_*`）。
2. 打开 `http://localhost:3000`，用管理员账号登录；`AUTH_MODE=mock` 时可直接用。
3. 跑 `npm run doctor`，按失败项修。
4. 需要把旧机器的数据带过来时，按 §8 搬 `data/`、`.env.local`、LightRAG 模型与 Docker 卷。
5. 需要发布能力时，再按 §3.3 安装 ego lite 并让主人扫码登录。

### 0.6 一键脚本覆盖不到的事

- 真实模型 API Key、Logto 应用密钥、公众号 / 抖音 / X 的开放平台密钥、闲鱼凭据：只能主人提供。
- 平台登录态：小红书 / 抖音 / 公众号 / 视频号 / DeepSeek 需要主人在 ego 里扫码或输密码。
- 旧机器的 `data/app.db` 历史数据、`data/xianyu-auth.json`、Docker 命名卷：不在仓库里，要单独搬。
- 公众号最后点「发表」：永远人工。

---

## §1 一页总览

### 1.1 业务闭环

这条闭环是「需求 → 内容 → 交付 → 运营 → 数据 → 再反哺需求」。六个环节都能由人点，也都能由 Agent 或定时任务推进；哪一步断了，后面的数据就不完整，但前面的数据不会坏。

| 环节 | 做什么 | 人从哪里进 | Agent / 定时任务 |
|------|--------|-----------|------------------|
| ① 需求主题 | 收集题目、判断值不值得做 | `/admin/demand-topics`：自己补一条、审核通过 / 拒绝、选题雷达、领域词云 | 抖音热点词 + X 搜索（缺密钥跳过）、选题雷达、AI 热点、内容抓取、评论转需求 |
| ② 知识包 | 已通过的需求生成可交付的知识包 | `/admin/generated-packs`：生成、查看正文与来源 | 运营循环每天最多自动装配 1 次（可关）；生成后自动进外库草稿 |
| ③ 交付与经营 | 定价、上架、交付、记账、看成本 | `/admin/delivery`：上架到闲鱼、订单归因、收入、经营开支、模型成本 | 每 10 分钟同步订单、存排名快照、拉 DeepSeek 余额与用量 |
| ④ 自媒体运营 | 一期内容发到小红书 / 抖音 / 公众号 | `/admin/media`：起期、写文案、发布、排期、评论、指标、视频工位 | 自动排期、到点发布、评论采集、指标采集、视频指标采集 |
| ⑤ 数据回流 | 阅读 / 点赞 / 评论 / 成交回来 | `/admin/media`「数据反馈」、`/admin/delivery` 销售反馈 | 每天固定窗口自动采集；人工可补登 |
| ⑥ 反哺 | 用数据改选题、关键词与模板 | 词云点词 → 雷达关键词；反馈页看建议 | 每周反馈分析只给建议，不自动改模板、不改评分 |

**只有三件事必须人来做：** 扫码 / 密码登录平台、公众号最后点「发表」、决定要不要花钱（订购、充值、改价）。

### 1.2 服务清单

| 服务 | 端口 | 作用 | 启动 | 不可用时 |
|------|------|------|------|----------|
| Next.js 应用 | 3000 | 页面、API、管理员后台 | `npm run bootstrap`（默认生产模式：`next build` + `next start`）；改代码时才用 `npm run dev` | 全站不可用；`GET /api/health` 可判活 |
| 媒体桥 | 9400 | 本机 ego 浏览器代发小红书 / 抖音、填公众号、只读采集 | `npm run media:bridge` | 自动发布与自动采集记 `skipped` / `manual`，人工流程不受影响 |
| 闲鱼本机工具 | 9000 | 真实上架、商品列表、订单、擦亮 | 按该工具自己的 README / Docker 启动，端口必须是 9000 | 订单同步、商品读取、工具侧发布不可用；收入可手工记 |
| RAGFlow | 9380（Web 18080） | 内容底座：上传、解析、检索、下载 | `docker compose -f infra/ragflow/docker-compose.yml up -d` | 上传 / 解析 / 检索降级，资产与工作流仍可用 |
| LightRAG | 9621 | 知识图谱服务 | `powershell -ExecutionPolicy Bypass -File infra/lightrag/start.ps1` | 图谱页显示「未连接」，其余功能不受影响 |
| 本地 embedding | 9381 | RAGFlow / LightRAG 共用的向量服务 | 同上，`infra/lightrag/start.ps1` 会一起拉起 | 向量化与图谱构建不可用 |
| Logto | 3001（控制台 3002） | 身份登录 | `docker compose -f infra/logto/docker-compose.yml up -d` | `AUTH_MODE=logto` 时无法登录；`mock` 模式不受影响 |
| 运营循环 | 无端口 | 每 10 分钟一轮：订单、需求、发布、采集、成本 | `npm run ops:loop`，或 `npm run ops:autostart`（登录自启） | 自动运营停止；页面手用照常 |
| 保活看门狗 | 无端口 | 每 10 分钟检查运营循环心跳，连续失败提醒 | `npm run ops:watchdog`，或 `npm run ops:autostart`（登录自启） | 循环停了没人提醒 |
| 平台自动化暂停开关 | 无端口 | `settings.ops:platform-pause`；全局总开关 + `xianyu` / `media` / `metrics` / `radar` / `news` / `cost` 六个范围。默认只停闲鱼（永久），其余运行 | `npm run ops:pause -- --status` / `--on [--scope]` / `--off [--scope]` | 数据库不可读 / JSON 损坏时按全部范围暂停；只在主人明确同意后恢复对应范围 |
| SQLite | 无端口 | 全部业务数据 `data/app.db` | 首次访问自动建库并迁移 | 全站不可用 |

开机后三条 ops 服务由 `scripts/ops-autostart.ps1` 幂等拉起：先等 `node.exe` 与仓库就绪，再分别检查 9400、`loop.pid`、`watchdog.pid`，缺哪个才启哪个；启动后自检桥接 `/health`、两个进程和 `status.json` 心跳（启动本轮 5 分钟内），失败每隔 15 秒重试，最多 3 轮。日志写在 `data/ops/autostart.log`。登录触发优先用任务计划程序 `PAKP Ops Autostart`；没有管理员权限时退回 Startup 文件夹里的隐藏 `.vbs` 兜底。

一次拉起本机依赖（不含 9000 闲鱼工具）：

```bash
powershell -ExecutionPolicy Bypass -File scripts/autostart.ps1 -App
```

只检查、不启动：

```bash
powershell -ExecutionPolicy Bypass -File scripts/autostart.ps1 -Check
```

### 1.3 常用命令

| 命令 | 用途 |
|------|------|
| `npm run bootstrap` | 新电脑一键初始化；默认生产模式（`next build` + `next start`）；幂等，重复执行安全 |
| `npm run bootstrap:check` | 只检查依赖 / 配置 / 端口 / 服务，不改文件、不启动进程 |
| `npm run bootstrap:dry-run` | 打印 bootstrap 会做什么，不改文件、不启动进程 |
| `npm run bootstrap:dev` | 开发模式：不构建，直接 `next dev`；只在改代码时用 |
| `npm run bootstrap:db-check` | 只读检查 SQLite 迁移条数与关键表 |
| `npm run doctor` | 一键体检；失败项退出码 1 |
| `npm run dev` / `npm run build` / `npm run start` | 应用开发 / 构建 / 生产启动 |
| `npm run media:bridge` | 启动 9400 媒体桥 |
| `npm run media:check` | 只打印桥接能力与配置，不起服务 |
| `npm run media:login` | 在 ego lite 的 `media-publish` Space 打开小红书 / 公众号登录页 |
| `npm run ops:loop` | 前台启动运营循环（看日志用） |
| `npm run ops:watchdog` | 前台启动看门狗 |
| `npm run ops:autostart` | 幂等启动桥接 / 运营循环 / 看门狗，并自检 `/health`、进程与心跳；失败重试 |
| `npm run ops:autostart:check` | 只检查三条 ops 服务与 `status.json`，不启动 |
| `npm run ops:autostart:stop` | 停掉三条 ops 服务（只停命令行匹配 media-bridge / ops-loop / ops-watchdog 的进程） |
| `npm run ops:pause -- --status` | 查看全局总开关、各范围是否暂停、原因、时间与操作者 |
| `npm run ops:pause -- --on --reason "..."` | 打开全局总开关，暂停所有平台侧自动化 |
| `npm run ops:pause -- --off --reason "..."` | 关闭全局总开关；各范围按自己的开关运行，闲鱼仍永久暂停 |
| `npm run ops:pause -- --on --scope media --reason "..."` | 只暂停一个范围（`xianyu` / `media` / `metrics` / `radar` / `news` / `cost`） |
| `npm run ops:pause -- --off --scope media --reason "..."` | 只恢复一个范围；恢复闲鱼必须主人明确同意并知道处罚期风险 |
| `npm run xianyu:auth` | 用 `.env.local` 的账号密码重新初始化闲鱼 token |
| `npm run xianyu:page-login` | 把现有闲鱼 token 写进 ego lite 的工具页面 |
| `npm run admin:grant -- <sub>` | 离线恢复某个 Logto 账号的 owner / admin 角色 |
| `npm run costs:verify` | 只读核对费用数据一致性 |
| `npm run delivery:map-orders` | 订单按商品映射回填（默认 dry-run，`-- --apply` 才写库） |
| `npm run media:visuals` | 重建当前内容的封面 / 配图 |
| `npm run lint` / `npm run typecheck` / `npm run test` | 质量门 |
| `npm run check:theme` / `npm run check:contrast` / `npm run verify` | 主题、对比度、综合检查 |
| `npm run build` | 生产构建 |

> `npm run test` 在这台机器上可能因并行内存压力 OOM。稳定跑法：
> `node node_modules/vitest/vitest.mjs run --maxWorkers=2`

---

## §2 从零启动路线（30 分钟内可检查）

> 新电脑优先直接跑 §0 的 `npm run bootstrap`。本节是手动路径，也是 bootstrap 失败时逐项排查的详细说明。

### 2.1 装依赖与系统工具

1. Node.js **20.9 或更高**（Next.js 16 要求）。本机实测 Node 24 可用。下载：<https://nodejs.org/en/download>
2. npm 自带即可；本仓库要求 npm 10 或更高（`package.json` 的 `engines`）。
3. Git for Windows：<https://git-scm.com/download/win>
4. 需要内容底座时：Docker Desktop，<https://www.docker.com/products/docker-desktop/>
5. 需要 LightRAG 时：Python **3.10–3.12**（本机用 3.12），<https://www.python.org/downloads/windows/>；虚拟环境是 `infra/lightrag/.venv`，**不在仓库里**，新机器由 bootstrap 创建。
6. 可选：`ffmpeg`（视频合成 / 录屏分析）、`edge-tts`（视频配音，缺失回退 Windows SAPI）、ego lite（发布与采集必需）、cua-driver（可选 GUI 自动化）。

安装依赖（新机器）：

```powershell
npm ci --ignore-scripts
```

`--ignore-scripts` 是这台机器的硬要求：`better-sqlite3` 13.0.3 自带 `prebuilds/win32-x64.node`，跳过安装脚本就不会触发 node-gyp 编译；本机没有 Visual Studio C++ 工具链，一旦编译就失败。

已有 `node_modules`、只是补装时用 `npm install --ignore-scripts`。**不要先删 `node_modules`。** 从旧机器复制过来时，同操作系统、同 Node 大版本通常可直接用；版本不一致时先 `npm install --ignore-scripts`，失败再按 §4.7 处理。不要执行 `npm rebuild better-sqlite3`。

验证：

```bash
npm run doctor
```

`环境` 一栏全通过，或只有 ffmpeg / edge-tts 的警告、cua-driver 的跳过 / 警告，就可以继续。

### 2.2 配置 `.env.local`

`.env.example` 只有键名和占位符。`npm run bootstrap` 会在文件不存在时自动复制；手动路径是：

```bash
cp .env.example .env.local
```

Windows PowerShell 用：

```powershell
Copy-Item .env.example .env.local
```

已有 `.env.local` 时**不要覆盖**。迁移时它属于要单独安全搬运的本机文件。bootstrap 只复制占位符，**不写真实密钥**；必需键缺哪些会在汇总里列出。

最少要理解的键：

| 键 | 必填 | 怎么拿 / 填什么 | 说明 |
|----|------|----------------|------|
| `APP_URL` | 是 | `http://localhost:3000` | 必须与 Logto 控制台登记的 Redirect URI 主机一致 |
| `AUTH_MODE` | 是 | `logto`（正式）或 `mock`（本机开发） | `logto` 时下面四个 `LOGTO_*` 必填 |
| `LOGTO_ENDPOINT` | logto 时 | `http://localhost:3001` | Logto 服务地址 |
| `LOGTO_APP_ID` | logto 时 | Logto 控制台 → 应用 → 你的应用 | 不是账号密码 |
| `LOGTO_APP_SECRET` | logto 时 | 同上 | 只在 `.env.local` |
| `LOGTO_COOKIE_SECRET` | logto 时 | 自己生成 32 字节以上随机串 | 不要与 `SETTINGS_ENC_KEY` 复用 |
| `SETTINGS_ENC_KEY` | 是 | 自己生成 32 字节以上随机串 | 加密 settings 表里的大模型配置；换掉后旧密文作废 |
| `ADMIN_SUBS` | 建议 | 你的 Logto `sub`，逗号分隔 | 只在库里没有 active owner 时作为引导 |
| `OPS_OWNER_SUB` | 建议 | 你的 Logto `sub` | 运营循环的主人身份；必须是 `users` 表里 active 的 owner / admin |
| `DATABASE_PATH` | 否 | 留空 = `data/app.db` | 迁移时如换路径，记得同步备份 |
| `MEDIA_BRIDGE_TOKEN` | 是 | 自己生成随机串 | 桥接只接受带这个 token 的工单；桥接进程与应用必须一致 |
| `RAGFLOW_BASE_URL` | 否 | `http://localhost:9380` | 不填则内容链路降级 |
| `RAGFLOW_API_KEY` | 否 | RAGFlow Web UI 用户设置里生成，`ragflow-` 前缀 | 不是登录密码 |
| `RAGFLOW_DATASET_ID` / `RAGFLOW_DATASET_NAME` | 否 | 二选一；名称默认 `pakp-content` | 优先 ID |
| `LIGHTRAG_BASE_URL` | 否 | `http://127.0.0.1:9621` | 不填则图谱降级 |
| `LIGHTRAG_API_KEY` | 否 | `infra/lightrag` 的本机配置 | 不是账号密码 |
| `XIANYU_BRIDGE_BASE_URL` | 否 | `http://127.0.0.1:9000` | 闲鱼工具地址 |
| `XIANYU_BRIDGE_TOKEN` | 否 | 闲鱼工具签发 | 优先读 `data/xianyu-auth.json`；这个键只作兜底 |
| `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD` | 否 | 闲鱼工具的登录账号 | 只用于 token 失效后的自动重登；只在本机 |
| `EGO_BROWSER_BIN` | 否 | `ego-browser.exe` 的完整路径 | 留空时从 PATH 找 `ego-browser` |
| `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` / `WECHAT_MP_AUTHOR` | 否 | 认证公众号后台 | 不填就走「页面填写 + 人工发表」 |
| `DOUYIN_CLIENT_KEY` / `DOUYIN_CLIENT_SECRET` / `X_BEARER_TOKEN` / `X_DEMAND_QUERY` | 否 | 抖音开放平台 / X 官方 | 不填时每日需求采集记 `skipped` |

原则：

- 只查键名与占位符；**任何真实值只写 `.env.local`，不进仓库、文档、日志、截图。**
- 不确定的地址宁可留空，让系统按降级契约跳过，也不要猜一个地址。
- 改完 `.env.local`，Next dev 会自动 reload；桥接、运营循环、看门狗需要重启才生效。

### 2.3 数据库与迁移

正常路径：**第一次访问应用时自动建库并执行 `drizzle/` 迁移**。迁移前会先备份整库为 `data/app.db.bak-<时间戳>`。

迁移到新电脑：

1. 先停掉应用、桥接、运营循环、看门狗。
2. 复制整个项目目录，至少包括：
   - `data/app.db`（以及同目录的 `-wal` / `-shm`，如果直接拷贝运行中的库）
   - `data/ops/`（运营心跳、告警、发布登记）
   - `data/xianyu-auth.json`（闲鱼登录态，属于本机机密）
   - `data/uploads/`、`data/exports/`、`data/agent-output/`（附件、成片、生成物）
   - `infra/lightrag/data/` 与 `infra/lightrag/models/`（图谱与本地模型）
3. RAGFlow / Logto 的数据在 **Docker 命名卷**里，不在项目目录。换机器时二选一：
   - 用 Docker 卷备份 / 恢复工具把 `ragflow_*`、`logto_*` 卷搬过去；
   - 或者按各自 README 重新初始化，再重新上传内容。
4. 新机器上启动应用，让迁移跑到最新；然后跑 `npm run doctor` 看「数据 → 迁移版本」。

红线：

- **不回滚迁移。** 数据库比代码新时，更新代码，不改数据库。
- 不手写 SQL 改表。迁移失败就用自动备份恢复。
- 同一时间只让一个进程做迁移（应用、脚本、运营循环不要同时抢）。

### 2.4 启动顺序

先起依赖，再起应用，最后起自动化。新机器可以直接用 `npm run bootstrap` 走完 1–9；它会跳过已在监听的端口，不会重复起进程。

1. Docker Desktop 正常运行。
2. Logto：
   ```bash
   docker compose -f infra/logto/docker-compose.yml up -d
   ```
3. RAGFlow：
   ```bash
   docker compose -f infra/ragflow/docker-compose.yml up -d
   ```
4. LightRAG + embedding：
   ```bash
   powershell -ExecutionPolicy Bypass -File infra/lightrag/start.ps1
   ```
   `start.ps1` 会设置 `PYTHONUTF8=1` / `PYTHONIOENCODING=utf-8`，日志写 `data/ops/embedding.*.log`、`data/ops/lightrag.*.log`；端口已在监听时跳过。模型缺失时先按 §4.11 准备 `infra/lightrag/models/bge-large-zh-v1.5`。
5. 闲鱼工具 9000：按该工具自己的说明启动，确认端口是 9000。
6. 媒体桥：
   ```bash
   npm run media:bridge
   ```
7. 运营循环：
   ```bash
   npm run ops:loop
   ```
   或用自启脚本统一拉起。
8. 看门狗：
   ```bash
   npm run ops:watchdog
   ```
9. 应用（默认生产模式）：
   ```bash
   npm run build
   npm run start
   ```
   只在改代码时用开发模式：`npm run dev`。新机器直接用 `npm run bootstrap` 会自动判断是否需要构建，已有可用 `.next` 时跳过。

为什么是这个顺序：应用启动会迁移数据库；运营循环会调媒体桥；看门狗只检查运营循环心跳，放最后。闲鱼工具独立，只要在运营循环第一轮之前起来即可。

上面 4–9 步每条命令都会占用当前终端；实际启动时每步单独开一个终端，或者直接用 `npm run bootstrap` / `scripts/autostart.ps1` 在后台拉起。首次使用 Docker 服务前，先按 `infra/logto/README.md` 与 `infra/ragflow/README.md` 准备各自的 `.env`（含数据库密码），不要提交这些 `.env`；bootstrap 会在缺失时从 `.env.example` 复制，但里面的 `change-me-*` 只适合本机，建议首次部署前改成随机值。

开机自启（只负责三条 ops 服务，不碰 Docker / LightRAG / 应用）：

```bash
powershell -ExecutionPolicy Bypass -File scripts/install-autostart.ps1
```

> **暂停期间不要安装或触发。** 主人暂停平台自动化时（`npm run ops:pause -- --status` 的 `global.active=true`），本机制仍会在登录时拉起 bridge / ops-loop / watchdog。暂停期间应保持三条服务停止；只有主人明确同意恢复自动化后，才安装、触发或复测。2026-12-11 20:47 起本机处于该状态：三条服务已停止，Startup 兜底已撤下，没有注册任务计划。

它会做两件事：

1. **优先注册任务计划程序** `PAKP Ops Autostart`：登录后延迟 30 秒、隐藏窗口运行 `scripts/ops-autostart.ps1`；失败重试 3 次、间隔 1 分钟；单实例；超时 15 分钟。注册任务需要管理员权限；当前 shell 不是管理员时安装器会说明，并继续安装第 2 项。
2. **Startup 兜底**：在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup` 写一个隐藏的 `PAKP Ops Autostart.vbs`，登录时直接拉起同一个脚本；它先在 `data/ops/autostart.log` 记一行 `[VBS] startup launcher fired`，再运行 PowerShell。旧的全量 `pakp-autostart.cmd` 保留，负责 Docker / LightRAG / 应用，两条路径都由同一个幂等脚本收敛。

需要任务计划生效但当前不是管理员时：

```bash
powershell -ExecutionPolicy Bypass -File scripts/install-autostart.ps1 -UseScheduledTask
```

会弹一次 UAC；同意后注册任务。只想要其中一种时用 `-FallbackOnly`（只装 Startup 兜底）或 `-TaskOnly`（只注册任务）；`-Remove` 会移除任务、兜底 `.vbs`、旧的 `pakp-autostart.cmd` 与 `PAKP Autostart.lnk`。换机器后要重新执行安装器，旧路径不会自动跟着走。

手动启动 / 停止 / 检查：

```bash
npm run ops:autostart          # 幂等启动并做健康自检
npm run ops:autostart:check    # 只看状态，不启动
npm run ops:autostart:stop     # 停掉三条服务
```

日志：`data/ops/autostart.log`（每次运行写 `begin` / `round` / `RESULT=OK|FAIL`；不打印 token）。服务自己的输出仍在 `data/ops/bridge.*.log`、`loop.*.log`、`watchdog.*.log`。

**恢复自动化后的真机复测（待主人同意）**

- 条件：主人明确同意恢复平台自动化；`npm run ops:pause -- --status` 的全局总开关按同意范围恢复；发布 / 采集所需的 ego 与平台登录态已由主人确认；当前没有正在跑的内容发布。
- 步骤：安装或确认登录触发（任务计划优先，非管理员用 Startup 兜底）→ 跑一次 `npm run ops:autostart:check` 记录基线 → 同时停掉 bridge / ops-loop / watchdog → 立即用任务计划或 Startup 兜底触发（等价于登录）→ 每 0.5 秒轮询 9400、`loop.pid`、`watchdog.pid` 与 `status.json` 的 LastWriteTime。
- 判定：5 分钟内三条服务全部恢复；bridge `/health` 返回 200 且 `ok=true`；`status.json` 在本轮启动后 5 分钟内刷新；`data/ops/autostart.log` 出现 `RESULT=OK`。任何一项不满足都算失败，保留日志并按 §4.9 排查，不要用重复启动掩盖。
- 记录：把耗时、PID、日志最后一行写进交接或 `docs/05_CHANGELOG.md`；验证完成后按主人当时的自动化开关决定是否保持运行。

### 2.5 逐项验证

按顺序做，任何一步失败先停：

1. **体检**
   ```bash
   npm run doctor
   ```
   失败项必须修；警告项对应功能会降级，逐条看建议。
2. **依赖自检**
   ```bash
   npm run bootstrap:check
   npm run bootstrap:dry-run
   powershell -ExecutionPolicy Bypass -File scripts/autostart.ps1 -Check
   ```
   `bootstrap:check` 看依赖 / 配置 / 端口 / 服务是否就绪；`dry-run` 看它下一步会做什么，两者都不会改文件、不会起进程。`autostart.ps1 -Check` 看每个端口的 up / down。

   再跑 `npm run ops:autostart:check`，确认桥接 `/health` 能通、运营循环与看门狗进程都在、`status.json` 心跳在 5 分钟内。
3. **桥接能力自检**
   ```bash
   npm run media:check
   ```
   确认 `token`、`ego`、`wechatMode`、自愈开关符合预期。
4. **应用**
   浏览器打开 `http://localhost:3000`，用管理员账号登录；左侧能看到「系统」和「运营」。
5. **后台四条主路**
   - `/admin/demand-topics` 能打开，待审核列表有数据或至少不报错；
   - `/admin/generated-packs` 能列出已生成知识包；
   - `/admin/delivery` 能看到订单、收入、模型成本；
   - `/admin/media` 能看到运营状态、登录状态、最近发布。
6. **图谱与入库 dry-run**
   - `/graph` 能打开；LightRAG 在线时能看到实体，离线时显示「未连接」而不是崩页。
   - 内容入库只读试跑：
     ```bash
     npm run ingest:run -- --dry-run
     ```
     它只抓取与统计，不写库、不调模型；缺桥接或登录态时记跳过，不伪造成功。
7. **数据库自检**
   ```bash
   npm run bootstrap:db-check
   ```
   看迁移条数与关键表；落后时重启应用自动迁移，迁移前会备份 `data/app.db.bak-*`。
8. **质量门**
   ```bash
   npm run verify
   npm run lint
   node node_modules/vitest/vitest.mjs run --maxWorkers=2
   npm run build
   ```

---

## §3 登录态清单

登录态都不在数据库里，也不在仓库里。它们分三类：Logto 账号、本机工具 token、ego 浏览器里的平台会话。

### 3.1 Logto（owner sub）

**是什么**

- 登录应用用 Logto；`users.sub` 是 Logto 用户 ID。
- `user_roles` 决定谁是 `owner` / `admin`。
- 运营循环用 `OPS_OWNER_SUB` 启动，要求这个 sub 是 `users` 表里 active 的 owner / admin，否则拒绝启动，不写假审计。
- `ADMIN_SUBS` 只是在「库里没有 active owner」时作为引导白名单。

**怎么判断有效**

- 浏览器能登录，侧栏显示账号与「系统」。
- `npm run doctor` 的「数据 → 运营主人 sub」为通过。
- `data/ops/status.json` 里有 `ownerSub`，且运营循环心跳新鲜。

**怎么恢复**

- 忘记密码：进 Logto 控制台（3002）重置，或让账号本人走登录页找回。这一步需要人。
- 账号存在但没角色：`npm run admin:grant -- <sub>`（只做加法，不删数据）。
- 账号不存在：先用该账号登录一次应用，让 `users` 行建立，再 `npm run admin:grant -- <sub>`。
- 换了新机器但沿用了旧库：sub 通常不变；若重建了 Logto，sub 会变，需要重新登录并用新 sub 执行 `admin:grant`，同时更新 `.env.local` 的 `OPS_OWNER_SUB`。

### 3.2 闲鱼本机工具（9000）

**是什么**

- 真实上架、订单同步、商品列表都走本机工具，不走闲管家官方接口。
- 登录态优先读 `data/xianyu-auth.json`（access + refresh），文件不存在才用 `XIANYU_BRIDGE_TOKEN`。
- refresh 失败时，若 `.env.local` 配了 `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD`，会用密码自动换新 token；失败后 5 分钟内不重复尝试。

**怎么判断有效**

- `npm run doctor` 的「功能 → 闲鱼 /api/v1/items」能读到真实商品数。
- `/admin/media` 的「登录状态」里闲鱼一项为已登录。
- `/admin/delivery` 的订单同步不是持续的未授权错误。

**怎么恢复**

- 先确认 9000 在跑、`.env.local` 的地址正确。
- 有密码配置时：`npm run xianyu:auth`。
- 需要把新 token 写进 ego 里的工具页面：`npm run xianyu:page-login`。
- 工具要求扫码 / 验证码时：人打开工具页面扫码登录，再跑上面两条命令之一。
- 不要把 token、密码写进文档、日志、截图或提交记录。

### 3.3 ego 浏览器（小红书 / 抖音 / 公众号 / 视频号）

**是什么**

- 发布、登录检测、评论采集、指标采集、公众号页面填写、DeepSeek 用量页读取，都在本机 ego lite 的 `media-publish` Space 里，用真实浏览器登录态。
- 平台库不存 Cookie / 会话 / 密码；换机器必须重新登录。

**怎么判断有效**

- `/admin/media` 的「登录状态」逐项显示：小红书、抖音、公众号、视频号（未接入的显示未知或 missing）。
- `npm run doctor` 只证明 ego 程序在，不证明平台已登录。
- 真实发布前会做预检；明确未登录的平台会被跳过并提醒，未知不拦截。

**怎么恢复**

1. 确认 `npm run doctor` 的「环境 → ego lite」通过。
2. 跑：
   ```bash
   npm run media:login
   ```
   它会在 ego 窗口打开小红书创作页与公众号后台；人在窗口里扫码 / 输密码。
3. 抖音：第一次发布时桥接会打开登录页；也可以先在 ego 里打开创作者中心登录。扫码这一步必须人做。
4. 公众号：页面填写可以自动，**最后「发表」永远由人点**；发表后到 `/admin/media` 点「登记已发布」填稳定链接。
5. 登录状态页点「立即刷新」重新探活；页面有冷却时间，等一会儿再点。

### 3.4 DeepSeek 平台

**是什么**

- 余额：用现有 DeepSeek Key 调官方接口，不依赖浏览器。
- 逐日用量：桥接只读打开 `platform.deepseek.com/usage`，依赖 ego 里的 DeepSeek 登录态。
- 费用汇总接口是 `GET /api/admin/costs/summary`，页面在 `/admin/delivery` 的「模型成本 / 花费」。

**怎么判断有效**

- `npm run doctor` 的「功能 → DeepSeek 费用汇总」有近期快照，显示余额。
- `/admin/delivery` 能看到最后更新时间与来源。
- `data/ops/status.json` 的 `modelCost.login` 为 `ok`。

**怎么恢复**

- 余额失败：检查「系统 → 大模型」里的 Key 与地址，或 `.env.local` 的 `OPENAI_API_KEY` / `OPENAI_API_BASE`。
- 用量页失败：在 ego 里打开 `https://platform.deepseek.com/usage` 登录一次；账号密码 / 扫码由人完成。
- 只读采集失败会记 `skipped` 与原因，不会伪造数字；余额部分仍可单独成功。

---

## §4 故障手册（症状 → 原因 → 修复）

### 4.1 dev 编译 worker 崩溃（日常运行请用生产模式）

**症状**

- `/workspace` 反复 307 / 500；`data/ops/dev.log` 出现：
  `Error: Jest worker encountered 2 child process exceptions, exceeding retry limit`
  以及 `type: 'WorkerError'`。
- `/api/health` 却还是 200，容易误判「服务正常」。

**原因**

Next dev 的渲染 worker 子进程崩了。常见触发是页面代码查询了当前数据库没有的表 / 列（迁移落后，见 §4.2），也可能是原生模块、Node 版本或内存问题。worker 重试两次后放弃，后续请求继续 500。2026-12-14 生产事故即为此类：dev 进程运行 1~2 小时后反复崩溃，切到 `next build` + `next start` 后稳定。

**修复**

1. 日常运行改用生产模式：`npm run bootstrap`（或 `npm run build` 后 `npm run start`）。开发模式只用于改代码。
2. 在日志里往上找第一条 `页面渲染失败`，看是不是 `no such table` / `no such column`。是 → 先按 §4.2 处理。
3. 不是迁移问题：停掉 dev（Ctrl+C），只删 `.next` 缓存，再用生产模式重建。不要删 `data/` 或 `node_modules`。
4. 仍然复现：核对 Node 版本（§2.1）与 better-sqlite3（§4.7）。

### 4.2 迁移落后于正在运行的应用

**症状**

- 页面报 `SqliteError: no such table: structure_samples` 或 `no such column: structure_template_ids`。
- `/admin/media` 打不开或渲染 worker 崩溃（§4.1）。
- `npm run doctor` 显示「已应用 x / y 条，落后 N 条」。

**原因**

代码里已经有新迁移，但当前数据库还没应用。应用（dev 或 next start）在启动时已经建过数据库单例；新迁移文件是在它运行期间加进来的，这个进程不会自动重新迁移。也可能是另一个旧进程 / 脚本先打开了数据库。

**修复**

1. 停掉所有会碰数据库的进程：应用、运营循环、看门狗、临时脚本。确保只有一个写者。
2. 重新启动应用或运营循环，让 `openDatabase` 执行迁移；迁移前会自动备份 `data/app.db.bak-*`。
3. 再跑 `npm run doctor` 确认「迁移版本」到最新。
4. 迁移失败：不要手改表；用最近的 `.bak` 恢复，再查失败原因。
5. 预防：拉到带新迁移的代码后，重启应用、桥接、运营循环，不要只热更新页面。

### 4.3 localhost 与 127.0.0.1 的 Logto cookie

**症状**

- 登录跳回后仍是未登录，或反复跳登录页。
- 从 `127.0.0.1:3000` 打开时，`localhost:3000` 登录过的会话不见了。
- dev 控制台出现：`Blocked cross-origin request to Next.js dev resource ... from "127.0.0.1"`。

**原因**

Cookie 按主机名隔离。`localhost` 与 `127.0.0.1` 是两个不同主机，一个上面设置的会话 Cookie 不会发给另一个。Logto 的 Redirect URI 也要求与登记值逐字一致。

**修复**

1. 统一用 `http://localhost:3000` 打开应用，与 `APP_URL` 保持一致。
2. Logto 控制台登记的回调地址必须是 `http://localhost:3000/api/logto/sign-in-callback`。
3. 如果确实要改用 `127.0.0.1`：把 `APP_URL` 与 Logto Redirect URI 一起改成 `http://127.0.0.1:3000/...`，清掉旧 Cookie 后重新登录。
4. dev 的 `allowedDevOrigins` 字体告警只是开发资源的跨源限制，不是登录失败的根因；统一主机名后自然消失。

### 4.4 闲鱼 token 失效

**症状**

- `/admin/delivery` 订单同步持续未授权；`/admin/media` 登录状态里闲鱼未登录。
- `npm run doctor` 的「功能 → 闲鱼 /api/v1/items」失败：token 过期 / 未被接受。
- 工具日志返回 `401` 或 `Not authenticated`。

**原因**

access token 过期；refresh token 也过期或被吊销；工具重启后换了签发密钥；账号密码改了；`data/xianyu-auth.json` 被旧文件覆盖。

**修复**

1. 确认 9000 在跑、`XIANYU_BRIDGE_BASE_URL` 正确。
2. 配了 `XIANYU_ADMIN_USERNAME` / `XIANYU_ADMIN_PASSWORD` 时，运行中的应用会自动重登（5 分钟冷却）；也可以手动：
   ```bash
   npm run xianyu:auth
   ```
3. 需要在 ego 工具页面恢复登录：
   ```bash
   npm run xianyu:page-login
   ```
4. 工具要求扫码 / 验证码：人进工具页面完成，再跑上面的命令。
5. 最后用 `npm run doctor` 确认能读到真实商品数。不要手改 token 文件，不要把 token 贴进聊天或文档。

### 4.5 公众号 robots 限制

**症状**

- `/admin/capture` 里公众号关键词抓取永远是 `skipped` / `failed`。
- 抓取结果出现 18KB 左右的「环境异常 / 完成验证」页面。
- 每天运行记录固定有一条公众号跳过原因。

**原因**

`mp.weixin.qq.com/robots.txt` 是 `Allow: /$` + `Disallow: /`，不允许自动抓正文；公众号也没有公开搜索接口。用标明用途的抓取 UA 会收到验证页。按项目规则不伪装浏览器 UA、不绕验证码。

**修复**

- 不做自动搜索、不做每日抓取，这是设计，不是 bug。
- 单篇文章：在 `/admin/capture` 粘贴链接，由本机桥接在 ego 里按真实登录态打开，读标题 / 作者 / 时间 / 正文，标注 `via=ego`。
- 发布：桥接只填标题、正文、封面、合集，停在「发表」前；人点发表，再回 `/admin/media` 登记稳定链接。

### 4.6 端口占用

**症状**

- 服务启动后立刻退出；日志有 `EADDRINUSE`。
- `npm run doctor` 某个服务失败或异常；或页面连到旧版本代码。
- 启了两个 dev / 两个桥接 / 两个运营循环。

**原因**

旧进程没退干净；`dev` 与 `start` 同时跑；Docker 服务映射了同一个宿主端口；验收脚本残留。

**修复**

1. 先看谁在跑：
   ```bash
   powershell -ExecutionPolicy Bypass -File scripts/autostart.ps1 -Check
   ```
2. 需要定位 PID 时（Windows）：
   ```bash
   netstat -ano | findstr :3000
   ```
   确认是本项目的进程后再结束；不确定的进程不要杀。
3. 不要为了绕端口占用随便改端口；改了要同步 `.env.local`、桥接、页面与 Logto 回调。优先清理旧进程。
4. 2000 / 3001 / 9380 等端口不要被其他项目占用；Logto 控制台是 3002。

### 4.7 原生模块不可编译

**症状**

- `npm install` 或 `npm run doctor` 报：
  `Could not locate the bindings file`、`node-gyp`、`MSB`、`gyp ERR`。
- `better-sqlite3` 不能 require，应用一启动就崩。

**原因**

当前 Node 版本 / 架构没有可用的预编译二进制；Windows 缺 C++ 构建工具或 Python；`node_modules` 从不同操作系统 / 不同 Node 大版本直接拷过来。

**修复**

1. 统一用 Node 20.9+ 的 64 位版本；不要混用 32 位 Node。本机实测 Node 24.19 + `better-sqlite3` 13.0.3 可用。
2. 优先带 `--ignore-scripts` 重装依赖，让 `better-sqlite3` 使用包内 `prebuilds/win32-x64.node`，不要触发 node-gyp：
   ```bash
   npm install --ignore-scripts
   ```
3. 确认原生模块能加载：
   ```bash
   node -e "require('better-sqlite3'); console.log('ok')"
   ```
4. **不要执行 `npm rebuild better-sqlite3`。** 本机没有 Visual Studio C++ 工具链，重建只会走 node-gyp 并失败。
5. 只有确认包内预编译二进制与当前 Node / 架构不匹配时，才考虑安装 Visual Studio Build Tools（含「使用 C++ 的桌面开发」）和 Python 3 后编译；这属于最后手段。
6. **不要删 `data/`。** 只有在 `node_modules` 确实损坏、且已确认可以重装时，才把它改名放到一边再 `npm install --ignore-scripts`；不要直接清空。

### 4.8 可选工具缺失（ffmpeg / edge-tts / ego / cua-driver）

**症状**

- `npm run doctor` 出现「可选工具」警告。
- 视频工位「生成成片」失败；或配音回退成系统 SAPI。
- 发布 / 登录检测报找不到 ego。

**原因**

工具没装、不在 PATH、或配置的路径不对。

**修复**

- `ffmpeg`：装好并加入 PATH，`ffmpeg -version` 能输出。
- `edge-tts`：按 edge-tts 官方说明安装（Python 包），`edge-tts --version` 能输出；缺失时视频仍可用 SAPI 回退。
- `ego lite`：安装后在 `.env.local` 写 `EGO_BROWSER_BIN=<ego-browser.exe 完整路径>`，或确保 `ego-browser` 在 PATH。
- `cua-driver`：可选。doctor 先查 `PATH`；找不到时按已知安装路径探测：`%LOCALAPPDATA%\Programs\Cua\cua-driver\bin\cua-driver.exe`、`%LOCALAPPDATA%\Programs\cua-driver\bin`、`%USERPROFILE%\.local\bin`、`%USERPROFILE%\.cargo\bin`、`%ProgramFiles%\Cua\cua-driver\bin`（macOS / Linux 还会查 `/usr/local/bin`、`/opt/homebrew/bin`、`~/.local/bin`）。找到后输出版本与完整路径，所以**不加 PATH 也能被识别**。
- `cua-driver MCP`：doctor 只读执行 `claude mcp list`。出现 `cua-driver ... Connected` 为通过；未注册或连接失败只给警告；没装 claude CLI 给跳过。这一项不影响 cua-driver 可用性判定，也不改变退出码。

### 4.9 运营循环 / 看门狗没在跑

**症状**

- `npm run doctor` 的「服务 → 运营循环 / 看门狗」警告。
- `/admin/media` 显示离线；`data/ops/status.json` 的 `lastTickAt` 很旧。
- 到点没有自动发布、没有采集、没有提醒。

**原因**

开机后没拉起；登录自启没装或路径变了；运营循环因 owner sub 无效、数据库被锁、端口冲突退出；看门狗单独被杀。旧版 Startup `.cmd` 没有日志与重试，脚本在 LightRAG 等可选依赖处报错时会整段中止，三条服务一个都起不来。

**修复**

> 主人暂停平台自动化时（`npm run ops:pause -- --status` 的 `global.active=true`）只做诊断，不执行下面第 4 / 5 / 7 步的启动或安装；先确认主人已同意恢复的范围。暂停期间可以看日志、跑 `-CheckOnly`，但不要拉起 bridge / ops-loop / watchdog。

1. 先看日志：
   `data/ops/autostart.log`（自恢复脚本的每次运行与自检结果）、`data/ops/loop.err.log`、`data/ops/loop.out.log`、`data/ops/watchdog.err.log`。
2. owner sub 错误 → §3.1。
3. 数据库 locked → 停掉重复进程，只留一个应用与一个循环。
4. 手动前台跑一次看完整错误：
   ```bash
   npm run ops:loop
   ```
5. 恢复（幂等，已在跑的不会重复启动）：
   ```bash
   npm run ops:autostart
   npm run ops:autostart:check
   ```
   需要全停再起时：
   ```bash
   npm run ops:autostart:stop
   npm run ops:autostart
   ```
6. 查登录任务：
   ```bash
   powershell -Command "Get-ScheduledTask -TaskName 'PAKP Ops Autostart' | Get-ScheduledTaskInfo"
   ```
   没有任务时是权限问题（需管理员一次），用 `scripts/install-autostart.ps1 -UseScheduledTask` 并同意 UAC；非管理员机器仍可由 Startup 的 `PAKP Ops Autostart.vbs` 兜底。
7. 换机器后重装自启：
   ```bash
   powershell -ExecutionPolicy Bypass -File scripts/install-autostart.ps1
   ```

### 4.10 bootstrap 在全新机器上失败

**症状**

- `npm run bootstrap` 在「前置检查」就报 FAIL：找不到 `node.exe` / `npm.cmd` / `git.exe`。
- 或在「Node 依赖」报缺少关键包，`npm ci` 退出非 0。
- 或 PowerShell 报「禁止运行脚本 / 无法加载文件」。

**原因**

系统软件没装、PATH 没刷新；Node 低于 20.9；npm 安装时网络或代理失败；PowerShell 执行策略是 Restricted / AllSigned。

**修复**

1. 按 §0.1 装 Node 20+、Git、Docker Desktop、Python 3.12；装完重开一个终端，让 PATH 生效。
2. `node --version`、`npm --version`、`git --version` 必须都能输出。
3. 执行策略：
   ```powershell
   Get-ExecutionPolicy -Scope CurrentUser
   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   ```
   不想改策略时，始终用 `npm run bootstrap`（npm 脚本里已带 `-ExecutionPolicy Bypass`）。
4. `npm ci` 失败先看 `data/ops/npm-ci.log`；不要删 `data/`，不要删 `node_modules` 后反复重装。网络问题可先配置 npm 镜像或代理。必须带 `--ignore-scripts`：`better-sqlite3` 自带 `prebuilds/win32-x64.node`，跳过安装脚本就不会触发 node-gyp。
5. `better-sqlite3` 不能 require：先确认安装命令带了 `--ignore-scripts`，再按 §4.7；本机不能编译原生模块，优先用包内预编译二进制。

### 4.11 GBK 控制台导致 LightRAG / embedding 崩

**症状**

- LightRAG 或 embedding 启动后立刻退出。
- `data/ops/lightrag.err.log` / `embedding.err.log` 出现 `UnicodeEncodeError: 'gbk' codec can't encode character`，常见于启动横幅里的 emoji。
- 在中文 Windows 控制台手动前台运行时更容易复现。

**原因**

Python 的 stdout / stderr 被重定向到文件或管道时，默认按系统代码页（GBK）编码；emoji 或非 GBK 字符无法编码，进程直接退出。这不是 LightRAG 业务逻辑问题。

**修复**

1. `infra/lightrag/start.ps1` 已经设置：
   ```powershell
   $env:PYTHONUTF8 = "1"
   $env:PYTHONIOENCODING = "utf-8"
   ```
   用脚本启动，不要绕过它直接裸跑 `lightrag-server.exe`。
2. 手动前台排查时先设同一组环境变量，再启动。
3. `embedding_server.py` 也走同一组变量；`npm run bootstrap` 在拉起整个链路前已设置。
4. 仍然失败时看日志第一条 traceback，按 §4.8 检查 Python 版本与依赖，不要把编码错误当成模型问题。

### 4.12 Docker 引擎没起来 / 找不到 Docker Desktop

**症状**

- bootstrap 报「Docker 引擎未就绪」或「未找到 Docker Desktop.exe」。
- `docker info` 报 `error during connect` / `Cannot connect to the Docker daemon`。
- Logto(3001) / RAGFlow(9380) 没起来，但应用本身能开。

**原因**

Docker Desktop 没安装、装在了非默认路径、没启动、WSL2 后端没就绪，或当前用户没有权限。

**修复**

1. 安装/启动 Docker Desktop：<https://www.docker.com/products/docker-desktop/>；等托盘图标显示引擎运行。
2. `docker info --format '{{.ServerVersion}}'` 能输出版本才算就绪。
3. 非默认安装路径时，bootstrap 会探测 `%ProgramFiles%\Docker\Docker`、`%LOCALAPPDATA%\Programs\DockerDesktop` 和注册表；也可以手动先启动 Docker Desktop，再跑 `npm run bootstrap`。
4. Docker 不可用时系统按降级契约继续：RAGFlow / Logto 相关功能不可用，工作台、SQLite、人工流程不受影响。
5. **不要用 `docker compose down -v` 清场。** `-v` 会删命名卷，RAGFlow / Logto 的数据一起没；需要重试就再跑一次 `up -d`。

### 4.13 生产构建失败（bootstrap 报「生产构建 FAIL」）

**症状**

- bootstrap 在「生产构建」行报 FAIL，退出码 1，没有启动新的应用进程。
- `data/ops/next-build.log` 末尾有 TypeScript、ESLint、模块解析或内存错误。

**原因**

源码有类型 / 导入错误，依赖不完整，或构建时内存不足。构建失败时 bootstrap 不会执行 `next start`，也不会停掉已经在运行的服务。

**修复**

1. 看 `data/ops/next-build.log` 最后 30 行，先修第一条真实错误。
2. 手动复跑：`npm run build`，确认退出码 0。
3. 再跑 `npm run bootstrap`；源码已变，会自动重新构建。
4. 只有确认 `.next/BUILD_ID` 存在且产物可用时，才用 `-SkipBuild` 跳过构建；没有产物的 `-SkipBuild` 会直接失败，不会启动空服务。
5. 不要在构建失败后杀正在跑的应用；旧进程仍可继续服务，修好源码后由下一次 bootstrap 或人工重启切换。

---

## §5 铁律

违反任意一条，都可能造成不可恢复的数据或账号损失。

1. **不删数据。** `data/app.db`、`data/app.db.bak-*`、`data/uploads/`、`data/exports/`、`data/agent-output/`、`data/ops/` 都不删。
2. **不 `docker compose down -v`。** `-v` 会删命名卷，RAGFlow / Logto 的数据一起没。
3. **不清 `node_modules`。** 用 `npm install` / `npm rebuild`；确需重装时先改名备份，不直接删。
4. **不 push。** 未经主人明确同意，不推远程仓库；本项目的默认工作方式是提交到本地 `master`。
5. **不回滚迁移。** 迁移只能向前；数据库比代码新时更新代码，不动数据库。
6. **公众号永远人工点「发表」。** 桥接最多填到按钮前；不伪造发布成功，不写假 URL。
7. **密钥只在本机。** `.env.local`、`data/xianyu-auth.json`、浏览器 Cookie 不入仓库、文档、日志、测试、截图。
8. **平台库不存账号密码。** 平台登录态只留在 ego 本机；`.env.local` 的账号密码只用于本机自动重登。
9. **不绕风控。** 不伪装 UA、不破解验证码、不登录他人账号、不批量轰炸、不搬运他人内容。
10. **不把 `skipped` 写成成功。** 缺配置、未登录、页面改版都如实记录原因。
11. **一次只让一个进程迁移数据库。** 迁移前自动备份，迁移后跑 `npm run doctor`。
12. **不开始阶段 6。** 阶段 0–5 已结束；后续工作以 `docs/20_FOLLOWUP_BLUEPRINT.md` 与 `plan.md` 为准。
13. **平台自动化默认关闭。** 任何会代替主人在第三方平台账号上执行动作的功能，默认关闭；上线前必须经主人书面同意，并在文档登记。详见 `docs/INCIDENTS.md` 第一条与 ADR-125。
14. **对外动作默认人工确认。** 发布、评论、登录、抓取默认人工触发或人工确认；自动化只做本地整理、素材准备、人工一键确认后的单次执行。对应范围暂停时，不要用任何脚本绕过它去连平台。
15. **风控优先于人效。** 频率、间隔、账号健康这类平台风控判断优先于效率；宁可少做、晚做，也不赌账号。恢复自动化只走 `npm run ops:pause -- --off --scope <范围>`（恢复闲鱼另需主人明确同意），并先人工小流量验证。

---

## §6 给下一个 AI 的 11 条最短指令

1. **先跑 `npm run doctor`。** 失败项按 §7 找到手册章节；警告项先判断会不会影响当前任务。
2. **按顺序读四份文件**：`AGENTS.md` → `goal.md` → `plan.md` → `skills/ai-native-philosophy/SKILL.md`。再按需读 `docs/20_FOLLOWUP_BLUEPRINT.md`。
3. **动手前先分流**：【轻量】只写目标 / 改动 / 验证三行；【标准/复杂】走架构师 / 构建者 / 审查者 / 记录者四角色。
4. **状态只看三处**：已完成进度在 `plan.md` 的「后续工作」；没做完的在 `docs/22_TODO.md`；为什么这么做在 `docs/03_DECISIONS.md`。
5. **不改首页入口与核心链路。** 不删数据、不改评分规则、不改已有 API 契约；与原有行为不一致必须先升维报告并等确认。
6. **改动后按这个顺序验证**：
   `npm run typecheck` → `npm run lint` → `node node_modules/vitest/vitest.mjs run --maxWorkers=2` → `npm run build`；涉及样式再跑 `npm run check:theme` / `npm run check:contrast`。
7. **真实服务行为以 doctor + 页面实测为准。** 单测通过不等于平台已登录、发布已成功；`skipped`、`manual`、`unknown` 都不是成功。
8. **迁移到新机器时**先读 §2，备份 `data/` 与 `.env.local`，按 §2.4 顺序启动，再跑 §2.5 逐项验证。
9. **任务记录写三处**：变更写 `docs/05_CHANGELOG.md`；新决定写 `docs/03_DECISIONS.md` 的 ADR；进度写 `plan.md` 的「后续工作」。反复踩的坑写 `solutions.md`。
10. **卡住时不要硬改细节。** 同一处改 ≥3 次、两个方案互掐、规则越加越乱，按 `AGENTS.md` 的【卡点】格式输出升维报告。
11. **动平台前先看事故记录。** 先读 `docs/INCIDENTS.md` 与 `npm run ops:pause -- --status`；对应范围暂停时不要恢复媒体桥 / 运营循环的平台动作，也不要用别的脚本绕过。闲鱼范围默认永久暂停，恢复必须主人明确同意。

---

## §7 doctor 检查项与手册对照

| doctor 检查项 | 结果含义 | 手册章节 |
|---------------|----------|----------|
| 环境 → 系统与 Node | Node 低于 20.9 为失败 | §2.1 |
| 环境 → 依赖已安装 | 缺关键包为失败 | §2.1 |
| 环境 → better-sqlite3 | 原生模块不能 require 为失败 | §4.7 |
| 环境 → ffmpeg | 缺失为警告 | §4.8 |
| 环境 → edge-tts | 缺失为警告 | §4.8 |
| 环境 → ego lite | 缺失为失败（发布与采集不可用） | §3.3、§4.8 |
| 环境 → cua-driver | PATH 与已知安装路径都找不到为跳过（可选） | §4.8 |
| 环境 → cua-driver MCP | 未注册 / 连接失败为警告，claude CLI 缺失为跳过；不影响 cua-driver 可用性 | §4.8 |
| 配置 → `.env.local` | 缺失为失败 | §2.2 |
| 配置 → AUTH_MODE | 非 mock / logto 为失败 | §2.2 |
| 配置 → 必需键 | 只查存在性；缺键为失败 | §2.2 |
| 配置 → 管理员引导键 | 空值警告（新库首次需要） | §3.1 |
| 配置 → 外部服务键 | 未配置为警告，按降级契约继续 | §2.2 |
| 配置 → 回环地址一致 | localhost / 127.0.0.1 混用为警告 | §4.3 |
| 配置 → `.env.example` | 缺必需键名为警告；文件不存在会按模板创建 | §2.2 |
| 数据 → 数据库文件 | 缺失为失败 | §2.3 |
| 数据 → 迁移版本 | 落后或超前为警告 | §4.2 |
| 数据 → 运营主人 sub | 不存在、停用、无角色为警告 | §3.1 |
| 服务 → 应用 3000 | 未监听或健康接口异常为失败 | §2.4、§4.6 |
| 服务 → 媒体桥 9400 | 未起为警告；token 不符为失败 | §2.4、§2.2 |
| 服务 → 闲鱼工具 9000 | 未起为警告 | §2.4、§3.2 |
| 服务 → RAGFlow 9380 | 未起为警告（内容链路降级） | §2.4 |
| 服务 → LightRAG 9621 | 未起为警告（图谱降级） | §2.4 |
| 服务 → embedding 9381 | 未起为警告（向量化降级） | §2.4 |
| 服务 → Logto | `AUTH_MODE=logto` 时不可达为失败 | §3.1 |
| 服务 → 运营循环 | 未运行或心跳超 30 分钟为警告 | §4.9 |
| 服务 → 看门狗 | 未运行或状态超 30 分钟为警告 | §4.9 |
| 服务 → 自启动机制 | 任务计划已注册、动作指向 `ops-autostart.ps1`、上次结果正常且本次开机有运行记录为通过；仅有 Startup 兜底、任务被禁用或结果异常为警告；没有任何自启为失败 | §2.4、§4.9 |
| 功能 → 闲鱼 `/api/v1/items` | 无登录态、token 过期 / 拒绝、读不到为失败；0 件为警告 | §3.2 |
| 功能 → DeepSeek 费用汇总 | 超过 24 小时、状态异常、无快照为警告 | §3.4 |

退出码：

- 有「失败」→ `1`。先修失败项，再继续。
- 只有「警告 / 跳过」→ `0`。对应功能降级，不影响启动。

---

## §8 换电脑时哪些东西不在仓库里

`git clone` 只拿到代码。下面这些**要么在主机的文件系统里、要么在 Docker 卷里、要么在平台账号里**，新机器不会自动出现。bootstrap 只能重建能重建的部分（依赖、venv、模板配置），不能替你搬数据或登录。

### 8.1 本机文件（按需复制，不要提交）

| 路径 | 是什么 | 不搬的后果 |
|------|--------|------------|
| `.env.local` | 真实密钥、token、owner sub、桥接 token | 应用能启动，但模型、桥接、管理员引导会缺 |
| `data/app.db`（以及可能的 `-wal` / `-shm`） | 全部业务数据 | 新库从零开始；旧资产、订单、运营记录都没有 |
| `data/app.db.bak-*` | 迁移前自动备份 | 出事时没有回滚点 |
| `data/ops/` | 运营心跳、告警、发布登记、日志 | 运营状态与排障记录丢失 |
| `data/xianyu-auth.json` | 闲鱼登录态（本机机密） | 需要重新登录；不要提交 |
| `data/uploads/`、`data/exports/`、`data/agent-output/` | 附件、成片、生成物 | 页面里的文件链接失效 |
| `infra/lightrag/.venv/` | Python 虚拟环境 | bootstrap 会重建；重建更干净，建议不搬 |
| `infra/lightrag/models/` | 本地 embedding 模型 | bootstrap 会尝试下载；也可手动搬 |
| `infra/lightrag/data/` | 图谱存储 | 图谱要从头构建 |
| `infra/lightrag/.env` | 本机 LightRAG 配置 | bootstrap 会从 `.env.example` 复制，但真实 key 要重填 |
| `infra/logto/.env`、`infra/ragflow/.env` | Docker 数据库密码等 | bootstrap 会复制模板；已有数据卷时密码必须与旧值一致 |
| `node_modules/` | 依赖 | bootstrap 会 `npm ci`；不要从不同 Node 大版本直接搬 |
| `.next/` | 生产构建产物 | 不要搬；bootstrap 会在新机器重新 `next build`，旧产物可能含旧路径与旧源码 |

复制运行中的 SQLite 时，先停应用、桥接、运营循环、看门狗，再连同 `-wal` / `-shm` 一起复制；或者用 `VACUUM INTO` / 应用自己的迁移备份。一次只让一个进程迁移数据库。

### 8.2 Docker 命名卷

RAGFlow / Logto 的数据在 Docker 命名卷里，不在项目目录：

- `logto-postgres-data`（Logto 用户与配置）
- `ragflow` 项目下的 `mysql_data`、`minio_data`、`redis_data`、`esdata01`、`ragflow-logs`

换机器二选一：

1. 用 Docker 卷备份 / 恢复工具把卷搬到新机器；
2. 或者按 `infra/logto/README.md`、`infra/ragflow/README.md` 重新初始化，再重新上传内容 / 重新配置 Logto。

**永远不要用 `docker compose down -v` 清卷。**

### 8.3 账号与登录态（只能主人做）

| 东西 | 在哪 | 换机器后 |
|------|------|----------|
| Logto 账号密码 / owner sub | Logto 控制台(3002) + `users` 表 | 沿用旧库通常 sub 不变；重建 Logto 会变，需要重新登录并更新 `OPS_OWNER_SUB`、必要时 `npm run admin:grant -- <sub>` |
| 小红书 / 抖音 / 公众号 / 视频号登录态 | ego lite 的 `media-publish` Space | 必须重新扫码 / 输密码；平台库不存 Cookie |
| DeepSeek 登录态 | ego 浏览器里的 `platform.deepseek.com/usage` | 用量页采集要重新登录；余额接口用 API Key，不依赖浏览器 |
| DeepSeek / OpenAI 兼容 API Key | `.env.local` 或「系统 → 大模型」 | 主人提供；余额与额度也由主人负责 |
| 抖音开放平台 / X / 公众号官方接口密钥 | `.env.local` | 主人提供；缺失时对应采集记 `skipped`，系统不崩 |
| 闲鱼 token / 账号 | `data/xianyu-auth.json` + `.env.local` | **闲鱼默认永久停用**；恢复必须主人明确同意，先看 `docs/INCIDENTS.md` 与 `npm run ops:pause -- --status` |

### 8.4 换机器后的最短顺序

1. 装 §0.1 的四样系统软件。
2. `git clone` → `npm run bootstrap`。
3. 按需复制 `.env.local`、`data/`、`infra/lightrag/models/`、Docker 卷。
4. 填主人自己的密钥；用 Logto 时完成登录与 owner 引导。
5. `npm run doctor` → `npm run bootstrap:check` → 打开页面 → 跑 §2.5 的验证清单。
6. 需要发布时再装 ego、扫码登录；公众号仍然人工点「发表」。

---

## §9 本机绝对路径与历史文档

这份仓库里还留着一些**历史记录**中的旧机器路径，例如 `D:\projects\Personal Asset & Knowledge PlatformV2`、`C:\Users\<用户名>`。它们出现在 `docs/03_DECISIONS.md`、`docs/05_CHANGELOG.md`、`docs/08_RUN_LOG.md`、`docs/11_LEGACY_UI_AUDIT.md`、`docs/reviews/`、`docs/screenshots/` 等审计 / 实录文件里。

处理原则：

- **操作脚本与当前手册不依赖固定盘符。** `scripts/bootstrap.ps1`、`scripts/ops-autostart.ps1`、`scripts/install-autostart.ps1`、`infra/lightrag/start.ps1` 都从脚本自身位置推导仓库根目录。
- **历史文档不改写。** 它们是当时机器上的实录，改掉会失去审计价值；读到时按「历史值」理解，不要当成当前路径。
- **可能仍需本机路径的配置**：`EGO_BROWSER_BIN`、`DATABASE_PATH`、`infra/lightrag/.env` 的模型 / 存储路径。这些应写在 `.env.local` 或 `infra/*/.env`，不要写进仓库。
- `docs/evaluation/calibration-latest.json`、`docs/screenshots/*.json` 里的旧路径是生成产物；需要复现时用当时的环境，或重新生成。
- 如果发现**当前可执行脚本**里还有写死的个人路径，优先改成相对仓库根目录或环境变量；不能改的，在本节补一行说明。
