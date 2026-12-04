<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md · AI 助手最高行为约束

> 任何在本项目中工作的 AI 助手（包括重构、开发、调试、文档）必须先阅读本文件 + `skills/ai-native-philosophy/SKILL.md`，并同时阅读根目录 `goal.md` 与 `plan.md`。  
> 本文件是执行层约束的浓缩版，详细规则以哲学 Skill 为准。  
> 上方 Next.js 规则块由 `next dev` 维护，保留它，避免下次开发时被整段重新写回工作区。

## 最高优先级

**Token 效率铁律**：任何流程步骤如果不能在当前任务体量下降低返工或提高正确率，就必须被跳过。完整协议是工具，不是宗教。

## 强制纪律

1. **先分流再行动**  
   动手前必须标注【轻量】或【标准/复杂】。  
   - 轻量：只允许三行输出（目标 / 改动 / 验证），禁止完整角色流程。  
   - 标准/复杂：走 SAVSP 四角色防呆卡。

2. **阶段 0 已完成，阶段 5 已落地**  
   阶段 0 已于 2026-12-04 由用户确认。阶段 1、阶段 2、阶段 3、阶段 4、阶段 5 已落地。不要开始阶段 6。`plan.md` 到阶段 5 为止，没有下一阶段。

3. **文档即状态**  
   状态变了才写。声称更新文档时必须指明「哪个文件、哪类条目」。无变化时明确说「本次无需更新文档」。

4. **单 Agent 虚拟蜂群（SAVSP）**  
   禁止引入真实多 Agent 互聊框架。这是产品约束，不禁止协调者把任务分派给执行者。执行纪律使用架构师 / 构建者 / 审查者 / 记录者四角色，审查者禁止空话，同一问题最多 1 轮修正，否则【卡点】。

5. **乐高原则**  
   - 业务必须是自包含可删除目录。  
   - 禁止跨模块直接 import 内部实现。  
   - 共享只能通过 contracts、事件总线或 Skills。

6. **本地桥接可降级**  
   RAGFlow / LightRAG / Logto 必须有明确的“服务不可用时”行为声明，不得让单个依赖拖垮整个系统。

7. **升维检查点**  
   同一处连续修改 ≥3 次仍不满意、两个方案互掐、规则越加越乱时，禁止继续改细节，必须先输出升维报告。

8. **外部 Skills**  
   需要安装外部 Skills 时，必须直接给出官方仓库链接与完整安装命令，禁止只写名称或再向用户索要地址。

## 当前阶段特殊约束

- 增强路径以根目录 `goal.md`、`plan.md` 与 `docs/03_DECISIONS.md` 的 **ADR-048** 为准。`docs/00_SCOPE.md`、`docs/archive/01_PHASE1_DESIGN.md`、`docs/10_BACKLOG.md` 是既有阶段记录，不得覆盖这三份。
- 阶段顺序以 `plan.md` 为准：阶段 1 见 ADR-049；阶段 2 的只读 agent-tools 见 ADR-050；阶段 3 的 core 与模块边界见 ADR-051；阶段 4 的评分失败可见与 `get_lifecycle_status` 见 ADR-052；阶段 5 的清理与验收见 ADR-053。不要开始阶段 6。
- 原有已验证功能的回归条目在 `docs/REGRESSION_CHECKLIST.md`。每阶段结束后执行相关项。
- 不做 Kiri 或其他容器运行时替换。
- 任何与原有行为不一致的改动，必须先升维报告并获得用户确认。
- 阶段 5 之后的后续工作不是阶段 6。完整约定是 `docs/20_FOLLOWUP_BLUEPRINT.md`，开工提示是根目录 `HANDOFF_PROMPT.md`，进度只写 `plan.md` 的「后续工作」。不要自行加蓝图里没有的功能。设计草案若已移到 `docs/archive/`，仍只作历史记录，不得覆盖蓝图、`goal.md` 与 `plan.md`。

## 卡点格式（必须使用）

```text
【卡点】
问题：...
已尝试：...
根因假设：...
建议：换思路 / 需要用户信息 / 升维
```

## 与哲学 Skill 的关系

本文件是浓缩执行约束。完整理论、角色防呆卡、文档纪律、外部 Skills 安装地址均以 `skills/ai-native-philosophy/SKILL.md` 为准。两者冲突时以哲学 Skill 为准。
