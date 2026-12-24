# KnowFlow Plugin Skill

## Overview

This skill provides integration with KnowFlow, a standalone schema-flexible knowledge base platform with native chunked RAG retrieval. The plugin enables OpenClaw agents to record structured items, search by keyword/attribute, list recent items, fetch by ID, and query semantic RAG chunks.

## Configuration

| Parameter | Environment Variable | Type | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `baseUrl` | `KNOWFLOW_API_URL` | string | `http://localhost:3000` | KnowFlow API base URL |
| `retrievalApiKey` | `KNOWFLOW_RETRIEVAL_API_KEY` | string | `""` | Bearer token for `POST /api/v1/retrieval` |
| `knowledgeId` | `KNOWFLOW_KNOWLEDGE_ID` | string | `""` | Default `knowledge_id` collection for retrieval |

```json
{
  "plugins": {
    "knowflow": {
      "baseUrl": "http://localhost:3000",
      "retrievalApiKey": "<token>",
      "knowledgeId": "engineering"
    }
  }
}
```

## Available Tools

### 1. `knowflow_record`

Create a KnowFlow knowledge item with OpenClaw attributes. Inline document content is stored in `content_text` (indexed by native RAG); optional backing file paths or URLs go into `filePath`.

**Parameters:** `name` (required), `projectId` (required), `type` (`requirement` / `code` / `test` / `document` / `flow_record`, default `document`), `summary`, `content`, `filePath`, `agent`, `foldLevel` (`1`–`3`, default `3`).

### 2. `knowflow_search`

Search KnowFlow items by keyword or dynamic Key-Value filter (`GET /api/v1/items/search`).

**Parameters:** `query`, `key`, `keyValue`, `sort` (`recent` / `rating` / `name`), `page`, `pageSize`.

### 3. `knowflow_list`

List recent KnowFlow knowledge items (`GET /api/v1/items/search?sort=recent`).

**Parameters:** `limit` (default `20`, max `100`).

### 4. `knowflow_get`

Get a single KnowFlow item by ID (`GET /api/v1/items/{id}`).

**Parameters:** `id` (required).

### 5. `knowflow_retrieve`

Run semantic chunked RAG retrieval via the standard Dify External Knowledge API (`POST /api/v1/retrieval`, default-deny Bearer authentication).

**Parameters:** `query` (required), `knowledgeId` (optional if configured), `topK` (`1`–`8`, default `3`), `scoreThreshold` (`0`–`1`, default `0`), `kinds` (optional string array), `domains` (optional string array), `apiKey` (optional Bearer token override).

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/items` | Create knowledge item (`content_text` + attributes) |
| `PUT` | `/api/v1/plugins/knowflow_openclaw/items/{id}/openclaw` | Set OpenClaw metadata attributes |
| `GET` | `/api/v1/items/search` | Keyword / attribute search and listing |
| `GET` | `/api/v1/items/{id}` | Fetch item by ID |
| `POST` | `/api/v1/retrieval` | Read-only semantic chunked RAG retrieval (Bearer auth) |
