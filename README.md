<div align="left">
  <img src="apps/web/public/buildgrid-logo.png" width="48" alt="BuildGrid Logo" />
  <h1>BuildGrid</h1>
  <p><strong>Sandboxed Repository Engineering Assessment Platform &amp; Context-Engineered AI Code Tutor</strong></p>
</div>

BuildGrid evaluates engineering ability inside real multi-file backend and full-stack codebases rather than isolated algorithm puzzles. Candidates navigate Express + MongoDB repositories inside a Monaco + `xterm.js` browser workspace, execute tests inside hardened `--network=none` Docker sandboxes, inspect live changes through a reverse-proxied Virtual Browser, and query a codebase-aware Gemini AI tutor engineered with AST call-graphs, `pgvector` RAG, and 4-layer anti-spoiler guardrails.

---

## System Architecture

```mermaid
flowchart LR
  Web["Next.js 15 IDE & Portal (:3000)"] -->|REST + Auth Cookies| API["Fastify API Server (:4000)"]
  API -->|SSE Log Stream| Web
  Web -->|Iframe Preview /p/:token| Proxy["Preview Reverse Proxy (:4100)"]
  API --> PG["PostgreSQL 16 + pgvector (:5435)"]
  API --> Redis["Redis 7 + BullMQ (:6380)"]
  Redis --> Worker["Evaluation & Auto-Submit Worker"]
  Worker -->|docker run via stdin| EvalBox["Isolated Eval Container (--network=none, MongoMemoryServer)"]
  Proxy -->|stdin/stdout JSON Bridge| PrevBox["Interactive Preview Container (--network=none)"]
  API -->|Classifier + Tutor + Embeddings| Gemini["Gemini API (3.5 Flash-Lite / 3.5 Flash)"]
```

---

## Key Engineering Highlights

### 1. Context-Engineered AI Tutor & 4-Layer Guardrails
Implemented in [`apps/api/src/modules/ai-tutor/`](apps/api/src/modules/ai-tutor/):
- **AST Indexing & Call Graphs (`codeAnalyzer.ts`, `repoIndexer.service.ts`):** Uses the TypeScript Compiler API (`ts.createSourceFile`) to build symbol-aligned chunks and extract cross-file `CallGraphEdge` references (wiring routes → controllers → models), indexing code with `gemini-embedding-001` (`768`-dim `pgvector` vectors) while excluding `test/**` source assertions.
- **Dynamic Context Assembly (`aiTutor.service.ts`):** Combines `pgvector` similarity search, call-graph edges, brief test descriptions, latest test failures, and the candidate's live unsaved sparse JSONB edits (`WorkspaceState`) in each turn.
- **4-Layer Guardrail Pipeline (`guardrails.ts`, `geminiClient.ts`):**
  1. **Fast Regex Injection Filter (`detectFastInjection`):** Blocks direct jailbreak/system-prompt extraction attempts locally at zero LLM token cost.
  2. **Structured Intent Classification (`gemini-3.5-flash-lite`):** Classifies prompts cleanly into `EXPLANATION`, `CALL_TRACE`, `TEST_BRIEF`, `HINT_REQUEST`, `SOLUTION_SEEKING`, or `INJECTION` using JSON schema output.
  3. **Untrusted Input Delimiting (`gemini-3.5-flash`, `ThinkingLevel.LOW`):** Wraps candidate buffers in `<candidate_code>` boundaries so code comments cannot hijack system rules.
  4. **Post-Generation Output Validation (`validateAndFilterTutorOutput`, `extractGroundedCitations`):** Intercepts full implementation patches and downgrades them to grounded `filePath:L<line>` investigation hints (`ALLOWED` / `HINT_DOWNGRADED` / `REFUSED`).

