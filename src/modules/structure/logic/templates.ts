import { and, desc, eq, inArray } from "drizzle-orm";

import { NotFoundError, ValidationError } from "@/domain/errors";
import { testBaseUrl } from "@/lib/llm-settings";
import {
  STRUCTURE_SECTION_ROLE_LABEL,
  STRUCTURE_SECTION_ROLES,
  STRUCTURE_TEXT_TYPE_LABEL,
  STRUCTURE_TEXT_TYPES,
  type StructureKind,
  type StructurePlatformId,
  type StructureSectionRole,
  type StructureTemplateStatus,
  type StructureTextType,
} from "@/lib/structures";
import type { ActorContext } from "@/server/authz";
import type { AppDatabase } from "@/server/db/client";
import { ulid } from "@/server/db/id";
import { structureTemplates } from "@/server/db/schema";
import {
  resolveLlmConfigWithSource,
  type LlmConfig,
} from "@/server/services/llm-settings-service";
import { writeAudit } from "@/server/services/audit-service";

import {
  listPendingSamplesForPlatform,
  markStructureSamplesUsed,
  type StructureSampleView,
} from "./samples";
import { readStructureSettings } from "./settings";
import {
  normalizeVideoFields,
  readVideoFieldsFromRow,
  type StructureVideoFields,
} from "./video-fields";

/**
 * 平台结构模板（ADR-091）。
 *
 * 由模型把一批样本的结构统计归纳成 ≤3 条模板，先落 draft；审核区可改名、
 * 启用、停用。只有 active 且总开关打开时，模板才作为「组织要求」注入文案
 * 生成。模板只描述骨架与技巧，不复制样本标题 / 正文。
 */

export interface StructureSkeletonHook {
  type: StructureTextType;
  note: string;
}

export interface StructureSkeletonSection {
  role: StructureSectionRole;
  share: number;
  note: string;
}

export interface StructureSkeleton {
  version: 1;
  hook: StructureSkeletonHook;
  sections: StructureSkeletonSection[];
  pacing: {
    paragraphs: number;
    avgParagraphChars: number;
    shortSentenceRatio: number;
  };
  ending: { type: StructureTextType; note: string };
  imageRhythm: { count: number; positions: string[] };
  titleStyle: string;
}

export interface StructureTemplateSourceSummary {
  platform: StructurePlatformId;
  sampleTitle: string;
  url: string;
}

export interface StructureTemplateView {
  id: string;
  platform: StructurePlatformId;
  kind: StructureKind;
  name: string;
  skeleton: StructureSkeleton | null;
  video: StructureVideoFields | null;
  tricks: string[];
  sourceSummary: StructureTemplateSourceSummary | null;
  status: StructureTemplateStatus;
  origin: "ai_extracted" | "manual";
  sampleBatchId: string | null;
  /** 模板版本号；修改生成新版本（ADR-104）。 */
  version: number;
  /** 同一模板家族的根 id；首版为空。 */
  rootTemplateId: string | null;
  /** 从哪一版派生；首版为空。 */
  parentTemplateId: string | null;
  createdAt: string;
  updatedAt: string;
}

const MAX_TEMPLATES_PER_GENERATION = 3;
const MAX_ACTIVE_IN_PROMPT = 3;
const MAX_SECTIONS = 8;
const MAX_TRICKS = 8;
const MAX_NAME = 60;
const NAME_MIN = 2;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function isTextType(value: unknown): value is StructureTextType {
  return (
    typeof value === "string" &&
    (STRUCTURE_TEXT_TYPES as readonly string[]).includes(value)
  );
}

function isSectionRole(value: unknown): value is StructureSectionRole {
  return (
    typeof value === "string" &&
    (STRUCTURE_SECTION_ROLES as readonly string[]).includes(value)
  );
}

function ratio(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    return fallback;
  }
  return Math.round(value * 100) / 100;
}

function intBetween(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) return fallback;
  return rounded;
}

export const DEFAULT_STRUCTURE_SKELETON: StructureSkeleton = {
  version: 1,
  hook: { type: "question", note: "" },
  sections: [
    { role: "hook", share: 0.2, note: "" },
    { role: "steps", share: 0.6, note: "" },
    { role: "cta", share: 0.2, note: "" },
  ],
  pacing: { paragraphs: 8, avgParagraphChars: 80, shortSentenceRatio: 0.3 },
  ending: { type: "call", note: "" },
  imageRhythm: { count: 2, positions: ["top", "middle"] },
  titleStyle: "",
};

