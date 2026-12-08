# 问题与方案

反复遇到、以后还可能再踩的坑记在这里。一眼能懂的笔误不记。

## 热搜不要走网页内部接口（2026-12-04）

- 现象：社区文档里的 B 站、抖音热搜地址能返回 JSON，看起来像公开接口。
- 根因：那是网站自己用的内部接口，不是开放平台文档。抖音热点词对移动/网站应用的新申请也已收紧。
- 方案：只调官方文档里的接口，密钥放环境变量。失败就记下原因。不要改去爬页面，也不要塞个人 Cookie。这一轮合规入口是抖音开放平台热点词和 X 官方近期搜索。

## 清洗网址时不要把 URL 这个名字用掉（2026-12-04）

- 现象：合法的 `https://` 链接被报成「不是网址」。
- 根因：文件里用 `const URL = /.../` 盖住了全局的 `URL` 构造器，`new URL(...)` 抛错后被收成校验失败。
- 方案：正则改名，不要占用 `URL`。单测里放一条真实的 X 状态链接。

## 闲管家没有无物流的自动发货接口（2026-12-05）

- 现象：想给虚拟知识包找「付款后自动发货」的官方接口，只找到 `order/ship`（要快递单号）。
- 根因：闲管家开放平台只覆盖物流发货；虚拟商品的自动发货依赖管家侧的自动发货配置或虚拟货源，不在 API 里。
- 方案：上架走官方 `product/create` + `product/publish`；交付用系统生成的稳定下载链接，一次性填进管家自动发货消息。不要调用 `order/ship` 假装发货，也不要发明接口。

## 闲管家没有沙箱，凭据必须绑定真实店铺（2026-12-05）

- 现象：想先找测试账号把上架跑通，再换正式凭据。
- 根因：闲管家官方说明没有沙箱环境，也不提供测试账号；`app_id` / `app_secret` 只能在注册、绑定闲鱼店铺并开通可用套餐后，从开放平台应用里生成。个人卖家可以接入，但绑定和开通都要真实账号操作。
- 方案：不要找公共测试账号，也不要用 Cookie 登录。先由账号本人在闲管家完成注册与店铺绑定，拿到 `app_id` / `app_secret`；`mch_id` / `mch_secret` 由自研方自己生成。缺任何一项，系统只记 `skipped`，不发请求。

## 新增迁移后 migration 计数测试会红（2026-12-05）

- 现象：加了 `0020`–`0022` 后，`tests/server/import-migration.test.ts` 三条用例报 `expected 23 to be 19`。
- 根因：用例把当前 journal 条数写死成 19，注释也停在「0000–0018」。
- 方案：每次新增迁移，同步改这个文件里的条数与注释；不要改成「读取 journal 自动算」，那会让迁移链缺失也照样通过。

## 闲管家绑定店铺不等于拿到密钥（2026-12-05）

- 现象：店铺绑定成功，但「开放平台 → 应用 → 我有自研系统」点「下一步」后弹套餐订购；没订购时应用创建不完成，拿不到 `app_id` / `app_secret`。
- 根因：开放平台接口只对已订购套餐的店铺开放。页面提供 7 天免费试用，以及 ERP专业版 ¥118/年、铂金版 ¥198/年、高级版 ¥138/年。
- 方案：不要绕过订购去猜接口，也不要代用户付款或点自动续费。用户不订购时，上架继续记 `skipped`。免费试用也会生成订购关系，要用户明确同意。

## 闲鱼授权的回调页是空白页（2026-12-05）

- 现象：闲鱼授权完成后，`goofish.pro/xym/taobao/auth.html?...` 是空白页，看起来像失败。
- 根因：回调页通过 `postMessage` 通知打开它的店铺页，自己不留内容；回调 URL 里还带着 `access_token`。
- 方案：回「店铺管理」刷新，看到店铺名和闲鱼号就是绑定成功。不要把回调 URL 里的 `access_token` 存下来或拿去调接口。

## 重启后 Docker Desktop 不会被拉起（2026-12-06）

