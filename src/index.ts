/**
 * KnowFlow OpenClaw Plugin
 * Registers 5 agent tools for KnowFlow knowledge management and native RAG retrieval.
 */

export const DEFAULT_BASE_URL = "http://localhost:3000";
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const MAX_RETRIEVAL_TOP_K = 8;
export const DEFAULT_RETRIEVAL_TOP_K = 3;
export const ARCHIVE_TYPES = [
  "requirement",
  "code",
  "test",
  "document",
  "flow_record",
] as const;

export type ArchiveType = (typeof ARCHIVE_TYPES)[number];

export interface PluginLogger {
  info?: (msg: string) => void;
  warn?: (msg: string) => void;
  error?: (msg: string) => void;
}

export interface KnowFlowPluginConfig {
  baseUrl?: string;
  retrievalApiKey?: string;
  knowledgeId?: string;
  timeoutMs?: number;
}

export interface PluginToolResult {
  content: Array<{ type: "text"; text: string }>;
}

export interface PluginToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (id: string, params?: Record<string, unknown>) => Promise<PluginToolResult>;
}

export interface OpenClawPluginApi {
  logger?: PluginLogger;
  config?: KnowFlowPluginConfig;
  getConfig?: () => KnowFlowPluginConfig | undefined;
  registerTool: (tool: PluginToolDefinition) => void;
}

export interface ApiRequestOptions {
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

interface ItemEnvelope {
  data?: { item?: { id?: string } };
  item?: { id?: string };
}

interface DataEnvelope {
  data?: unknown;
}

interface MetadataConditionEntry {
  name: "kind" | "domains";
  comparison_operator: "in";
  value: string[];
}

/**
 * Normalize a KnowFlow base URL by trimming whitespace and stripping trailing slashes.
 */
export function normalizeBaseUrl(raw?: string | null): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) {
    return DEFAULT_BASE_URL;
  }
  return trimmed.replace(/\/+$/, "") || DEFAULT_BASE_URL;
}

/**
 * Resolve plugin configuration with environment fallbacks.
 */
export function resolvePluginConfig(
  api: OpenClawPluginApi,
  env: NodeJS.ProcessEnv = process.env
): { baseUrl: string; retrievalApiKey: string; knowledgeId: string; timeoutMs: number } {
  let cfg: KnowFlowPluginConfig = {};
  try {
    cfg = api.getConfig?.() || api.config || {};
  } catch {
    cfg = api.config || {};
  }

  const baseUrl = normalizeBaseUrl(cfg.baseUrl || env.KNOWFLOW_API_URL);
  const retrievalApiKey = (cfg.retrievalApiKey || env.KNOWFLOW_RETRIEVAL_API_KEY || "").trim();
  const knowledgeId = (cfg.knowledgeId || env.KNOWFLOW_KNOWLEDGE_ID || "").trim();
  const timeoutMs =
    typeof cfg.timeoutMs === "number" && Number.isFinite(cfg.timeoutMs) && cfg.timeoutMs > 0
      ? cfg.timeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;

  return { baseUrl, retrievalApiKey, knowledgeId, timeoutMs };
}

/**
 * HTTP request helper for the KnowFlow REST API with strict timeout enforcement.
 */
export async function apiRequest<T = unknown>(
  baseUrl: string,
  method: string,
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${normalizeBaseUrl(baseUrl)}${normalizedPath}`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  const init: RequestInit = {
    method,
    headers,
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
  };
  if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(url, init);
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`KnowFlow API error ${response.status}: ${errorText}`);
  }
  return (await response.json()) as T;
}

function asNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${fieldName} must be a non-empty string`);
  }
  return value.trim();
}