/**
 * 校验 AI / 人工填写的骨架。缺省字段用默认值补齐；枚举或结构明显不对
 * 时直接抛错，不把坏模板写进库。
 */
export function normalizeSkeleton(raw: unknown): StructureSkeleton {
  if (!isRecord(raw)) throw new Error("结构骨架不是对象");
  const hook = isRecord(raw.hook) ? raw.hook : {};
  if (!isTextType(hook.type)) throw new Error("开头钩子类型不在允许范围");

  const ending = isRecord(raw.ending) ? raw.ending : {};
  if (!isTextType(ending.type)) throw new Error("结尾类型不在允许范围");

  const sectionRaw = Array.isArray(raw.sections) ? raw.sections.slice(0, MAX_SECTIONS) : [];
  if (sectionRaw.length === 0) throw new Error("结构骨架至少要有 1 个分段");
  const sections: StructureSkeletonSection[] = sectionRaw.map((item) => {
    if (!isRecord(item)) throw new Error("分段不是对象");
    if (!isSectionRole(item.role)) throw new Error("分段角色不在允许范围");
    return {
      role: item.role,
      share: ratio(item.share, Math.round((1 / sectionRaw.length) * 100) / 100),
      note: text(item.note, 80),
    };
  });

  const pacingRaw = isRecord(raw.pacing) ? raw.pacing : {};
  const imageRaw = isRecord(raw.imageRhythm) ? raw.imageRhythm : {};
  const positions = Array.isArray(imageRaw.positions)
    ? imageRaw.positions.filter(
        (item): item is string =>
          typeof item === "string" && ["top", "middle", "bottom"].includes(item),
      )
    : DEFAULT_STRUCTURE_SKELETON.imageRhythm.positions;

  return {
    version: 1,
    hook: { type: hook.type, note: text(hook.note, 80) },
    sections,
    pacing: {
      paragraphs: intBetween(pacingRaw.paragraphs, 1, 40, 8),
      avgParagraphChars: intBetween(pacingRaw.avgParagraphChars, 10, 600, 80),
      shortSentenceRatio: ratio(pacingRaw.shortSentenceRatio, 0.3),
    },
    ending: { type: ending.type, note: text(ending.note, 80) },
    imageRhythm: {
      count: intBetween(imageRaw.count, 0, 20, 2),
      positions: [...new Set(positions)],
    },
    titleStyle: text(raw.titleStyle, 60),
  };
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function toTemplateView(
  row: typeof structureTemplates.$inferSelect,
): StructureTemplateView {
  let skeleton: StructureSkeleton | null = null;
  try {
    skeleton = normalizeSkeleton(parseJson<unknown>(row.skeleton, {}));
  } catch {
    skeleton = null;
  }
  const source = parseJson<unknown>(row.sourceSummary, {});
  const sourceSummary: StructureTemplateSourceSummary | null =
    isRecord(source) && (text(source.sampleTitle, 200) || text(source.url, 500))
      ? {
          platform: row.platform as StructurePlatformId,
          sampleTitle: text(source.sampleTitle, 200),
          url: text(source.url, 500),
        }
      : null;

  return {
    id: row.id,
    platform: row.platform as StructurePlatformId,
    kind: row.kind as StructureKind,
    name: row.name,
    skeleton,
    video: readVideoFieldsFromRow(row),
    tricks: parseJson<string[]>(row.tricks, []).filter((item) => typeof item === "string"),
    sourceSummary,
    status: row.status as StructureTemplateStatus,
    origin: row.origin as StructureTemplateView["origin"],
    sampleBatchId: row.sampleBatchId,
    version: row.version ?? 1,
    rootTemplateId: row.rootTemplateId ?? null,
    parentTemplateId: row.parentTemplateId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listStructureTemplates(
  db: AppDatabase,
  ownerSub: string,
  options: {
    platform?: StructurePlatformId;
    status?: StructureTemplateStatus | "all";
    kind?: StructureKind;
  } = {},
): StructureTemplateView[] {
  const conditions = [eq(structureTemplates.ownerSub, ownerSub)];
  if (options.platform) conditions.push(eq(structureTemplates.platform, options.platform));
  if (options.kind) conditions.push(eq(structureTemplates.kind, options.kind));
  if (options.status && options.status !== "all") {
    conditions.push(eq(structureTemplates.status, options.status));
  }
  return db
    .select()
    .from(structureTemplates)
    .where(and(...conditions))
    .orderBy(desc(structureTemplates.updatedAt), desc(structureTemplates.id))
    .limit(100)
    .all()
    .map(toTemplateView);
}

/** 只读指定 id 的模板，含已归档；给数据反馈回查模板名与版本用（ADR-096）。 */
export function listStructureTemplatesByIds(
  db: AppDatabase,
  ownerSub: string,
  ids: string[],
): StructureTemplateView[] {
  const unique = [...new Set(ids.filter((id) => typeof id === "string" && id.trim()))];
  if (unique.length === 0) return [];
  return db
    .select()
    .from(structureTemplates)
    .where(
      and(
        eq(structureTemplates.ownerSub, ownerSub),
        inArray(structureTemplates.id, unique.slice(0, 100)),
      ),
    )
    .all()
    .map(toTemplateView);
}

/** 只读 active 模板；总开关关闭或没有 active 时返回空数组。 */
export function listActiveTemplatesForPlatform(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
  kind: StructureKind = "article",
): StructureTemplateView[] {
  if (!readStructureSettings(db).enabled) return [];
  const rows = listStructureTemplates(db, ownerSub, {
    platform,
    status: "active",
    kind,
  }).filter((item) => (kind === "video" ? item.video !== null : item.skeleton !== null));
  // 同一模板家族只注入当前最高版本；旧版本记录保留，旧任务仍指向旧 id。
  const families = new Map<string, StructureTemplateView>();
  for (const item of rows) {
    const key = item.rootTemplateId ?? item.id;
    const current = families.get(key);
    if (!current || item.version > current.version) families.set(key, item);
  }
  return [...families.values()].slice(0, MAX_ACTIVE_IN_PROMPT);
}

/** 把模板骨架转成给模型的「组织要求」。只描述结构，不含示例正文 / 标题。 */
export function buildStructurePromptSection(templates: StructureTemplateView[]): string {
  const usable = templates.filter((item) => item.skeleton !== null).slice(0, MAX_ACTIVE_IN_PROMPT);
  if (usable.length === 0) return "";

  const blocks = usable.map((template, index) => {
    const skeleton = template.skeleton!;
    const sections = skeleton.sections
      .map((section) => {
        const label = STRUCTURE_SECTION_ROLE_LABEL[section.role];
        const share = Math.round(section.share * 100);
        return `${label}${share > 0 ? `（${share}%）` : ""}${section.note ? `：${section.note}` : ""}`;
      })
      .join(" → ");
    const lines = [
      `模板 ${index + 1}「${template.name}」：`,
      `- 开头：${STRUCTURE_TEXT_TYPE_LABEL[skeleton.hook.type]}${skeleton.hook.note ? `（${skeleton.hook.note}）` : ""}`,
      `- 分段：${sections}`,
      `- 节奏：约 ${skeleton.pacing.paragraphs} 段，平均每段 ${skeleton.pacing.avgParagraphChars} 字，短句比例约 ${Math.round(skeleton.pacing.shortSentenceRatio * 100)}%`,
      `- 结尾：${STRUCTURE_TEXT_TYPE_LABEL[skeleton.ending.type]}${skeleton.ending.note ? `（${skeleton.ending.note}）` : ""}`,
      `- 图片：${skeleton.imageRhythm.count} 张${skeleton.imageRhythm.positions.length > 0 ? `，位置：${skeleton.imageRhythm.positions.join(" / ")}` : ""}`,
      skeleton.titleStyle ? `- 标题风格：${skeleton.titleStyle}` : "",
      template.tricks.length > 0 ? `- 技巧：${template.tricks.join("、")}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  });

  return [
    "组织要求（来自同平台公开样本的结构骨架，只学组织方式，不照抄示例内容）：",
    ...blocks,
    "请按上面的段落顺序、开头与结尾类型安排内容；事实、步骤、数字和字数限制不变。",
  ]
    .join("\n\n")
    .slice(0, 1600);
}

export interface StructurePromptContext {
  enabled: boolean;
  templates: StructureTemplateView[];
  prompt: string;
}

export function getStructurePromptContext(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
): StructurePromptContext {
  const enabled = readStructureSettings(db).enabled;
  if (!enabled) return { enabled: false, templates: [], prompt: "" };
  const templates = listActiveTemplatesForPlatform(db, ownerSub, platform);
  return {
    enabled: enabled && templates.length > 0,
    templates,
    prompt: buildStructurePromptSection(templates),
  };
}

/**
 * 把视频模板转成给模型的「分镜与节奏要求」（ADR-099）。
 * 只描述结构，不含示例标题或正文；没有视频字段的模板会被跳过。
 */
export function buildVideoStructurePromptSection(
  templates: StructureTemplateView[],
): string {
  const usable = templates
    .filter((item) => item.video !== null)
    .slice(0, MAX_ACTIVE_IN_PROMPT);
  if (usable.length === 0) return "";

  const blocks = usable.map((template, index) => {
    const video = template.video!;
    const sections = template.skeleton
      ? template.skeleton.sections
          .map((section) => {
            const label = STRUCTURE_SECTION_ROLE_LABEL[section.role];
            const share = Math.round(section.share * 100);
            return `${label}${share > 0 ? `（${share}%）` : ""}`;
          })
          .join(" → ")
      : "";
    const lines = [
      `视频模板 ${index + 1}「${template.name}」：`,
      `- 目标时长：约 ${video.durationSec} 秒`,
      `- 钩子类型：${video.hookType}`,
      `- 分镜数：约 ${video.shotCount} 个镜头`,
      `- 字幕风格：${video.subtitleStyle}`,
      `- 结尾 CTA：${video.cta}`,
      sections ? `- 段落顺序：${sections}` : "",
      template.tricks.length > 0 ? `- 技巧：${template.tricks.join("、")}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  });

  return [
    "视频结构要求（来自同平台公开样本的视频结构，只学组织方式，不照抄示例内容）：",
    ...blocks,
    "请按上面的时长、钩子类型、分镜数与段落顺序安排脚本；事实、步骤与数字只来自给定素材。",
  ]
    .join("\n\n")
    .slice(0, 1600);
}

export interface VideoStructurePromptContext {
  enabled: boolean;
  templates: StructureTemplateView[];
  prompt: string;
}

export function getVideoStructurePromptContext(
  db: AppDatabase,
  ownerSub: string,
  platform: StructurePlatformId,
): VideoStructurePromptContext {
  const enabled = readStructureSettings(db).enabled;
  if (!enabled) return { enabled: false, templates: [], prompt: "" };
  const templates = listActiveTemplatesForPlatform(db, ownerSub, platform, "video");
  return {
    enabled: enabled && templates.length > 0,
    templates,
    prompt: buildVideoStructurePromptSection(templates),
  };
}

export interface UpdateStructureTemplateInput {
  name?: unknown;
  status?: unknown;
}

/** 审核区：改名 / 启用 / 停用。只允许这三件事，不改骨架。 */
export function updateStructureTemplate(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  body: unknown,
  now: Date = new Date(),
): StructureTemplateView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const row = db
    .select()
    .from(structureTemplates)
    .where(
      and(eq(structureTemplates.id, id), eq(structureTemplates.ownerSub, actor.sub)),
    )
    .get();
  if (!row) throw new NotFoundError("没有这条结构模板");

  const patch: Partial<typeof structureTemplates.$inferInsert> = {
    updatedAt: now.toISOString(),
  };
  if (body.name !== undefined) {
    const name = text(body.name, MAX_NAME);
    if (name.length < NAME_MIN) {
      throw new ValidationError("模板名称至少 2 个字", { field: "name" });
    }
    patch.name = name;
  }
  if (body.status !== undefined) {
    if (
      body.status !== "draft" &&
      body.status !== "active" &&
      body.status !== "archived"
    ) {
      throw new ValidationError("模板状态只能是 draft / active / archived", {
        field: "status",
      });
    }
    if (row.status === "draft" && body.status === "archived") {
      // 草稿可以直接停用，保留记录；不在这里删。
      patch.status = "archived";
    } else {
      patch.status = body.status;
    }
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .update(structureTemplates)
      .set(patch)
      .where(eq(structureTemplates.id, id))
      .run();
    writeAudit(database, {
      actor,
      action: "structure.template.update",
      targetType: "structure_template",
      targetId: id,
      detail: patch as Record<string, unknown>,
      createdAt: now.toISOString(),
    });
  });

  const updated = db
    .select()
    .from(structureTemplates)
    .where(eq(structureTemplates.id, id))
    .get();
  if (!updated) throw new NotFoundError("没有这条结构模板");
  return toTemplateView(updated);
}

/**
 * 修改模板字段并生成新版本（ADR-104）。
 *
 * 旧行不动，旧任务仍指向旧 id；新行 `version + 1`、`root_template_id`
 * 指向家族根、`parent_template_id` 指向当前版本，先进草稿，等主人启用。
 */
export function createTemplateVersion(
  db: AppDatabase,
  actor: ActorContext,
  id: string,
  body: unknown,
  now: Date = new Date(),
): StructureTemplateView {
  if (!isRecord(body)) throw new ValidationError("请求体不是对象");
  const row = db
    .select()
    .from(structureTemplates)
    .where(
      and(eq(structureTemplates.id, id), eq(structureTemplates.ownerSub, actor.sub)),
    )
    .get();
  if (!row) throw new NotFoundError("没有这条结构模板");

  const kind = row.kind as StructureKind;
  const name = body.name === undefined ? row.name : text(body.name, MAX_NAME);
  if (name.length < NAME_MIN) {
    throw new ValidationError("模板名称至少 2 个字", { field: "name" });
  }

  let videoFields: ReturnType<typeof normalizeVideoFields> = null;
  if (kind === "video") {
    const rawVideo = isRecord(body.video)
      ? body.video
      : {
          durationSec: row.videoDurationSec,
          hookType: row.videoHookType,
          shotCount: row.videoShotCount,
          subtitleStyle: row.videoSubtitleStyle,
          cta: row.videoCta,
        };
    videoFields = normalizeVideoFields(rawVideo);
    if (!videoFields) {
      throw new ValidationError("视频模板五个字段必须齐全", { field: "video" });
    }
  }

  let skeletonRaw = row.skeleton;
  if (body.skeleton !== undefined) {
    if (typeof body.skeleton === "string") {
      skeletonRaw = body.skeleton;
    } else {
      skeletonRaw = JSON.stringify(body.skeleton);
    }
  }
  let skeleton: StructureSkeleton | null = null;
  if (kind === "article") {
    try {
      skeleton = normalizeSkeleton(parseJson<unknown>(skeletonRaw, {}));
    } catch (error) {
      throw new ValidationError(
        error instanceof Error ? error.message : "结构骨架不可用",
        { field: "skeleton" },
      );
    }
  }

  const existingTricks = parseJson<unknown>(row.tricks, []);
  const sourceTricks = body.tricks === undefined ? existingTricks : body.tricks;
  const tricks = (Array.isArray(sourceTricks) ? sourceTricks : [])
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.replace(/\s+/g, " ").trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, MAX_TRICKS);

  const rootId = row.rootTemplateId ?? row.id;
  const familyRows = db
    .select()
    .from(structureTemplates)
    .where(
      and(
        eq(structureTemplates.ownerSub, actor.sub),
        eq(structureTemplates.platform, row.platform),
      ),
    )
    .all()
    .filter((item) => (item.rootTemplateId ?? item.id) === rootId);
  const nextVersion =
    Math.max(1, ...familyRows.map((item) => item.version ?? 1)) + 1;

  const nowIso = now.toISOString();
  const newId = ulid();
  const skeletonJson =
    kind === "article" ? JSON.stringify(skeleton) : row.skeleton || "{}";
  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    database
      .insert(structureTemplates)
      .values({
        id: newId,
        ownerSub: actor.sub,
        platform: row.platform,
        kind,
        name,
        skeleton: skeletonJson,
        tricks: JSON.stringify(tricks),
        sourceSummary: row.sourceSummary,
        videoDurationSec: videoFields?.durationSec ?? null,
        videoHookType: videoFields?.hookType ?? null,
        videoShotCount: videoFields?.shotCount ?? null,
        videoSubtitleStyle: videoFields?.subtitleStyle ?? null,
        videoCta: videoFields?.cta ?? null,
        version: nextVersion,
        rootTemplateId: rootId,
        parentTemplateId: row.id,
        status: "draft",
        origin: "manual",
        sampleBatchId: row.sampleBatchId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    writeAudit(database, {
      actor,
      action: "structure.template.version",
      targetType: "structure_template",
      targetId: newId,
      detail: {
        from: row.id,
        version: nextVersion,
        root: rootId,
        name,
      },
      createdAt: nowIso,
    });
  });

  const created = db
    .select()
    .from(structureTemplates)
    .where(eq(structureTemplates.id, newId))
    .get();
  if (!created) throw new NotFoundError("新版本没有写入");
  return toTemplateView(created);
}

export interface GenerateTemplatesResult {
  status: "ok" | "skipped" | "failed";
  reason: string | null;
  platform: StructurePlatformId;
  kind: StructureKind;
  templates: StructureTemplateView[];
  usedSamples: number;
}

export interface GenerateTemplatesDeps {
  fetchImpl?: typeof fetch;
  config?: LlmConfig;
  /** 默认 article；视频模板只从 kind=video 的样本归纳（ADR-099）。 */
  kind?: StructureKind;
}

const GENERATION_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_TOKENS = 2200;

function generationSystemPrompt(kind: StructureKind): string {
  if (kind === "video") {
    return [
      "你是中文短视频编导，负责从公开视频样本的结构统计里归纳「怎么拍」的模板。",
      "你只看到结构统计（时长、钩子类型、分镜数、字幕风格、CTA、段落顺序等），看不到成片内容，也不要去猜具体内容。",
      "每条模板只描述：目标时长、开头钩子类型、分段角色与顺序、分镜数量、字幕风格、结尾 CTA、标题风格和技巧标签。",
      "时长与分镜数要落在样本的范围内；技巧标签要具体、可执行，不要写「吸引人」「有价值」这类空话。",
      "",
      `可选的开头 / 结尾类型：${STRUCTURE_TEXT_TYPES.join(" / ")}。`,
      `可选的分段角色：${STRUCTURE_SECTION_ROLES.join(" / ")}。`,
      "",
      "只输出一个 JSON 数组，不要代码块，不要解释。数组里 1 到 3 条，每条：",
      '{"name":"模板名（2-20 字）","skeleton":{"version":1,"hook":{"type":"question","note":"一句话"},"sections":[{"role":"hook","share":0.2,"note":"一句话"}],"pacing":{"paragraphs":8,"avgParagraphChars":80,"shortSentenceRatio":0.3},"ending":{"type":"call","note":"一句话"},"imageRhythm":{"count":2,"positions":["top","middle"]},"titleStyle":"数字 + 结果"},"video":{"durationSec":45,"hookType":"question","shotCount":8,"subtitleStyle":"短句一行","cta":"收藏后照着做"},"tricks":["技巧 1","技巧 2"]}',
      "sections 至少 1 个、最多 8 个；share 是 0-1 的小数；tricks 1-8 个；video 五个字段都要有。",
    ].join("\n");
  }

  return [
    "你是中文内容编辑，负责从公开样本的结构统计里归纳「怎么写」的模板。",
    "你只看到结构统计（标题层级、段落数、图片数、开头 / 结尾类型等），看不到正文，也不要去猜具体内容。",
    "每条模板只描述：开头钩子类型、分段角色与顺序、段落节奏、结尾类型、图片节奏、标题风格和技巧标签。",
    "技巧标签要具体、可执行，例如「数字具体」「先场景后步骤」「结尾给一个动作」；不要写「吸引人」「有价值」这类空话。",
    "",
    `可选的开头 / 结尾类型：${STRUCTURE_TEXT_TYPES.join(" / ")}。`,
    `可选的分段角色：${STRUCTURE_SECTION_ROLES.join(" / ")}。`,
    "",
    "只输出一个 JSON 数组，不要代码块，不要解释。数组里 1 到 3 条，每条：",
    '{"name":"模板名（2-20 字）","skeleton":{"version":1,"hook":{"type":"question","note":"一句话"},"sections":[{"role":"hook","share":0.2,"note":"一句话"}],"pacing":{"paragraphs":8,"avgParagraphChars":80,"shortSentenceRatio":0.3},"ending":{"type":"call","note":"一句话"},"imageRhythm":{"count":2,"positions":["top","middle"]},"titleStyle":"数字 + 结果"},"tricks":["技巧 1","技巧 2"]}',
    "sections 至少 1 个、最多 8 个；share 是 0-1 的小数；tricks 1-8 个。",
  ].join("\n");
}

function generationUserMessage(
  platform: StructurePlatformId,
  samples: StructureSampleView[],
  kind: StructureKind,
): string {
  const payload = samples.map((sample) => ({
    title: sample.title,
    structure: sample.structure,
    video: sample.video,
    breakdown: sample.breakdown,
    signals: sample.signals,
  }));
  return [
    `平台：${platformLabel(platform)}`,
    `类型：${kind === "video" ? "视频" : "图文"}`,
    `样本数：${samples.length}`,
    "样本结构统计（JSON）：",
    JSON.stringify(payload),
    kind === "video"
      ? "请归纳这个平台的视频写法模板，最多 3 条，每条都要有 video 字段。"
      : "请归纳这个平台的写法模板，最多 3 条。",
  ].join("\n");
}

function platformLabel(platform: StructurePlatformId): string {
  const labels: Record<StructurePlatformId, string> = {
    xiaohongshu: "小红书",
    douyin: "抖音",
    wechat_mp: "公众号",
    bilibili: "B站",
    wechat_channels: "视频号",
  };
  return labels[platform];
}

function parseTemplateArray(raw: string): unknown[] {
  const textValue = raw.trim().replace(/^```[a-zA-Z]*\s*\n?/, "").replace(/\n?```\s*$/, "");
  const start = textValue.indexOf("[");
  const end = textValue.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) throw new Error("模型没有返回 JSON 数组");
  const parsed = JSON.parse(textValue.slice(start, end + 1)) as unknown;
  if (!Array.isArray(parsed)) throw new Error("模型返回的不是数组");
  return parsed;
}