- 现象：机器重启后 `docker ps` 报 `npipe:////./pipe/dockerDesktopLinuxEngine` 不存在；`cmd /c start "Docker Desktop.exe"` 也起不来。
- 根因：这台机器没有装 Windows 服务（`sc query com.docker.service` 报未安装），且从非交互 shell 用 `start` 拉起不可靠。
- 方案：直接在安装目录运行 `Docker Desktop.exe`（后台方式），等 `docker info` 能返回版本号再起 compose；不要反复 `start`。

## Cloudflare 快速隧道 429 与地址漂移（2026-12-06）

- 现象：一天内多次新建 quick tunnel 后返回 `429 Tunnelstore request failed`；即使成功，进程重启地址就变。
- 根因：无账号的快速隧道有频率限制，且地址不固定。
- 方案：需要临时演示时等几分钟再试；正式售卖前换固定地址（命名隧道或自有域名），或改为把正文直接放进发货消息，不依赖外链。

## 发布成功后商品列表不会立刻出现（2026-12-06）

- 现象：发布接口返回成功、给了 item_id，但紧接着的商品同步只抓到 2 件旧商品，`命中目标商品=False`。
- 根因：新商品入库有延迟，同步在发布后 2 秒执行。
- 方案：等几分钟再调 `POST /api/v1/items/get-all-from-account` 重新同步，第二次就能抓到；不要因为第一次没出现就重复发布。

## 闲鱼网页端未登录看不到商品详情（2026-12-06）

- 现象：浏览器直接打开 `https://www.goofish.com/item?id=...` 只弹登录框和「网络不见了」。
- 根因：商品详情页现在要求登录。
- 方案：验证商品是否存在、标题与价格是否正确，用工具侧接口（`/api/v1/items/get-all-from-account`）或手机 App，不要靠匿名网页。

## 普通卖家的改价、下架、删除接口都无权限（2026-12-06）

- 现象：想把这件 ¥8 的商品改成 ¥1，`seller-detail` 返回「该账号未开通鱼小铺，无法编辑平台商品」；`batch-delete-xianyu` 和 `batch-offline` 都返回 `FAIL_BIZ_IDLE_USER_UNAUTHORIZED::无权限访问`。
- 根因：这些接口走的是鱼小铺卖家后台，普通卖家账号没有权限。工具对普通卖家只开了发布一条路。
- 方案：普通卖家要改价/下架只能走闲鱼 App 或网页版人工操作。工具里的 `DELETE /api/v1/items/delete` 只删本地记录、不删平台商品，别拿它当平台删除用。

## 重新发布踩到的三个坑（2026-12-06）

- **改了价格没换封面**：商品从 ¥8 改成 ¥1 后，封面图右下角还写着「¥8 起」，等于自己劝退买家。价格变了必须重画封面，别只改平台价格字段。
- **不带渠道类目发布必失败**：`POST /api/v1/external/publish/single` 只传 `platform_category_id` 会返回 `FAIL_BIZ_CHANNEL_CAT_ID_PATH_QUERY_ERROR::闲鱼渠道类目路径查询失败`。先调 `POST /api/v1/product-publish/category/recommend` 拿候选，把 `cat_id`、`channel_cat_id`、`channel_cat_name` 一起传。
- **普通卖家能擦亮，不能编辑**：`mtop.taobao.idle.item.polish` 对普通卖家可用（一天一次，重复擦亮返回 `FAIL_BIZ_ITEM_ERROR_POLISH_DUPLICATE` 当成功处理）；改价、下架、删除仍然无权限，只能删了重发。

## 网页版删除商品可行（2026-12-06）

- 平台接口没权限时，用容器里的 Playwright 带登录态打开 `https://www.goofish.com/item?id=<商品ID>`，页面上有「下架」「删除」按钮；点「删除」后弹出确认框，点「确定」，页面变成「糟糕！宝贝被删掉了」，删除成功。
- 注意：`docker exec` 传 `/tmp/xxx` 路径时，Git Bash 会把路径改成 Windows 路径；要加 `MSYS_NO_PATHCONV=1`，并且 `docker cp` 的源路径用 `cygpath -w` 转成 Windows 路径。