function asOptionalString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asOptionalStringList(value: unknown, fieldName: string): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${fieldName} must be an array of strings`);
  }
  const normalized = value
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => entry.trim());
  if (normalized.length !== value.length) {
    throw new Error(`${fieldName} must contain only non-empty strings`);
  }
  return Array.from(new Set(normalized));
}

function unwrapData(payload: unknown): unknown {
  if (payload && typeof payload === "object" && "data" in payload) {
    const wrapped = payload as DataEnvelope;
    if (wrapped.data !== undefined) {
      return wrapped.data;
    }
  }
  return payload;
}

function textResult(payload: unknown): PluginToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

/**
 * Plugin entry point — standard OpenClaw format.
 */
export default function registerKnowFlowPlugin(api: OpenClawPluginApi): void {
  api.logger?.info?.("[knowflow] KnowFlow plugin loading...");

  // Tool 1: knowflow_record
  api.registerTool({
    name: "knowflow_record",
    description:
      "Create a KnowFlow knowledge item with OpenClaw attributes. Stores inline body in content_text and optional filePath separately.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Item name" },
        projectId: { type: "string", description: "OpenClaw project ID" },
        type: {
          type: "string",
          enum: [...ARCHIVE_TYPES],
          description:
            "Archive type: requirement / code / test / document / flow_record",
          default: "document",
        },
        summary: { type: "string", description: "One-line summary" },
        content: { type: "string", description: "Inline document body (stored in content_text)" },
        filePath: { type: "string", description: "Optional backing file path or URL" },
        agent: { type: "string", description: "Source agent ID" },
        foldLevel: {
          type: "number",
          description: "Fold level 1-3 (1=summary only, 3=full)",
          default: 3,
        },
      },
      required: ["name", "projectId"],
    },
    async execute(_id: string, params: Record<string, unknown> = {}) {
      const { baseUrl, timeoutMs } = resolvePluginConfig(api);
      const name = asNonEmptyString(params.name, "name");
      const projectId = asNonEmptyString(params.projectId, "projectId");
      const rawType = asOptionalString(params.type) || "document";
      if (!ARCHIVE_TYPES.includes(rawType as ArchiveType)) {
        throw new Error(`type must be one of: ${ARCHIVE_TYPES.join(", ")}`);
      }
      const type = rawType as ArchiveType;
      const summary = asOptionalString(params.summary);
      const content = typeof params.content === "string" ? params.content : "";
      const filePath = asOptionalString(params.filePath);
      const agent = asOptionalString(params.agent);
      const foldLevel = params.foldLevel === undefined ? 3 : Number(params.foldLevel);
      if (!Number.isInteger(foldLevel) || foldLevel < 1 || foldLevel > 3) {
        throw new Error("foldLevel must be an integer between 1 and 3");
      }

      const attributes: Record<string, unknown> = {
        name,
        file_path: filePath,
        file_type: filePath ? "text/plain" : "text/markdown",
        openclaw_project_id: projectId,
        openclaw_archive_type: type,
        openclaw_fold_level: foldLevel,
        openclaw_agent_source: agent,
        openclaw_summary: summary,
      };
      if (content) {
        attributes.content_text = content;
      }

      const createPayload: Record<string, unknown> = {
        name,
        category_name: "openclaw_category",
        attributes,
      };
      if (content) {
        createPayload.content_text = content;
      }
      if (summary) {
        createPayload.summary = summary;
      }

      const createResult = await apiRequest<ItemEnvelope>(baseUrl, "POST", "/api/v1/items", {
        body: createPayload,
        timeoutMs,
      });

      const itemId = createResult.data?.item?.id ?? createResult.item?.id;
      if (!itemId) {
        throw new Error("KnowFlow API response missing created item ID");
      }

      await apiRequest(
        baseUrl,
        "PUT",
        `/api/v1/plugins/knowflow_openclaw/items/${encodeURIComponent(itemId)}/openclaw`,
        {
          body: {
            openclaw_project_id: projectId,
            openclaw_archive_type: type,
            openclaw_fold_level: foldLevel,
            openclaw_agent_source: agent,
            openclaw_summary: summary,
            openclaw_flow_id: "",
          },
          timeoutMs,
        }
      );

      return textResult({
        success: true,
        item_id: itemId,
        name,
        project_id: projectId,
        archive_type: type,
        summary,
      });
    },
  });

  // Tool 2: knowflow_search
  api.registerTool({
    name: "knowflow_search",
    description:
      "Search KnowFlow knowledge items by keyword, key field, or key value.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword" },
        key: { type: "string", description: "Filter by key field name" },
        keyValue: { type: "string", description: "Filter by key field value" },
        sort: { type: "string", description: "Sort: recent / rating / name", default: "recent" },
        page: { type: "number", description: "Page number", default: 1 },
        pageSize: { type: "number", description: "Items per page", default: 20 },
      },
    },
    async execute(_id: string, params: Record<string, unknown> = {}) {
      const { baseUrl, timeoutMs } = resolvePluginConfig(api);
      const qs = new URLSearchParams();
      const query = asOptionalString(params.query);
      const key = asOptionalString(params.key);
      const keyValue = asOptionalString(params.keyValue);
      const sort = asOptionalString(params.sort) || "recent";
      const page = Number(params.page ?? 1);
      const pageSize = Number(params.pageSize ?? 20);

      if (query) qs.set("q", query);
      if (key) qs.set("key", key);
      if (keyValue) qs.set("key_value", keyValue);
      qs.set("sort", sort);
      qs.set("page", String(Number.isInteger(page) && page >= 1 ? page : 1));
      qs.set("page_size", String(Number.isInteger(pageSize) && pageSize >= 1 ? pageSize : 20));

      const result = await apiRequest(baseUrl, "GET", `/api/v1/items/search?${qs.toString()}`, {
        timeoutMs,
      });
      return textResult(unwrapData(result));
    },
  });

  // Tool 3: knowflow_list
  api.registerTool({
    name: "knowflow_list",
    description: "List recent KnowFlow knowledge items.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max items to return", default: 20 },
      },
    },
    async execute(_id: string, params: Record<string, unknown> = {}) {
      const { baseUrl, timeoutMs } = resolvePluginConfig(api);
      const rawLimit = Number(params.limit ?? 20);
      const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 20;
      const result = await apiRequest(
        baseUrl,
        "GET",
        `/api/v1/items/search?sort=recent&page_size=${limit}`,
        { timeoutMs }
      );
      return textResult(unwrapData(result));
    },
  });

  // Tool 4: knowflow_get
  api.registerTool({
    name: "knowflow_get",
    description: "Get a single KnowFlow knowledge item by its ID.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Item ID" },
      },
      required: ["id"],
    },
    async execute(_id: string, params: Record<string, unknown> = {}) {
      const { baseUrl, timeoutMs } = resolvePluginConfig(api);
      const itemId = asNonEmptyString(params.id, "id");
      const result = await apiRequest(
        baseUrl,
        "GET",
        `/api/v1/items/${encodeURIComponent(itemId)}`,
        { timeoutMs }
      );
      return textResult(unwrapData(result));
    },
  });

  // Tool 5: knowflow_retrieve (Dify External Knowledge API: POST /api/v1/retrieval)
  api.registerTool({
    name: "knowflow_retrieve",
    description:
      "Run semantic chunked RAG retrieval against KnowFlow via POST /api/v1/retrieval (Dify External Knowledge API).",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural language retrieval query" },
        knowledgeId: {
          type: "string",
          description: "Authorized knowledge_id collection (falls back to plugin config)",
        },
        topK: {
          type: "number",
          description: "Max chunks to return (integer 1-8, default 3)",
          default: DEFAULT_RETRIEVAL_TOP_K,
        },
        scoreThreshold: {
          type: "number",
          description: "Minimum similarity score in [0, 1] (default 0)",
          default: 0,
        },
        kinds: {
          type: "array",
          items: { type: "string" },
          description: "Optional document kind filter (e.g. ['markdown', 'pdf'])",
        },
        domains: {
          type: "array",
          items: { type: "string" },
          description: "Optional domain tag filter",
        },
        apiKey: {
          type: "string",
          description: "Optional Bearer token override for retrieval endpoint",
        },
      },
      required: ["query"],
    },
    async execute(_id: string, params: Record<string, unknown> = {}) {
      const cfg = resolvePluginConfig(api);
      const query = asNonEmptyString(params.query, "query");
      const knowledgeId = asOptionalString(params.knowledgeId) || cfg.knowledgeId;
      if (!knowledgeId) {
        throw new Error("knowledgeId is required (pass knowledgeId or configure plugin knowledgeId)");
      }
      const token = asOptionalString(params.apiKey) || cfg.retrievalApiKey;
      if (!token) {
        throw new Error(
          "retrievalApiKey is required for POST /api/v1/retrieval (pass apiKey or set KNOWFLOW_RETRIEVAL_API_KEY)"
        );
      }

      const topK =
        params.topK === undefined ? DEFAULT_RETRIEVAL_TOP_K : Number(params.topK);
      if (!Number.isInteger(topK) || topK < 1 || topK > MAX_RETRIEVAL_TOP_K) {
        throw new Error(`topK must be an integer between 1 and ${MAX_RETRIEVAL_TOP_K}`);
      }

      const scoreThreshold =
        params.scoreThreshold === undefined ? 0 : Number(params.scoreThreshold);
      if (!Number.isFinite(scoreThreshold) || scoreThreshold < 0 || scoreThreshold > 1) {
        throw new Error("scoreThreshold must be a finite number in [0, 1]");
      }

      const kinds = asOptionalStringList(params.kinds, "kinds");
      const domains = asOptionalStringList(params.domains, "domains");
      const conditions: MetadataConditionEntry[] = [];
      if (kinds.length > 0) {
        conditions.push({ name: "kind", comparison_operator: "in", value: kinds });
      }
      if (domains.length > 0) {
        conditions.push({ name: "domains", comparison_operator: "in", value: domains });
      }

      const payload: Record<string, unknown> = {
        knowledge_id: knowledgeId,
        query,
        retrieval_setting: {
          top_k: topK,
          score_threshold: scoreThreshold,
        },
      };
      if (conditions.length > 0) {
        payload.metadata_condition = {
          logical_operator: "and",
          conditions,
        };
      }

      const result = await apiRequest(cfg.baseUrl, "POST", "/api/v1/retrieval", {
        body: payload,
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: cfg.timeoutMs,
      });

      return textResult(result);
    },
  });

  api.logger?.info?.("[knowflow] KnowFlow plugin loaded: 5 tools registered");
}
