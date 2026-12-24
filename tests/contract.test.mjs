import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import registerKnowFlowPlugin, {
  normalizeBaseUrl,
  resolvePluginConfig,
  apiRequest,
} from "../dist/index.js";

async function withMockServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function loadTools(config = {}) {
  const tools = new Map();
  registerKnowFlowPlugin({
    getConfig: () => config,
    registerTool: (tool) => tools.set(tool.name, tool),
  });
  return tools;
}

test("normalizeBaseUrl strips trailing slashes and handles empty inputs", () => {
  assert.equal(normalizeBaseUrl("http://localhost:3000///"), "http://localhost:3000");
  assert.equal(normalizeBaseUrl("  https://kb.example.com/api/  "), "https://kb.example.com/api");
  assert.equal(normalizeBaseUrl(""), "http://localhost:3000");
  assert.equal(normalizeBaseUrl(undefined), "http://localhost:3000");
});

test("resolvePluginConfig applies config and env fallbacks", () => {
  const resolved = resolvePluginConfig(
    { getConfig: () => ({ baseUrl: "http://kb.local:3000/" }), registerTool: () => {} },
    { KNOWFLOW_RETRIEVAL_API_KEY: "env-tok", KNOWFLOW_KNOWLEDGE_ID: "kb-main" }
  );
  assert.equal(resolved.baseUrl, "http://kb.local:3000");
  assert.equal(resolved.retrievalApiKey, "env-tok");
  assert.equal(resolved.knowledgeId, "kb-main");
});

test("plugin registers all 5 tools including semantic RAG retrieval", () => {
  const tools = loadTools();
  assert.deepEqual(Array.from(tools.keys()), [
    "knowflow_record",
    "knowflow_search",
    "knowflow_list",
    "knowflow_get",
    "knowflow_retrieve",
  ]);
});

test("knowflow_record stores inline content in content_text instead of misusing attributes.file_path", async () => {
  const requests = [];

  await withMockServer(
    async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      requests.push({
        method: req.method,
        url: req.url,
        body: rawBody ? JSON.parse(rawBody) : null,
      });

      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.method === "POST" && req.url === "/api/v1/items") {
        res.end(JSON.stringify({ data: { item: { id: "item/42" } } }));
        return;
      }
      res.end(JSON.stringify({ data: { ok: true } }));
    },
    async (baseUrl) => {
      const tools = loadTools({ baseUrl: `${baseUrl}///` });
      const result = await tools.get("knowflow_record").execute("call-1", {
        name: "Architecture Notes",
        projectId: "proj-alpha",
        type: "document",
        summary: "Core boundaries",
        content: "# Heading\nDetailed inline body text",
        agent: "coding-agent",
        foldLevel: 2,
      });

      const parsed = JSON.parse(result.content[0].text);
      assert.equal(parsed.success, true);
      assert.equal(parsed.item_id, "item/42");

      assert.equal(requests.length, 2);
      assert.equal(requests[0].url, "/api/v1/items");
      assert.equal(requests[0].body.content_text, "# Heading\nDetailed inline body text");
      assert.equal(requests[0].body.attributes.content_text, "# Heading\nDetailed inline body text");
      assert.equal(requests[0].body.attributes.file_path, "");
      assert.equal(requests[0].body.attributes.openclaw_project_id, "proj-alpha");

      assert.equal(requests[1].method, "PUT");
      assert.equal(
        requests[1].url,
        "/api/v1/plugins/knowflow_openclaw/items/item%2F42/openclaw"
      );
    }
  );
});

test("knowflow_get applies encodeURIComponent to params.id", async () => {
  let seenUrl = "";

  await withMockServer(
    (req, res) => {
      seenUrl = req.url;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: { item: { id: "a/../b?x=1" } } }));
    },
    async (baseUrl) => {
      const tools = loadTools({ baseUrl: `${baseUrl}/` });
      await tools.get("knowflow_get").execute("call-2", { id: "a/../b?x=1" });
      assert.equal(seenUrl, "/api/v1/items/a%2F..%2Fb%3Fx%3D1");
    }
  );
});

test("knowflow_retrieve calls POST /api/v1/retrieval with Bearer auth, bounds, and metadata filters", async () => {
  let seenAuth = "";
  let seenPath = "";
  let seenBody = null;

  await withMockServer(
    async (req, res) => {
      seenAuth = req.headers.authorization;
      seenPath = req.url;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      seenBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          records: [
            {
              title: "Native RAG",
              content: "Chunk content",
              score: 0.91,
              metadata: { document_id: "doc-1", kind: "markdown", domains: ["architecture"] },
            },
          ],
        })
      );
    },
    async (baseUrl) => {
      const tools = loadTools({
        baseUrl: `${baseUrl}/`,
        retrievalApiKey: "secret-retrieval-token",
        knowledgeId: "default-kb",
      });

      const result = await tools.get("knowflow_retrieve").execute("call-3", {
        query: "how does chunking work?",
        topK: 5,
        scoreThreshold: 0.25,
        kinds: ["markdown"],
        domains: ["architecture"],
      });

      assert.equal(seenPath, "/api/v1/retrieval");
      assert.equal(seenAuth, "Bearer secret-retrieval-token");
      assert.deepEqual(seenBody, {
        knowledge_id: "default-kb",
        query: "how does chunking work?",
        retrieval_setting: { top_k: 5, score_threshold: 0.25 },
        metadata_condition: {
          logical_operator: "and",
          conditions: [
            { name: "kind", comparison_operator: "in", value: ["markdown"] },
            { name: "domains", comparison_operator: "in", value: ["architecture"] },
          ],
        },
      });
      const parsed = JSON.parse(result.content[0].text);
      assert.equal(parsed.records.length, 1);
      assert.equal(parsed.records[0].title, "Native RAG");

      // Bounds validation
      await assert.rejects(
        () => tools.get("knowflow_retrieve").execute("call-4", { query: "q", topK: 9 }),
        /between 1 and 8/
      );
      await assert.rejects(
        () => tools.get("knowflow_retrieve").execute("call-5", { query: "q", scoreThreshold: 1.5 }),
        /\[0, 1\]/
      );
    }
  );
});

test("apiRequest enforces AbortSignal.timeout on stalled servers", async () => {
  await withMockServer(
    (_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{}");
      }, 250);
    },
    async (baseUrl) => {
      await assert.rejects(
        () => apiRequest(baseUrl, "GET", "/api/v1/items", { timeoutMs: 30 }),
        (err) => err && (err.name === "TimeoutError" || err.name === "AbortError")
      );
    }
  );
});