## 夸克网盘做发货链接：网页端只有悬停图标，没有文字按钮

- 夸克网盘文件列表的操作（下载/分享/移动/更多）是悬停才出现的一排**纯图标**，DOM 里没有 `分享` 这样的文字节点。用文字选择器 `text=分享` 会命中左侧菜单的「我的分享」而报歧义；正确做法是先 `page.hover()` 到行上，再按截图里图标的坐标 `mouse.click`。
- 上传多个文件走隐藏的 `#ListHeader-file` 输入框（`setInputFiles` 一次性传完），不要点「上传文件」按钮等文件选择器——按钮本身是两层嵌套的 `button`，role 选择器会命中 2 个元素。
- 上传进度提示的文案不稳定，等待时不要按「上传中」关键字的消失来判断完成，直接数文件行数或看 `已完成` 计数。
- 网页端创建分享的对话框只有三个开关：有效期 / 提取码 / 创建分享。选「永久有效」+「需要提取码」，创建成功后弹窗里有「复制链接及提取码」，文本形如 `链接：https://pan.quark.cn/s/<id> 提取码：<4位>`。
- 想验证分享对陌生人生效，别用已登录的浏览器（自己看自己的分享会跳过提取码，还显示「该链接为本人发出，不支持保存」）。用一个全新的 `--user-data-dir` 临时 profile 起 Chrome 无头截图，能看到「XXX 向你分享了1个文件」+ 提取码输入框，才算真的可用。
- 夸克文件管理页会偶发弹「账号涉嫌违规已被封禁，暂时无法使用该功能」，与分享功能是否可用无关——以游客页能否打开为准。

## ego-browser 桥接的启动与传参（2026-12-06）

- 现象：Windows 上 `spawn` 加 `shell: true` 调 `ego-browser nodejs -e "..."`，脚本里的引号和路径会被 cmd 改写，任务随机失败。
- 方案：`ego-browser.exe` 是真实可执行文件，直接 `spawn(bin, args, { shell: false })`；把要执行的脚本先写成 `data/ops/media-jobs/<jobId>.mjs` 文件，再 `import(file:///...)`，不要在命令行里塞整段代码。
- 一次性登录用 `npm run media:login`，它只在 `media-publish` 这个 TaskSpace 里打开小红书创作页与公众号后台。登录态留在本机浏览器；平台数据库不存 Cookie，所以换机要重新登录。
- 桥接用 `127.0.0.1:9400` + Bearer token。`MEDIA_BRIDGE_TOKEN` 只放 `.env.local`，不写仓库、不写文档；`/health` 不校验业务数据，可用来确认桥接活着。

## 公众号发布：没有 AppID/AppSecret 时不要假装成功（2026-12-06）

- 官方发布要先换 `access_token`，再传封面素材、建草稿、提交发布；缺 `WECHAT_MP_APPID` / `WECHAT_MP_APPSECRET` 时直接退回 `manual`，不要返回一个假 URL。
- `freepublish/submit` 成功只给 `publish_id`，不立刻给文章 URL；URL 要等发布完成后再查，别在响应里编一个。
- IP 白名单没配时，`access_token` 会返回 `40164`，看起来像密钥错。先查公众号后台的 IP 白名单，再怀疑密钥。

## 公众号编辑器页面填写（P0-1，2026-12-06）

