import { DomainError, ValidationError } from "../../domain/errors";
import type { Session } from "../ports/session";
import type { AppDatabase } from "../db/client";
import { toActor } from "../authz";
import { listObjectContent } from "../services/content-service";
import {
  getGraphNeighborhood,
  listEntityDocuments,
  listGraphLabels,
  type GraphOptions,
} from "../services/graph-service";
import {
  exportKnowledgePack,
  parseMinLevel,
  type ExportKnowledgePackOptions,
} from "../services/knowledge-pack-service";
import { readLifecycleQueueStatus } from "../services/lifecycle-service";
import { getObject, listObjects, parseListObjectsQuery } from "../services/object-service";
import { parseSearchQuery, searchContent, type SearchOptions } from "../services/search-service";
import {
  isAgentToolName,
  type AgentToolName,
  agentToolNames,
} from "./contract";

/**
 * 把一次工具调用转到现有只读服务。
 *
 * 归属只认会话里的 sub。请求体里的 ownerSub 不参与过滤。
 * 权限由 HTTP 层检查；这里保证读的是该用户自己的数据。
 */

export interface AgentToolCall {
  tool: AgentToolName;
  input: Record<string, unknown>;
}

export interface AgentToolDeps {
  search?: SearchOptions;
  graph?: GraphOptions;
  env?: Record<string, string | undefined>;
  now?: Date;
}

const LIST_FIELDS = [
  "library",
  "status",
  "aiStatus",
  "valueLevel",
  "q",
  "category",
  "tag",
  "sort",
  "limit",
  "offset",
  "archived",
  "added",
] as const;

export function parseAgentToolCall(body: unknown): AgentToolCall {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationError("请求体必须是 JSON 对象");
  }

  const record = body as Record<string, unknown>;
  const tool = record.tool;

  if (typeof tool !== "string" || tool.trim() === "") {
    throw new ValidationError("tool 必须是工具名", {
      field: "tool",
      allowed: [...agentToolNames],
    });
  }

  if (!isAgentToolName(tool)) {
    throw new DomainError("UNKNOWN_TOOL", `未知工具：${tool}`, {
      tool,
      allowed: [...agentToolNames],
    });
  }

  if (record.input === undefined) {
    return { tool, input: {} };
  }

  if (!record.input || typeof record.input !== "object" || Array.isArray(record.input)) {
    throw new ValidationError("input 必须是 JSON 对象", { field: "input" });
  }

  return { tool, input: record.input as Record<string, unknown> };
}

export async function invokeAgentTool(
  db: AppDatabase,
  session: Session,
  call: AgentToolCall,
  deps: AgentToolDeps = {},
): Promise<unknown> {
  switch (call.tool) {
    case "search":
      return searchContent(
        db,
        session.sub,
        parseSearchQuery(searchParams(call.input, ["q", "limit", "library", "threshold", "mode"])),
        deps.search ?? {},
      );
    case "get_asset":
      return readAsset(db, session.sub, requiredId(call.input));
    case "list_assets":
      return listObjects(db, {
        ...parseListObjectsQuery(listAssetParams(call.input), deps.now),
        ownerSub: session.sub,
        type: "asset",
      });
    case "list_asset_content": {
      const asset = await readAsset(db, session.sub, requiredId(call.input));
      return listObjectContent(db, session.sub, asset.id);
    }
    case "query_graph":
      return getGraphNeighborhood(db, session.sub, requiredLabel(call.input), {
        ...(deps.graph ?? {}),
        ...optionalDepth(call.input),
        maxNodes: optionalGraphNumber(call.input, "maxNodes"),
      });
    case "list_graph_labels":
      return { labels: await listGraphLabels(db, session.sub, deps.graph ?? {}) };
    case "list_graph_documents":
      return listEntityDocuments(db, session.sub, requiredLabel(call.input), deps.graph ?? {});
    case "get_knowledge_pack":
      return exportKnowledgePack(db, toActor(session), knowledgePackOptions(call.input, deps));
    case "get_lifecycle_status":
      return readLifecycleQueueStatus(db, session.sub, { env: deps.env ?? process.env });
    default: {
      const neverTool: never = call.tool;
      throw new DomainError("UNKNOWN_TOOL", `未知工具：${String(neverTool)}`);
    }
  }
}

