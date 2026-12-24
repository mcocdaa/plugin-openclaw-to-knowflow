# KnowFlow OpenClaw Plugin

Zero-dependency TypeScript OpenClaw extension connecting OpenClaw agents to a KnowFlow instance for structured recording, keyword search, item lookup, and semantic RAG retrieval.

## Configuration

Configure the plugin in OpenClaw (`openclaw.plugin.json`) or via environment variables:

| Key | Environment Variable | Default | Description |
| :--- | :--- | :--- | :--- |
| `baseUrl` | `KNOWFLOW_API_URL` | `http://localhost:3000` | KnowFlow backend base URL |
| `retrievalApiKey` | `KNOWFLOW_RETRIEVAL_API_KEY` | `""` | Bearer token for `POST /api/v1/retrieval` |
| `knowledgeId` | `KNOWFLOW_KNOWLEDGE_ID` | `""` | Default `knowledge_id` for semantic retrieval |

## Registered Tools

- `knowflow_record` — Create a knowledge item (`content_text` + optional `filePath`) and apply OpenClaw metadata attributes.
- `knowflow_search` — Search items by keyword or dynamic Key-Value filter (`GET /api/v1/items/search`).
- `knowflow_list` — List recent knowledge items.
- `knowflow_get` — Fetch a single knowledge item by ID (`GET /api/v1/items/{id}`).
- `knowflow_retrieve` — Run semantic chunked RAG retrieval via `POST /api/v1/retrieval` (Dify External Knowledge API).

## Development & Verification

```bash
npm ci
npm run build   # Verify strict TypeScript compilation
npm test        # Run node --test contract suite
```