- **ego-browser 的 `console.log` 写到 stderr，不在 stdout。** 桥接原来只解析 stdout，导致小红书 / 公众号脚本明明打印了 `MEDIA_RESULT:`，桥接仍报「ego lite 没有返回结果」。现在 `parseEgoResult` 合并 stdout + stderr 再找最后一条。用 `ego-browser nodejs -e "console.log(...)" > out 2> err` 可以验证。
- **标题和正文都是 ProseMirror，不是普通 input。** 页面里还有一个隐藏的 `textarea#title`（`visibility: hidden`，只做同步），直接填它没用。可见的是两个 `div.ProseMirror`：第 0 个是标题（`data-placeholder="请在这里输入标题"`），第 1 个是正文。标题用 `page.click` 聚焦后 `keyboard.insertText(title)`；正文用 `keyboard.paste({ text, html })` 才能保留标题、列表和段落。
- **正文用 `keyboard.paste` 时，`text` 必须是干净纯文本。** 公众号编辑器会从剪贴板的 `text/plain` 里识别 Markdown；传原始 Markdown 会弹出「检测到 Markdown 语法 / 替换格式」，点它正文会被清空。现在 `text` 走 `markdownToWechatPlainText`，`html` 走 `markdownToWechatHtml`。
- **封面入口要用真实鼠标点。** `page.click(".js_cover_btn_area")` 会被父层拦截；`evaluate(() => el.click())` 只打开一个空下拉或没反应。正确做法是 `el.scrollIntoView({block:"center"})` 拿到 `getBoundingClientRect()`，再 `page.mouse.click(centerX, centerY)`。之后点「从图片库选择」。
- **封面选择链路**：图片库 → 选缩略图（`.weui-desktop-img-picker__item`，选中后类名带 `selected`）→「下一步」→「编辑封面」弹窗点「确认」→ 等 `.js_cover_preview_new` 宽度 > 50 才算完成。上传新图用图片库里的最后一个 `input[type=file]`（`>> nth=-1`），传完等同名 `.weui-desktop-img-picker__img-title` 出现再选第一张。
- **图片列表不是一个元素。** `waitForSelector("css=.weui-desktop-img-picker__item", { state: "visible" })` 会因为匹配到 24 个而报 `ElementResolutionError`；改用 `waitForFunction(() => document.querySelectorAll(...).length > 0)`。
- **不要自动点「发表」。** 个人订阅号没有发布 API，本阶段只填到按钮前并返回 `manual`。发表后由人在 `/admin/media` 点「登记已发布」填 URL；`externalUrl: null` 是正常状态，不是失败。
- **手交控制后空间会变成 `agentDelegatedToUser`。** 下一次发布要先 `takeOverTaskSpace(spaceId)` 才能继续；如果上一次的编辑页还写着标题或正文，直接拒绝覆盖并再 `handOff()`，避免冲掉未发表的草稿。公众号页面填写、小红书发布和 `media:login` 都要走同一套空间解析，否则公众号填过一次后小红书 / 登录会直接报「无法恢复空间」。
- **Markdown 任务列表与空 span**：`- [ ]` 直接转 HTML 会把方括号原样带进公众号正文。公众号编辑器会保留有文字的内联 `span`，但会删掉没有文字的空 `span`；勾选框不要画成空盒子。2026-12-07 起列表和自查项一律按普通段落输出，`□` / `■` / `▪` 都不留。正文样式全部写成内联 style，class 会被过滤。现在统一走 `markdownToWechatHtml`。
- **改稿复用原编辑页**：公众号后台每新建一次文章就多一个草稿。重填同一篇时回到原来的 `appmsg_edit` 标签页，聚焦两个 `ProseMirror` 后分别 `Control+A` + `Backspace` 清空标题和正文，再 `keyboard.paste({ text: 纯文本, html })`；不要重新点「文章」新建，否则会留下多篇同名草稿。

## 公众号正文 Markdown 残留与「一按就没了」（P0-1，2026-12-07）

- **现象**：p6 正文里能看到 `##` / `**` / `- [ ]`，使用者点编辑器里的「替换格式」后正文清空，只剩「从这里开始写正文」。
- **根因**：ego 的 `keyboard.paste({ text, html })` 会把 `text` 作为剪贴板纯文本。传原始 Markdown 时，公众号编辑器检测到后显示 `.md-chip-wrap`（「检测到 Markdown 语法 / 替换格式」），点它会重写 / 清空 ProseMirror 正文。
- **方案**：新增 `markdownToWechatPlainText`，剪贴板的 `text` 改传去掉标题号、加粗号、列表号、复选框和方块字符的纯文本；粘贴后检查正文无残留、`.md-chip-wrap` 不可见，不合格直接返回失败。
- **验证**：p6 复填后正文 820 字与预期逐字一致，2 个小标题、0 个 h3、0 个方框、0 个引用框；点进正文敲字再退格，内容仍在，「发表」按钮仍可点。

