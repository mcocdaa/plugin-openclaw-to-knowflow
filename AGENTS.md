# knowflow_openclaw OpenClaw Plugin — Agent Notes

Thin zero-dependency TypeScript OpenClaw extension bridging OpenClaw agents to the KnowFlow REST API (`/api/v1/*`).

## Parent Workspace Check (Read First)

Directory-based rule loaders stop at `.git`. Before changing API routes, item attribute semantics, or external retrieval contracts, locate and read the parent `KnowFlow` repository's `AGENTS.md` and `docs/README.md`:

```bash
git rev-parse --show-superproject-working-tree
```

When mounted inside `KnowFlow`, read `<superproject>/AGENTS.md` and `<superproject>/docs/README.md` (especially `docs/architecture/native-rag.md#part-i-user-design`) first.

## Architecture & Invariants

- **Strict API contract**: `knowflow_record` keeps inline text in `content_text` (never in `attributes.file_path`, which is reserved for real file paths/URLs and skipped by RAG indexing).
- **Default-deny semantic retrieval**: `knowflow_retrieve` calls `POST /api/v1/retrieval` (Dify External Knowledge API) with `Authorization: Bearer <token>`, bounded `top_k` (`1..8`), and `score_threshold` (`0..1`).
- **URL & network safety**: Always normalize `baseUrl` via `normalizeBaseUrl()`, escape path parameters with `encodeURIComponent()`, and enforce `AbortSignal.timeout()` on every `fetch()`.
- **Single source entrypoint**: Both `package.json` `main` and `openclaw.extensions` point to `./src/index.ts`; `npm run build` verifies strict `tsc` compilation.

## Commands

```bash
npm run build   # Strict TypeScript compilation (tsc)
npm test        # Compile and run node --test contract suite
```
