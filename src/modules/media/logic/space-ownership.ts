/**
 * 平台 Space 的占用判定与桥接脚本片段（ADR-085 / ADR-133）。
 *
 * ego lite 的 Space 生命周期：agent 用完 `task.finish()` 后 ownership 回到
 * `user`（空闲）。这不是「主人正在用」，下一次要干活时必须 `claimTaskSpace`
 * 接管；把它当成占用会让每次自动运行结束后锁死下一次自动运行。
 *
 * 判定放在这里，桥接生成的浏览器脚本也由同一份分支拼出来，避免六处各写一遍。
 */

export type SpaceOwnershipAction =
  | "create"
  | "task"
  | "takeover"
  | "claim"
  | "skip";

interface OwnershipBranch {
  ownership: string;
  action: Exclude<SpaceOwnershipAction, "create" | "skip">;
  code: string;
}

const OWNERSHIP_BRANCHES: readonly OwnershipBranch[] = [
  { ownership: "agent", action: "task", code: "task = await taskSpace(entry.id);" },
  {
    ownership: "agentDelegatedToUser",
    action: "takeover",
    code: "task = await takeOverTaskSpace(entry.id);",
  },
  {
    ownership: "user",
    action: "claim",
    code: "task = await claimTaskSpace(entry.id);",
  },
];

/** 根据 `listTaskSpaces()` 的 entry 决定怎么拿 Space。未知值返回 skip。 */
export function spaceOwnershipAction(
  entry: { ownership?: string | null } | null | undefined,
): SpaceOwnershipAction {
  if (!entry) return "create";
  for (const branch of OWNERSHIP_BRANCHES) {
    if (branch.ownership === entry.ownership) return branch.action;
  }
  return "skip";
}

export interface SpaceOwnershipSourceInput {
  /** Space 名，按平台取值（如 `media-publish-xiaohongshu`）。 */
  space: string;
  /** 生成脚本里的输出函数名，默认 `emit`。 */
  emit?: string;
  /** 跳过提示里的动作，例如「发小红书」。 */
  actionLabel: string;
  /** 发布类用 manual，只读类用 skipped。 */
  skipKind: "manual" | "skipped";
  /** 跳过原因写进哪个字段：发布/评论/数据用 message，雷达用 reason。 */
  field?: "message" | "reason";
  /**
   * 脚本里是否声明 `let task`。默认声明；外层已经 `let task`（供 catch /
   * finish 闭包使用）时传 false，只赋值，避免块级变量遮蔽外层。
   */
  declareTask?: boolean;
}

/**
 * 生成浏览器脚本里「找到 Space 并拿 task」的同一段代码。
 * 变量 `spaces` / `entry` / `task` 与 ego lite 的全局 API 对齐。
 */
export function spaceOwnershipSource(input: SpaceOwnershipSourceInput): string {
  const emit = input.emit ?? "emit";
  const field = input.field ?? "message";
  const flag = input.skipKind === "manual" ? "manual: true" : "skipped: true";
  const declaration = input.declareTask === false ? "" : "let task;\n";
  const branches = OWNERSHIP_BRANCHES.map(
    (branch) =>
      `} else if (entry.ownership === ${JSON.stringify(branch.ownership)}) {\n  ${branch.code}`,
  ).join("\n");
  return `const spaces = await listTaskSpaces();
const entry = spaces.find((item) => item.name === ${JSON.stringify(input.space)});
${declaration}if (!entry) {
  task = await taskSpace(${JSON.stringify(input.space)});
${branches}
} else {
  const actual = entry.ownership == null ? "未知" : String(entry.ownership);
  ${emit}({ ok: false, ${flag}, ${field}: "发布空间状态是「" + actual + "」，不是空闲 / 代理中，先手动看一眼再${input.actionLabel}。" });
  process.exit(0);
}`;
}