## 公众号正文插图：图片库弹窗与本地上传（P0-1，2026-12-07）

- **点「图片 → 本地上传」打开的是图片库弹窗，不是系统文件选择框。** 点 `.jsInsertIcon.img` 后如果 `.js_img_from_local` 已可见就直接点；随后等 `.weui-desktop-dialog_img-picker input[type=file]` 出现，用 `setInputFiles` 往这个隐藏 input 塞文件。不要点 `.single_upload_btn_container`，它会被 `<label>` 拦截。
- **弹窗里有两个「确定」。** 一个隐藏的模板按钮（0×0、`visibility:hidden`）和一个可见按钮；用类选择器点容易点不中，对话框一直不关。先等可见按钮出现且不带 `disabled`，再取它的 `getBoundingClientRect()` 中心，用 `page.mouse.click(x, y)`。
- **选图状态和插图结果是两件事。** 上传后要等标题匹配的 `.weui-desktop-img-picker__item` 出现并选中；点确定后不要只等对话框消失，还要数正文 `img`（排除 `ProseMirror-separator`）是否比之前多 1。
- **正文按块拆，图片插在光标处。** 用 `splitWechatImageBlocks` 把正文拆成文本段和图片段，文本段粘贴后 `Control+End` 回到正文末尾，再上传图片；这样插图顺序与正文一致，不在正文里留 `{{flow}}` 之类占位词。
- **复用 p6 时先清空正文。** 聚焦正文 `Control+A` + `Backspace` 会连旧测试图一起删掉；清空后 `innerText` 可能只剩 8 个字的占位提示，长度不是 0，别把它误判成没清干净。
- **缺图不要插破图。** 占位找不到本地文件时停在 `manual`，说明缺哪张；不要上传占位词或跳过继续。

## 公众号发表记录的链接会从临时地址变成稳定短链（P0-1，2026-12-07）

- **现象**：刚点完发表时，「发表记录」里的文章状态是「审核中」，链接是 `mp.weixin.qq.com/s?__biz=...&tempkey=...` 的长地址；过几分钟状态变成「已发表」后，同一行链接会变成 `https://mp.weixin.qq.com/s/Y99g2igoVKQQyg0cwM-YxQ` 这样的稳定短链。
- **方案**：登记 `externalUrl` 时先刷新「发表记录」，等到状态为「已发表」并拿到 `/s/<短码>` 链接再写；临时 tempkey 链接会过期，别急着登记。平台侧 `sanitizePublicUrl` 会去掉 `#rd` 片段并保留查询串，稳定短链直接可用。
- **校验**：文章页打开后滚到底，3 张图要看到实际 `naturalWidth`（1080×1620 / 1080×1080 / 1080×1080），底部应有「收录于 <合集名>」；只在编辑器里看到图片不算发表后校验。

## 公众号合集：弹窗、创建页与同名归集（P0-1，2026-12-07）

- **右侧「合集」标签点不中。** `#js_article_tags_area` 里的 `.js_article_tags_label` 会被覆盖层拦截，`el.click()` 没反应。先把整块 `scrollIntoView({ block: "center" })`，再用 `page.mouse.click(rect.x + 180, rect.y + rect.height / 2)` 点真实坐标。
- **页面里有多个 `.weui-desktop-dialog`。** 账号提醒、实名、资料完善等弹窗都是 `display:none` 的模板，直接取第一个会拿到隐藏节点。只认「宽高 > 100、`display` / `visibility` 可见、且含 `input[placeholder="请选择合集"]`」的那个。
- **「创建新合集」会新开标签页。** 点 `.to-create` 前先 `waitForEvent("popup")`；新页 URL 是 `appmsgalbummgr?action=edit&type=0`，在里面填 `input[placeholder="填写名称"]`、`textarea[placeholder="填写简介"]`，点「发布」，再关闭新页。关掉后回到编辑页重新打开「合集」选择框，才能选到刚创建的合集。
- **选择框的确认按钮同样有隐藏副本。** 按文字「确认 / 确定」、可见、未 disabled 过滤，取 `getBoundingClientRect()` 中心用鼠标点；不要用 `.weui-desktop-dialog button.primary` 这类宽选择器。
- **选完要核对行内文字。** 点完确认可能只是关了弹窗、没有真正归集；最后读 `#js_article_tags_area` 的 `innerText` 是否包含合集名。没选上就返回 `manual` 并说明，不继续装作成功。
- **同名归档由生成侧决定，不在桥接里猜。** 公众号新文案先找本期其它平台文案挂的同名合集；没有同名且该平台只有一个合集才默认使用。多个合集并存时不猜，留给页面选择。

