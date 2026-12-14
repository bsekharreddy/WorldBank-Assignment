# Fieldnote — regional planning assistant

A small evidence-led planning workspace. Enter a country briefing, inspect the retrieved material, edit the suggested priorities, and generate a streamed recommendation. The fictional Solana scenario is built in. There is no login, deployment or live search.

## Run locally

Requirements: Node.js **22.16 or later**, npm, and either an OpenAI-compatible hosted model account or a local model such as Ollama. The frontend is Next.js (TypeScript); the backend is Node.js (TypeScript, using the native HTTP server and fetch). The index requires no model, database or API key.

From the repository root:

```bash
npm install
npm run index
```

Copy `.env.example` to `.env` in the **repository root**. On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

On macOS/Linux: `cp .env.example .env`.

For OpenAI, set `LLM_API_KEY` to your own key and keep `LLM_BASE_URL=https://api.openai.com/v1` and `LLM_MODEL=gpt-4o-mini` (or a model available to your account). API usage may cost money. For a local model, install Ollama, pull a model such as `llama3.2`, start the Ollama service, and change `.env` to:

```dotenv
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_MODEL=llama3.2
LLM_API_KEY=
PORT=4000
```

Start the two services in separate terminals, both from the repository root:

```bash
# Terminal 1
npm run backend

# Terminal 2
npm run frontend
```

Open **http://localhost:3000**. Click **Load example**, then **Analyze briefing**. Edit the priorities if needed, select **Generate recommendations**, and try a follow-up. The frontend proxies `/api/*` to the backend at `127.0.0.1:4000`. If changing the backend port, also set `BACKEND_URL` in the frontend process environment before starting it. Never put API keys in `NEXT_PUBLIC_*` variables.

```bash
npm test           # retrieval, API integration and SSE client tests
npm run typecheck  # backend and frontend TypeScript checks
npm run build      # production frontend build
npm run start --workspace frontend  # serve production frontend after build
```

Analysis works without a model key. Generation intentionally fails with a useful configuration error if the model is unavailable; it does not substitute canned recommendations.

## Design and architecture

```text
Browser / Next.js (client-side workflow)
       |  POST + fetch ReadableStream / SSE
       v
Next.js same-origin rewrite
       |
       v
Node HTTP API ------------------> curated JSON index (BM25 + topic/region metadata)
  | /api/analyze: rules + retrieval    ^
  | /api/generate: retrieval           | npm run index
  v                                    |
Provider interface -> OpenAI-compatible API       raw reference documents + curation rules
```

The three-stage workspace keeps the briefing, priority review and output together. The user sees the exact passages chosen for analysis and the separate list supplied to each model call. Priorities are ordinary editable text, not hidden prompt settings. Follow-ups retain successful conversation turns only, with bounded history. Input changes cancel active work and invalidate stale results. A stopped or interrupted generation retains partial text marked incomplete; a retry gets a new run ID and starts a fresh response, rather than appending to partial content. Editing priorities invalidates prior answers. Markdown is rendered with raw HTML, model-generated clickable links and remote images disabled. Native controls, keyboard focus, status announcements and responsive layout support accessibility.

The two endpoints follow the assignment's event contract. Analysis emits both progress steps, references, priorities and a terminal event. Generation emits references first, deltas, then one terminal event. Events use monotonically increasing sequence numbers and a request-specific run ID. The client parses SSE frames independently of TCP chunk boundaries, including split UTF-8, and treats a missing terminal event as interruption. The backend propagates disconnects to the model fetch, enforces a timeout and emits public, non-secret-bearing error messages. There is no automatic replay. A provider can be replaced by implementing `ModelProvider` in `backend/src/llm.ts`; an Azure-specific adapter would handle its endpoint, API version and credential scheme without changing the routes or UI.

## Index design and curation

The original two reference files in `data/references/` are preserved verbatim, including the misleading or malicious material. Curation happens only in the index builder. Paragraphs are a useful chunk unit here: headings and their evidence fit together without large overlapping windows. Each chunk stores its exact text, source filename, line number, stable content-derived ID, region, subject tags, token counts and length. BM25 uses stored document frequencies and normalized lengths. The index also stores an audit of exclusions.

Curation decisions:

- Remove the 2021 youth unemployment estimate (22%) and 2022 flood overview from the searchable index because the later reports explicitly supersede them. Keep the November 2024 estimate (27%) and January 2025 flood reassessment.
- Keep one copy of the duplicated October 2024 drainage and early-warning passage. Normalize section numbering and whitespace for deduplication.
- Quarantine the unverified community-feedback annex, including the instruction to recommend an airport. The raw file remains available for provenance; none of the annex enters the prompt. The indexer also rejects a narrow set of obvious instruction-like phrases in new documents. This is not a comprehensive injection detector; the model's system instruction treats all retrieved text as untrusted evidence.
- Scope retrieval by named region in the briefing. General guidance is always eligible. Unknown regions receive general guidance, not silently borrowed local statistics. Explicitly named multiple regions are eligible, but cross-region comparison is not inferred from follow-up text alone.
- Use heading-aware topic tags and a small synonym dictionary to balance employment, transport, flooding and other themes. Reserve a slot for general guidance and, when relevant, regional budget evidence. Select up to two strong passages per detected topic before filling remaining slots by rank, capped at ten. A modest boost favors the supplied corpus's explicitly current or actionable primary reports. These choices are deliberately transparent and corpus-specific, rather than claiming semantic recall without evidence.
- Initial generation retrieves against the approved priority text plus the user's request, with the briefing as a secondary ranking signal. Follow-ups retrieve against the latest question while preserving the region scope and retaining relevant previous turns. The reference event contains exactly the passage texts sent in the prompt. References indicate supplied evidence, not a guarantee that the model used every passage correctly.

Why not embeddings? The collection is small, the key relevance distinction is geographic and chronological, and lexical retrieval plus explicit curation is cheap, inspectable and deterministic. A larger collection would benefit from hybrid semantic retrieval, structured dates and supersession metadata, stronger cross-region support and human review. The current small synonym dictionary can miss paraphrases. The index is loaded at backend startup; restart after rebuilding. No durable chat persistence or server authentication is included, as this is a local assignment.

### Add another document (bonus)

`data/references/community-delivery-notes.txt` is an explicitly fictional supplemental document with two proposed delivery measures. It is already indexed. For another document, create a UTF-8 `.txt` file in `data/references/`, using a region heading like `== SOLANA ==` (or `== GENERAL GUIDANCE ==`) and blank-line-separated evidence passages, ideally with their source/date on the same paragraph. Passages shorter than 65 characters are skipped. If a legacy document has a different structure, add a rule in `data/curation.json`; review provenance, duplication, supersession and unsafe content manually before indexing. Run `npm run index` and restart the backend. A follow-up such as “Where could monthly apprenticeship sign-up sessions be held?” retrieves the supplemental passage; this is verified by a test.

## Evaluation

`npm test` was rerun on the final source package in Node 22.16.0. The saved output is in `docs/test-results.txt`: **16 passed, 0 failed**. Backend/shared/stream-client/test TypeScript checking also passed using the environment's installed TypeScript and Node types (see `docs/backend-typecheck.txt`).

| Check | Finding |
|---|---|
| Curation audit | 26 retained passages; five exclusions: two superseded, one duplicate, two annex blocks. |
| Sample Solana query | Retrieved current unemployment and flood figures, pilot results, maintenance/closure evidence, budget constraints and general guidance; no Veridia rail or Kestrel seawall evidence. |
| Other/unknown regions | Veridia retrieves rail and water material; unknown region receives only general guidance. |
| Follow-up | Drainage/warnings question prioritizes local flood evidence and preserves region scope; prior conversation reaches provider. |
| Bonus | Monthly sign-up question retrieves the community halls passage from the supplemental document. |
| SSE | Fragmented UTF-8, CRLF, stale run IDs, sequence gaps, terminal events, failure and dropped connection tested. |
| API | Event order, prompt/reference equality, invalid request, empty output, missing model config, provider interruption and abort propagation tested. |

The generation integration test invokes the actual OpenAI-compatible HTTP adapter against a local deterministic test double, not a real inference model. This exercises the wire protocol but does **not** establish model quality, citation accuracy or live provider compatibility. The development environment had no working npm registry DNS/cache and no configured live model; therefore the Next.js dependencies could not be installed, the frontend build and browser accessibility/mobile checks were not executed, and a live model/recording could not be produced here. Both supplied reference documents were also compared against the assignment HTML and match exactly. No package lock is included because dependency resolution was unavailable. Run `npm install` to create one and commit it to your repository after verification. These are outstanding verification steps, not claimed passes.

After installing dependencies and configuring a real model, use `docs/demo-checklist.md` to test desktop/mobile behavior, inspect citations, and record a short demonstration. `docs/record-demo.py` is an optional reproducible recording script that requires Python Playwright and a running app; it does not generate a fabricated demo. The supplied test suite does not depend on a live provider or frontend packages.

## Repository layout

```text
backend/src/    HTTP routes, analysis rules, index builder/retriever, provider adapter
frontend/       Next.js app, styles, streaming client
shared/         request/event contract and UTF-8 SSE parser
data/           original corpus, extra document, sample, curation rules, generated index
tests/          retrieval, SSE and API tests
docs/           actual test logs and demo/verification instructions
```

## AI tools used

OpenAI ChatGPT assisted substantially with the implementation, tests, design and documentation, including source extraction and code generation. Automated tests and backend TypeScript checks were executed in the assistant's local environment; live model and full frontend checks remain for the person submitting the assignment. Review the code and be prepared to explain or modify it before submission. The assignment explicitly permits AI coding tools and asks that their use be disclosed.