async function readAsset(db: AppDatabase, ownerSub: string, id: string) {
  const object = await getObject(db, ownerSub, id);
  if (object.type !== "asset") {
    throw new DomainError("NOT_AN_ASSET", "该对象不是资产", { id, type: object.type });
  }
  return object;
}

function knowledgePackOptions(
  input: Record<string, unknown>,
  deps: AgentToolDeps,
): ExportKnowledgePackOptions {
  const minLevel = optionalString(input, "minLevel");
  const graph = optionalString(input, "graph");
  const graphLabel = optionalString(input, "graphLabel");
  const env = deps.env ?? process.env;
  const configured = Boolean(env.LIGHTRAG_BASE_URL?.trim());
  const lightrag =
    graph === "local" || (!graphLabel && !configured)
      ? ({ mode: "skip" } as const)
      : ({ mode: "try", label: graphLabel ?? undefined } as const);

  return {
    minLevel: parseMinLevel(minLevel),
    ...(deps.now ? { now: deps.now } : {}),
    lightrag,
  };
}

function listAssetParams(input: Record<string, unknown>): URLSearchParams {
  if ("type" in input && input.type !== undefined && input.type !== "asset") {
    throw new ValidationError("list_assets 只列出资产", {
      field: "type",
      allowed: ["asset"],
    });
  }

  const params = new URLSearchParams();
  for (const field of LIST_FIELDS) {
    const raw = input[field];
    if (raw === undefined || raw === null || raw === "") continue;
    if (field === "archived") {
      params.set(field, archivedParam(raw));
      continue;
    }
    if (typeof raw === "number" && Number.isFinite(raw)) {
      params.set(field, String(raw));
      continue;
    }
    if (typeof raw !== "string") {
      throw new ValidationError(`${field} 取值非法`, { field });
    }
    params.set(field, raw);
  }
  return params;
}

function archivedParam(value: unknown): string {
  if (value === true) return "true";
  if (value === false) return "false";
  if (value === "true" || value === "false" || value === "only") return value;
  throw new ValidationError("archived 取值非法", {
    field: "archived",
    allowed: ["true", "false", "only"],
  });
}

function searchParams(
  input: Record<string, unknown>,
  fields: readonly string[],
): URLSearchParams {
  const params = new URLSearchParams();
  for (const field of fields) {
    const raw = input[field];
    if (raw === undefined || raw === null || raw === "") continue;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      params.set(field, String(raw));
      continue;
    }
    if (typeof raw !== "string") {
      throw new ValidationError(`${field} 取值非法`, { field });
    }
    params.set(field, raw);
  }
  return params;
}

function requiredId(input: Record<string, unknown>): string {
  const id = input.id;
  if (typeof id !== "string" || id.trim() === "") {
    throw new ValidationError("id 不能为空", { field: "id" });
  }
  return id;
}

function requiredLabel(input: Record<string, unknown>): string {
  const label = input.label;
  if (typeof label !== "string") {
    throw new ValidationError("实体名称不能为空", { field: "label" });
  }
  return label;
}

function optionalString(input: Record<string, unknown>, field: string): string | null {
  const value = input[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new ValidationError(`${field} 必须是字符串`, { field });
  }
  return value;
}

function optionalDepth(input: Record<string, unknown>): { depth?: number } {
  const value = input.depth;
  if (value === undefined || value === null || value === "") return {};
  return { depth: finiteNumber(value, "depth") };
}

function optionalGraphNumber(
  input: Record<string, unknown>,
  field: "maxNodes",
): number | undefined {
  const value = input[field];
  if (value === undefined || value === null || value === "") return undefined;
  return finiteNumber(value, field);
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new ValidationError(`${field} 必须是数字`, { field });
}