## 统一分发：起期接口要重新读期状态（P0-2，2026-12-06）

- `createEpisode` 返回的是插入时的快照；如果路由随后调用 `prepareCopies`，期状态可能已经从 `draft` 变成 `scheduled`。直接把旧对象拼进响应，页面会显示「草稿」，所以起期接口在 prepare 之后要 `getEpisode` 再返回。
- `prepareCopies` 不传 `platforms` 时沿用「这一期已有文案的平台」，不是「全部平台」。否则重新生成会把没勾选的平台悄悄建出来，目标平台就失效了。
- 测试 auto 调度时，`dispatchDueEpisodes` 会把 `publishAt` 为空、状态 `ready` 的期也当成到期。共享测试库里先前的 `ready` 期会混进结果；调度用例要用独立的 `:memory:` 库，别只断言 `dispatched >= 1`。

## 测试里「今天已发布」会串（2026-12-06）

- 每日上限按本地日期统计，同一测试库里前面用例当天发过的文案会被算进去。给上限用例固定一个未来日期（例如 `2027-01-01`），不要依赖「当前时间」。

## 小红书发布页的四个实际坑（2026-12-06）

- **默认是「上传视频」**：`creator.xiaohongshu.com/publish/publish` 打开后默认视频 tab，`input[type=file]` 只收 `.mp4/.mov`。要发图文，先点可见的 `.creator-tab` 里的「上传图文」（页面里有三份重复节点，用 `>> nth=2`），之后文件输入才接受 `.jpg/.jpeg/.png/.webp`。
- **图片是追加不是替换**：`setInputFiles` 在已有图片时会追加，旧封面会留在第一张。换图前先把鼠标移到旧图上，点 `.close-btn` 删掉，再传新图。
- **发布按钮在 closed shadow DOM 里**：`document.querySelector("xhs-publish-btn")` 能拿到自定义元素，但没有 `shadowRoot`，文字选择器找不到「发布」。元素上有 `_onPublish` / `_onSave`，直接调用 `el._onPublish()` 最稳；调用前检查 `submit-disabled="false"`。
- **正文 1000 字是连标签一起算的**：正文 985 字再加 5 个标签就会超。发布工单里要先算 `body + "\n\n" + tags`，超了从最后一个换行处截断再补「…」，不要等平台截。
- **合集**：内容设置里的「创建合集」打开模态框，填名称（≤20）和简介（≤50），点「创建并加入」会直接把这期加进去。合集文案写的是「系列视频」，但图文也能加入。

## 本机循环开机自启与心跳（2026-12-06）

- 开机快捷方式只负责「拉起」，不负责「守着」：`scripts/autostart.ps1` 用端口 9400 判断桥接、用 `data/ops/loop.pid` 判断运营循环，两个都活着就跳过，重复执行不会起第二份。
- 运营循环自己写 pid，退出时清理；进程被强杀留下的 pid 文件用 `Get-Process -Id` 判活即可，不需要额外锁。
- 心跳写进 `data/ops/status.json`：`bridge.up`、`tick_count`、`loop_started_at`、`media.errors`。页面只读这个文件，读不到就显示「还没跑过」，不让一次文件缺失把整页弄挂。
- 这台机器上 `npx vitest` 会跑到上级目录找包（路径里有空格和 `&`），用 `node node_modules/vitest/vitest.mjs run` 最稳；`npm run <script>` 正常。

