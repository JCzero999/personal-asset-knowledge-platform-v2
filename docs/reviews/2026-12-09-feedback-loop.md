# 数据反馈与内容迭代 v1 证据（2026-12-09）

对应 ADR-096。目标：先建管道，把「结构模板 / 文案属性 → 作品数据」连起来；样本不足时只出统计表，不给结论。

## 1. 数据模型

迁移 `drizzle/0039_feedback_loop.sql`：

- `media_copies.structure_template_ids`：生成文案时实际注入的结构模板 id，JSON 字符串数组，默认 `'[]'`。
- `media_settings.feedback_auto_enabled` / `feedback_weekday` / `feedback_time`：每周自动分析开关、星期（1=周一）与时间（默认 `06:30`）。
- `feedback_analysis_runs`：每次分析一行，`(owner_sub, run_date)` 唯一；`status` 为 `ok | partial | insufficient | failed`，`llm_status` 为 `ok | skipped | failed`，统计表与门槛结论存 `summary`。
- `feedback_insights`：AI 建议，按分析批次保存，含平台、排名、文本、置信度、依据样本数与引用分桶。

本地迁移会在有未应用迁移时先 `VACUUM INTO` 备份整库；测试用内存库验证了 0039 能正常建表与加列。

## 2. 模板归属

`prepareCopies` 每个平台读一次 `getStructurePromptContext`，把 `templates.map(t => t.id)` 传给 `buildCopy`，写入 `media_copies.structure_template_ids`：

- 结构总开关关闭：`getStructurePromptContext` 返回空模板，写 `[]`。
- 没有 active 模板：写 `[]`。
- 平台不支持结构模板（如视频号）：写 `[]`。
- 重新生成未改过的 draft：随新模板刷新；已改过 / 已排期 / 已发布的文案不重新生成。
- 模型失败、生成器退回原文时（`source=fallback`）不记模板：只有最终正文确实按模板生成才记为使用。
- 人改标题 / 正文 / 标签 / 图片不会清空归属。

模板名称与版本通过 `src/shared/contracts/structure-templates.ts` 新增的 `listStructureTemplatesByIds` 只读获取，media 不直接进 structure 的 logic 目录。

## 3. 归因规则与门槛

`src/modules/media/logic/feedback-service.ts`：

- 窗口默认 90 天（`FEEDBACK_DEFAULT_WINDOW_DAYS`），起止按本机本地日期。
- 只取 `media_copies.status='published'` 且窗口内有 `media_metrics` 的作品；平台固定小红书 / 抖音 / 公众号，分开统计。
- 同一作品窗口内多天累计快照只取 `collected_at` 最新一条，不按天相加。
- 分桶：
  - 结构模板：每个使用过的模板 id 一桶；未使用模板一桶。同一作品可计入多条模板桶。
  - 标题长度：≤10 / 11–20 / 21–30 / 31+。
  - 正文长度：<300 / 300–599 / 600–999 / 1000+（公众号先去 HTML 标签）。
  - 话题数：0 / 1–2 / 3–5 / 6+。
  - 配图数：0 / 1 / 2–3 / 4+（`images` 为空时用 `coverPath` 记 1 张）。
  - 发布时段：00–05 / 06–11 / 12–17 / 18–23，按本机时区。
- 指标：点赞 / 收藏 / 评论 / 分享均值，保留 1 位小数；浏览量只在窗口内至少一条作品读到非零值时给均值，否则 `null`，页面显示 `—`。
- 门槛：单桶 ≥3 条作品，且平台观测期 ≥7 天（最早发布日期 → 最新数据日期，本地日历）。平台不足时 `reason` 写「样本不足：…，不下结论」；桶不足时该行 `sufficient=false`。

## 4. AI 建议

- 只有至少一个平台达到门槛才调用模型；否则 `llmStatus=skipped`，原因为样本不足。
- 使用现有「系统 → 大模型」配置（`resolveLlmConfigWithSource`），不新增供应商或密钥。
- 输入只含达到门槛的平台与桶；系统提示要求 ≤5 条 JSON，字段 `platform / text / confidence / sampleCount / basis`，并明确不编造、不建议自动改模板或评分。
- 服务端校验：平台必须在达标集合；文本 4–300 字；样本数为正整数且不超过该平台作品数；`basis` 最多 10 项。
- 置信度按样本数收紧：<5 条只能 `low`，<10 条不能 `high`。
- 模型未配置 / 读取失败：`llmStatus=skipped`；调用失败或没有可用输出：`llmStatus=failed`。两种情况都保留统计表，不写虚假建议。