### 2. Hardened Docker Test Sandboxing
Implemented in [`apps/worker/`](apps/worker/) and [`docker/sandbox/`](docker/sandbox/):
- **Container Isolation (`dockerRunner.ts`):** Executes candidate runs inside ephemeral containers with `--user 1000:1000`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--network=none`, `--read-only`, writable in-memory `--tmpfs /work` and `--tmpfs /tmp`, `768 MB` memory limit, `1` CPU, and `256` PID cap.
- **Pre-Baked Offline Runtime (`docker/sandbox/Dockerfile`):** Pre-installs template dependencies and `MongoMemoryServer` `mongod` during image build so tests boot cleanly with zero runtime network access.
- **Anti-Tamper & Async Streaming (`run-eval.mjs`, `eval.worker.ts`, `autoSubmit.worker.ts`):** Restores `lockedPaths` (`test/**`, `package.json`, `buildgrid.json`) from the trusted baseline before every Vitest run, streams live execution status/logs from BullMQ → Redis Pub/Sub → SSE, enforces `20s` cooldowns and `3` attempts, and runs server-side **40-minute** delayed auto-submit jobs.

### 3. Sparse JSONB Diff Sync & Live Virtual Browser Preview
- **Workspace Diff Overlay (`WorkspaceState`):** Persists only modified/created files in PostgreSQL `JSONB` (capped at `2 MB` payload limit with `1.2s` editor auto-save), avoiding full repository duplication per session.
- **Reverse-Proxied Preview Containers (`previewManager.ts`, `previewProxy.ts`, `preview-supervisor.mjs`):** Launches interactive `--network=none` Express + MongoDB containers per active session and bridges browser HTTP traffic (`:4100/p/<token>/`) over `stdin`/`stdout` JSON lines, stripping host auth cookies, setting `CSP frame-ancestors`, capping global concurrent slots (`PREVIEW_MAX_CONCURRENT_GLOBAL`), and auto-sleeping idle previews after `600s`.

### 4. Auth, Security & Admin GitHub Import
- **Authentication (`apps/api/src/modules/auth/`):** `argon2id` password hashing, rotating `HttpOnly` refresh-token-family cookies (`buildgrid_refresh`), Google OAuth 2.0 (`PKCE`), IDOR session checks, and `ADMIN_EMAILS` role allowlisting.
- **Admin GitHub Ingestion (`repoImporter.service.ts`, `previewSnapshot.ts`):** Clones HTTPS GitHub repositories, loads `buildgrid.json` or auto-synthesizes manifests from `package.json` and test suites, indexes AST/embeddings, and captures or synthesizes frontend preview snapshots served via `/api/assessments/:slug/preview-snapshot`.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, Monaco Editor, `xterm.js` |
| **API & Proxy** | Fastify 5, Zod, Jose (JWT), Argon2, Node HTTP Reverse Proxy |
| **Queues & Workers** | BullMQ, Redis 7, SSE (`text/event-stream`) |
| **Database & Search** | PostgreSQL 16, `pgvector` (768-dim cosine retrieval), Prisma ORM |
| **Sandboxing & Target** | Docker Engine, `MongoMemoryServer`, Mongoose, Express, Vitest |
| **AI** | Google Gemini API (`@google/genai`: `gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-embedding-001`) |

---

## Monorepo Layout

```text
BuildGrid/
├── apps/
│   ├── api/          # Fastify REST/SSE server, Prisma schema, AI Tutor, Preview Proxy, Repo Importer
│   ├── worker/       # BullMQ evaluation runner, 40-min auto-submit handler, container reaper
│   └── web/          # Next.js 15 frontend, assessments showcase, Monaco + xterm.js IDE, Admin portal
├── packages/
│   └── shared/       # Shared Zod schemas, path-locking guards, queue/stream contracts
├── docker/
│   └── sandbox/      # Offline Node 20 + MongoDB sandbox image, test runner & preview supervisor
└── templates/
    └── moviedb/      # Curated Node/Express/MongoDB assessment repository + 5 public Vitest checks
```

---

## Local Development Setup

### Prerequisites
- **Node.js** `>= 20` & **npm**
- **Docker** (Docker Desktop / Docker Engine running)

### 1. Install Dependencies & Configure Environment
```bash
npm install
cp .env.example .env
```
Update `.env` with your `GEMINI_API_KEY`, optional Google OAuth keys (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), and `ADMIN_EMAILS`.

### 2. Start Infrastructure & Build Sandbox Image
```bash
# Start PostgreSQL (pgvector on :5435) and Redis (:6380)
npm run infra:up

# Build the offline Node + MongoDB evaluation & preview container image
docker build -t buildgrid-sandbox-moviedb:local -f docker/sandbox/Dockerfile .
```

### 3. Build Shared Contracts, Sync Database & Seed MovieDB
```bash
npm run build:shared
npm run db:generate
npm --workspace=@buildgrid/api run db:push
npm run seed:moviedb
```
*(Optional — grant admin role to an existing registered account via CLI: `npm run make:admin -- your@email.com`)*

### 4. Start API, Worker, and Web (3 Terminals)
```bash
npm run dev:api      # Fastify API (:4000) + Preview Proxy (:4100)
npm run dev:worker   # BullMQ evaluation & auto-submit worker
npm run dev:web      # Next.js App (:3000)
```
Open `http://localhost:3000` (and `http://localhost:3000/ide-preview` for the standalone UI demo).

---

## Verification & Testing

```bash
# Typecheck across all 4 workspaces
npm run typecheck

# Shared contracts & path-guard unit tests
npm --workspace=@buildgrid/shared test

# API integration suite (auth, workspace diffs, AI guardrails, preview proxy, admin hardening)
npm --workspace=@buildgrid/api test

# Docker worker sandbox evaluation test
npm --workspace=@buildgrid/worker test
```