async function callModel(
  config: LlmConfig,
  platform: StructurePlatformId,
  samples: StructureSampleView[],
  kind: StructureKind,
  fetchImpl: typeof fetch,
): Promise<string> {
  const url = `${testBaseUrl(config.provider, config.baseUrl)}/chat/completions`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: generationSystemPrompt(kind) },
        { role: "user", content: generationUserMessage(platform, samples, kind) },
      ],
      temperature: 0.4,
      max_tokens: MAX_OUTPUT_TOKENS,
      stream: false,
    }),
    signal: AbortSignal.timeout(Math.min(config.timeoutMs, GENERATION_TIMEOUT_MS)),
  });
  if (!response.ok) {
    await response.text().catch(() => "");
    throw new Error(`模型服务返回 HTTP ${response.status}`);
  }
  const payload = (await response.json().catch(() => null)) as
    | { choices?: Array<{ message?: { content?: unknown } }> }
    | null;
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("模型没有返回内容");
  return content;
}

/**
 * 把一批待归纳样本交给模型，生成 ≤3 条 draft 模板。
 * 没有样本 / 没配模型 / 失败都返回 skipped 或 failed，不写假模板；
 * 成功的模板与「样本标 used」在同一个事务里。
 */
export async function generateStructureTemplates(
  db: AppDatabase,
  actor: ActorContext,
  platform: StructurePlatformId,
  deps: GenerateTemplatesDeps = {},
  now: Date = new Date(),
): Promise<GenerateTemplatesResult> {
  const kind = deps.kind ?? "article";
  const samples = listPendingSamplesForPlatform(db, actor.sub, platform, 10, kind);
  if (samples.length === 0) {
    return {
      status: "skipped",
      reason:
        kind === "video"
          ? "这个平台还没有待归纳的视频样本，先补一条视频样本"
          : "这个平台还没有待归纳的样本，先采集一轮",
      platform,
      kind,
      templates: [],
      usedSamples: 0,
    };
  }

  let config = deps.config;
  if (!config) {
    try {
      const resolved = resolveLlmConfigWithSource(db);
      if (resolved.source === "default") {
        return {
          status: "skipped",
          reason: "还没有配置可用的模型，先到系统设置里配一个",
          platform,
          kind,
          templates: [],
          usedSamples: 0,
        };
      }
      config = resolved.config;
    } catch {
      return {
        status: "skipped",
        reason: "读取模型配置失败，稍后再试",
        platform,
        kind,
        templates: [],
        usedSamples: 0,
      };
    }
  }

  let parsed: unknown[];
  try {
    const raw = await callModel(config, platform, samples, kind, deps.fetchImpl ?? fetch);
    parsed = parseTemplateArray(raw);
  } catch (error) {
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : "模型归纳失败",
      platform,
      kind,
      templates: [],
      usedSamples: 0,
    };
  }

  const nowIso = now.toISOString();
  const batchId = ulid();
  const prepared: Array<typeof structureTemplates.$inferInsert> = [];
  const batchSeen = new Set<string>();
  for (const entry of parsed.slice(0, MAX_TEMPLATES_PER_GENERATION)) {
    if (!isRecord(entry)) continue;
    const name = text(entry.name, MAX_NAME);
    if (name.length < NAME_MIN) continue;
    if (batchSeen.has(name)) continue;
    let skeleton: StructureSkeleton;
    try {
      skeleton = normalizeSkeleton(entry.skeleton);
    } catch {
      continue;
    }
    const video = kind === "video" ? normalizeVideoFields(entry.video) : null;
    if (kind === "video" && !video) continue;
    const tricks = Array.isArray(entry.tricks)
      ? entry.tricks
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.replace(/\s+/g, " ").trim().slice(0, 20))
          .filter((item) => item.length > 0)
          .filter((item, index, list) => list.indexOf(item) === index)
          .slice(0, MAX_TRICKS)
      : [];
    if (tricks.length === 0) continue;
    batchSeen.add(name);
    prepared.push({
      id: ulid(),
      ownerSub: actor.sub,
      platform,
      kind,
      name,
      skeleton: JSON.stringify(skeleton),
      tricks: JSON.stringify(tricks),
      sourceSummary: JSON.stringify({
        platform,
        sampleTitle: samples[0]?.title ?? "",
        url: samples[0]?.url ?? "",
      }),
      videoDurationSec: video?.durationSec ?? null,
      videoHookType: video?.hookType ?? null,
      videoShotCount: video?.shotCount ?? null,
      videoSubtitleStyle: video?.subtitleStyle ?? null,
      videoCta: video?.cta ?? null,
      status: "draft",
      origin: "ai_extracted",
      sampleBatchId: batchId,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  if (prepared.length === 0) {
    return {
      status: "failed",
      reason:
        kind === "video"
          ? "模型输出没有可用的视频模板（名称、骨架、video 字段或技巧不合格）"
          : "模型输出没有可用的模板（名称、骨架或技巧不合格）",
      platform,
      kind,
      templates: [],
      usedSamples: 0,
    };
  }

  db.transaction((tx) => {
    const database = tx as unknown as AppDatabase;
    for (const row of prepared) database.insert(structureTemplates).values(row).run();
    markStructureSamplesUsed(
      database,
      actor.sub,
      samples.map((sample) => sample.id),
      nowIso,
    );
    writeAudit(database, {
      actor,
      action: "structure.template.generate",
      targetType: "structure_template_batch",
      targetId: batchId,
      detail: {
        platform,
        kind,
        count: prepared.length,
        usedSamples: samples.length,
        names: prepared.map((row) => row.name),
      },
      createdAt: nowIso,
    });
  });

  return {
    status: "ok",
    reason: null,
    platform,
    kind,
    templates: listStructureTemplates(db, actor.sub, { platform, status: "draft", kind })
      .filter((item) => item.sampleBatchId === batchId)
      .map((item) => item),
    usedSamples: samples.length,
  };
}

/** 页面用：确认样本视图里有可用的结构统计（视频样本看 video 字段）。 */
export function sampleHasStructure(sample: StructureSampleView): boolean {
  return sample.kind === "video" ? sample.video !== null : sample.structure !== null;
}