## 5. 同日幂等与每周调度

- `(owner_sub, run_date)` 唯一。当天已有非 `failed` 结果时直接返回已有行，手动与每周任务共用这一条路径；只有上次 `failed` 才在原行上重跑并替换建议。
- `shouldRunWeeklyFeedback(lastRun, now, weekday, time)`：本地星期匹配、已过配置时间、当天没跑过才为 true。
- `runWeeklyFeedbackTick`：开关关闭或不在窗口返回 `null`；跑到后成功或样本不足都写 `feedback:last_run`，失败下一轮再试。运营循环 `scripts/ops-loop.mts` 每轮调用一次，结果写 `status.json` 的 `feedback`。

## 6. 展示

`/admin/media` 新增锚点 `media-feedback`，进页内目录：

- 上次分析时间、触发方式、窗口、样本数、达到门槛的平台数、状态与原因。
- 各平台统计表：维度 / 分桶 / 作品数 / 均赞 / 均藏 / 均评 / 均享 / 均浏览；不足 3 条的分桶标「样本不足」。
- 建议列表：平台、建议文本、置信度、依据样本数、引用分桶。
- 样本不足时明确显示「样本不足，不下结论」。
- `settings:write` 账号可点「立即分析」。
- 「运营规则」新增自动分析开关、星期与时间。页面不提供任何改模板 / 改评分的操作。

## 7. 真实数据输出（2026-12-08 库副本）

为不改动真实库，用 `VACUUM INTO` 复制 `data/app.db` 到临时文件，迁移到 0039 后分析；探针注入假的模型配置并让 fetch 直接抛错，避免真实模型请求。结果：

```json
{
  "status": "insufficient",
  "llmStatus": "skipped",
  "reason": "没有平台同时满足每桶 ≥3 条作品且观测 ≥7 天，样本不足，不下结论",
  "sampleCount": 2,
  "sufficientPlatforms": 0,
  "platforms": [
    { "platform": "xiaohongshu", "works": 1, "observationDays": 3, "sufficient": false, "buckets": 6, "sufficientBuckets": 0 },
    { "platform": "douyin", "works": 1, "observationDays": 1, "sufficient": false, "buckets": 6, "sufficientBuckets": 0 },
    { "platform": "wechat_mp", "works": 0, "observationDays": 0, "sufficient": false, "buckets": 0, "sufficientBuckets": 0 }
  ]
}
```

没有生成建议，没有写假数字。临时副本与迁移备份已删除。

## 8. 测试与质量闸门

新增 `tests/modules/media-feedback.test.ts` 10 条：

1. 生成文案时记录实际注入的模板 id；结构关闭后为空。
2. 按模板与长度分桶；3 条作品且观测 ≥7 天才算足够。
3. 作品不足 3 条时明确提示样本不足，不调用模型。
4. 有 3 条作品但观测不足 7 天时仍不下结论。
5. 模型不可用时只出统计表。
6. 模型可用时产出建议，置信度按样本数收紧，越界平台被丢弃。
7. 同一天重复分析只保留一份结果。
8. 跨平台不混算。
9. 每周窗口判定。
10. 运营循环每周任务跑完记下当天，同一天不再重复。

实跑结果（2026-12-09）：

```text
npm run typecheck
> tsc --noEmit
（退出码 0）

npm run lint
✖ 23 problems (0 errors, 23 warnings)   # 与本次改动前同一批既有 warning

npm test -- --maxWorkers=2
Test Files  129 passed | 3 skipped (132)
     Tests  1465 passed | 5 skipped (1470)

npm run build
（Next.js 16.4.6 构建成功，退出码 0）

npm run check:theme
129 名（31 几何 + 98 主题）· 8 块集合一致 · 0 失败

npm run check:contrast
41/41 组通过
```

## 9. 已知边界

- 当前只有 2 条作品有数据，短期不会触发建议；这是预期行为，不是失败。
- 公众号作品数据仍靠人工登记；模型建议质量取决于样本量与数据质量。
- 模板 id 记录的是「生成时实际生效」的模板；如果人之后手工大改文案，结构归属仍按生成时记录，不重新推断。模板版本取当前模板行的 `updatedAt`，不是逐次快照；模板改名或改骨架后，旧文案仍指向同一 id。
- 没有自动回写模板或调整评分；建议需要人自己判断后去结构模板区操作。