## 采集服务里的「现在」要跟着注入的 now 走（2026-12-07）

- **现象**：评论采集的退避测试一直不生效，明明刚失败，下一轮又去调桥接。
- **根因**：失败分支用 `new Date()` 写 `finishedAt`，和测试注入的 `now` 不是同一个时刻；退避窗口被算成早已过期。
- **方案**：一轮采集里所有时间字段都用同一个 `nowIso`；桥接耗时 v1 不单独记，只记轮次起止。以后要记耗时再显式传入完成时间。

## 只读评论依赖登录态和页面结构（2026-12-07）

- **现象**：桥接读评论可能返回 0 条或 `skipped`，页面看起来「没反应」。
- **根因**：登录态只在本机 ego lite 的 `media-publish` Space；小红书公开笔记页会弹登录框，评论选择器也会随改版变化。
- **方案**：只接受 `xiaohongshu.com` 的 `/explore/`、`/discovery/item/` 链接；检测登录跳转与登录框后返回 `skipped`；读不到评论不伪造成功，粘贴导入始终可用。真实读取要在登录后点一次「立即读一次」验证。
- **直接打开笔记链接会 404。** 2026-12-07 实测：`https://www.xiaohongshu.com/explore/<id>` 在网页端返回「当前笔记暂时无法浏览」，地址跳到 `/404`；从自己的主页点开同一篇笔记，链接会带上 `xsec_token` 并正常显示。桥接要先取导航里的「我」主页链接，再从主页点笔记卡片进入，不能只 `goto` 数据库里的公开链接。打不开时记 `skipped`，不要返回 `ok` + 0 条。
- **`task.finish` 的 keep 参数只收 `"all"` 或 Page label 数组。** 写 `finish({ keep: true })` 会报 `TypeError: task.finish keep must be "all" or an array...`，被服务层记成 `failed`。只读评论脚本用 `await task.finish({ keep: "all" });`。

## 自动配图：Chrome、文件名和数据卡标签（2026-12-07）

- **Chrome 不在 PATH 里。** 本机 Chrome 在 `C:\Program Files\Google\Chrome\Application\chrome.exe`，但 `chrome` 命令不可用。管线默认按系统路径找，找不到就记 `manual`；换机器或便携版用 `CHROME_PATH`。不要改成 `npx` 或下载 Chromium。
- **公众号封面按文件名命中图片库。** 桥接在「从图片库选择」里找同名文件；如果封面固定叫 `cover-wechat.png`，内容更新后会选中旧图。文件名带内容 hash（`cover-wechat-<hash8>.png`），hash 变了就上传新图。正文图片走本地上传，不需要 hash。
- **数据卡标签不能按整行取。** 一段里出现多个数字时，用整行减去数字会得到四格一模一样的说明。按标点切短句，再取数字前后的短语；同标签去重。单位词表要包含「类 / 行 / 段」这类中文量词，否则会漏掉真实数字。
- **单测不要启动 Chrome。** `defaultEpisodeVisualsGenerator` 在 `VITEST` 下返回 `skipped`；幂等和真实渲染测试自己注入 runner 或直接调 `buildEpisodeVisuals`，避免全量测试每期都截图。

## 本机视频合成：字幕路径与 SAPI（2026-12-09）

- **现象**：ffmpeg 的 `subtitles=` 在 Windows 上写绝对路径经常被盘符冒号截断，报找不到文件。
- **根因**：filter 参数里的 `:` 是选项分隔符，`D:\...` 会被当成 `D` + 选项。
- **方案**：合成前把 cwd 设到 `render/`，字幕用相对文件名 `subtitles=subtitles.ass`；不拼 shell 字符串，参数直接交给 `spawn`。字体交给 fontconfig（`Noto Sans SC` 实测可用），不硬编码 `fontsdir`。
- **SAPI 中文文本走临时 UTF-8 文件**：PowerShell 命令行传长中文会被引号截断。把文本写 `*.txt`，用 ASCII 的 `.ps1` 读 `[IO.File]::ReadAllText(..., UTF8)`；`Microsoft Huihui Desktop` 不在时保持默认声音，不报假成功。
