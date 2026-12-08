import type { ModuleManifest } from "@/core/modules/types";

/**
 * 内容结构模板库。没有独立首页入口：审核区嵌在「运营 → 自媒体运营」页里。
 *
 * 从公开列表 / 公开文章里拆结构（不搬正文），由模型归纳成平台模板，
 * 启用后作为「组织要求」注入各平台文案生成。
 */
export const structureManifest = {
  id: "structure",
  title: "结构模板库",
  summary:
    "采公开样本、拆结构骨架、AI 归纳平台模板；启用后作为文案生成的组织要求。",
  routes: [
    "api/admin/structures/route.ts",
    "api/admin/structures/collect/route.ts",
    "api/admin/structures/video-collect/route.ts",
    "api/admin/structures/article/route.ts",
    "api/admin/structures/generate/route.ts",
    "api/admin/structures/recordings/route.ts",
    "api/admin/structures/recordings/[id]/file/route.ts",
    "api/admin/structures/templates/[id]/route.ts",
    "api/admin/structures/templates/[id]/versions/route.ts",
    "api/admin/structures/samples/[id]/route.ts",
    "api/admin/structures/samples/route.ts",
  ],
  tools: [],
  skills: [
    {
      id: "structure.templates",
      summary:
        "只看公开样本的结构统计（段落、图片、开头结尾类型），归纳平台写法模板。",
      applies: "需要按平台组织结构写文案，又不想照搬别人内容时。",
      avoids:
        "不搬正文、不下图、不存作者账号、不读微信后台、不绕过验证码或风控。",
    },
  ],
} satisfies ModuleManifest;
