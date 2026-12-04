import type { ModuleManifest, ModuleSkill } from "@/core/modules/types";

export interface SkillDescriptor extends ModuleSkill {
  source: string;
}

/** 常驻哲学 Skill。正文在仓库里，这里只登记入口，不执行它。 */
export const philosophySkill: SkillDescriptor = {
  id: "ai-native-philosophy",
  summary: "项目内开发宪法：乐高边界、Token 效率、文档即状态。",
  applies: "架构调整、新模块、重构、卡点。",
  avoids: "不代替业务规则，不改已冻结的评分、实践结算与 API 契约。",
  source: "skills/ai-native-philosophy/SKILL.md",
};

/** Skills 入口：哲学 Skill 在前，其后是各模块清单里声明的能力。 */
export function listSkills(manifests: readonly ModuleManifest[]): SkillDescriptor[] {
  const fromModules = manifests.flatMap((manifest) =>
    manifest.skills.map((skill) => ({
      ...skill,
      source: `src/modules/${manifest.id}`,
    })),
  );
  return [philosophySkill, ...fromModules];
}
