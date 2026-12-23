<div align="center">

# Digital Twin

**Authentic AI Social Networking Copilot for X (Twitter) & LinkedIn**

*DOM-first viewport understanding · Personal RAG (`pgvector` + local BGE) · Voice Fingerprint · Conditional live web search · 1-Click Send & Auto-Like · Guarded Autopilot*

</div>

---

## Why Digital Twin?

High-leverage networking on X and LinkedIn usually forces an ugly trade-off: spend hours filtering noisy feeds and drafting thoughtful replies by hand, or run spam bots that burn your account and sound unmistakably like generic AI.

**Digital Twin** puts your actual knowledge and writing voice inside a **Chrome Manifest V3 Side Panel** that reads your live viewport, filters signal from noise, grounds replies in your real projects and live web citations, and lets you post with a single click—or opt into strictly guardrailed Autopilot.

---

## Core Capabilities

- **DOM-First, Vision-Second Perception**: Lightweight `MutationObserver` extraction (`XAdapter` & `LinkedInAdapter`) with bounded LRU viewport deduplication (`ViewportDedupCache`)—falling back to vision analysis only when inline media (charts, diagrams, code screenshots) adds missing context.
- **80/20 Platform Adapter Architecture**: Shared Side Panel UI, Service Worker scheduler, and AI backend paired with isolated platform adapters implementing the strict `PlatformAdapter` contract (`packages/shared`).
- **Dual-Track Personalization**:
  - **Track A — Knowledge Base ("What You Know")**: Ingests PDF/DOCX resumes (`PyMuPDF` / `python-docx`) plus GitHub and portfolio pages (Jina Reader), chunks semantically, and indexes `768`-dim vectors locally using **`BAAI/bge-base-en-v1.5`** (`fastembed` CPU ONNX) into Supabase `pgvector`.
  - **Track B — Voice Fingerprint ("How You Talk")**: Extracts cadence, casing, sentence length, punctuation habits, technical density, and few-shot anchors from your past posts while enforcing a negative-prompt blacklist (`delve`, `game-changer`, `tapestry`, `testament`, etc.).
- **Tiered LLM + Conditional Web Search**:
  - OpenRouter-backed tiered routing (`TRIAGE_MODEL` → `DRAFT_MODEL` → `VISION_MODEL`) with automatic `429`/`5xx`/timeout failover and zero-code swap to local OpenAI-compatible LLMs (`LLM_BASE_URL`).
  - Conditional **Tavily → SearXNG** fallback search triggered only when a post cites external papers, repos, or releases.
- **1-Click Send Comment & Auto-Like**: Streams parallel micro-batch suggestions into the Side Panel; clicking **Send Comment** opens the post's reply composer on the same tab, injects your edited draft, submits, and auto-likes the post.
- **Copilot-First + Guarded Autopilot**: Copilot approval queue by default; opt-in Autopilot enforces an explicit consent waiver, `≥ 9/10` relevance score, meme/controversy exclusion, `10–15/day` caps, `45–180s` randomized jitter, `15–40ms` per-keystroke simulation, and timestamped audit logs.

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Target Platforms"]
        X["X (x.com)"]
        LI["LinkedIn (linkedin.com)"]
    end

    subgraph Extension["Chrome MV3 Extension (apps/extension)"]
        AD["XAdapter / LinkedInAdapter"]
        SW["MV3 Service Worker\nDedup · Parallel Micro-Batches · Auto-Refresh · Autopilot"]
        SP["Side Panel UI\n1-Click Send Comment · Summaries · Citations · Settings"]
        X --> AD
        LI --> AD
        AD <--> SW <--> SP
    end

    subgraph Backend["SaaS & AI Core"]
        WEB["Next.js App Router (apps/web)\n/login · /onboarding · /dashboard"]
        API["FastAPI Service (apps/api)\nTriage · RAG · Voice · Drafting"]
        DB["Supabase\nAuth · Postgres · pgvector (768) · RLS"]
        LLM["OpenRouter / Local LLM\n+ Local BAAI/bge-base-en-v1.5"]
        SEARCH["Tavily -> SearXNG Fallback"]
        SW <--> API
        WEB <--> API
        WEB <--> DB
        API <--> DB
        API <--> LLM
        API <--> SEARCH
    end
```

---

## Monorepo Layout

```text
digital-twin/
├── packages/
│   └── shared/                 # Shared TS contracts (PlatformAdapter, NormalizedSocialItem, guards)
├── apps/
│   ├── extension/              # Chrome MV3 extension (React, esbuild-wasm, X & LinkedIn adapters)
│   ├── api/                    # FastAPI AI & ingestion service (Python 3.12+, uv, fastembed)
│   └── web/                    # Next.js 15 App Router dashboard (/login, /onboarding, /dashboard)
├── supabase/
│   └── migrations/             # pgvector schema, RLS policies, grants, 768-dim migration
└── .env.example                # Safe environment template
```

---

## Quick Start

### 1. Provision Supabase Schema
Run the migrations in order inside your Supabase **SQL Editor**:
1. `supabase/migrations/0001_initial_schema.sql`
2. `supabase/migrations/0002_grants.sql`
3. `supabase/migrations/0003_vector_768.sql`

Create a dev user in **Authentication → Users** (with **Auto Confirm User** checked).

### 2. Configure Environment Variables

**Backend (`apps/api/.env`)**:
```bash
cp .env.example apps/api/.env
```
Fill in `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OPENROUTER_API_KEY`, and `TAVILY_API_KEY`.
> `EMBEDDING_MODEL=BAAI/bge-base-en-v1.5` runs **100% locally on CPU** via `fastembed` (no embedding API credits required). To run chat/drafting locally later, point `LLM_BASE_URL` at Ollama/vLLM/LM Studio.

**Web Dashboard (`apps/web/.env.local`)**:
```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
NEXT_PUBLIC_API_URL=http://localhost:8000
```

### 3. Install & Build

```bash
# TypeScript workspaces & Chrome MV3 bundle
npm install
npm run typecheck && npm run test && npm run build

# Python FastAPI service
cd apps/api
uv sync
uv run python -m pytest
```

### 4. Run Locally

#### Optional: Local LLM Sidecar (`Qwen2.5-1.5B` via `llama-server`)
To run scoring and drafting completely offline with zero OpenRouter credits:
1. Ensure `llama-server` (`llama.cpp` prebuilt CPU binary) is on your `PATH`.
2. Start the sidecar pointing at your `.gguf` file (default: `/mnt/newvolume/PROJECTS/Kypson Task/models/qwen2.5-1.5b-instruct-q4_k_m.gguf`):
```bash
./scripts/start-local-llm.sh
```
3. In the Chrome extension (**Settings → AI Engine / Provider**), select **Local**, **Auto** (local first, OpenRouter fallback/vision), or **OpenRouter**.

```bash
# Terminal 1 — FastAPI AI Backend (port 8000)
cd apps/api && uv run python -m uvicorn app.main:app --reload --port 8000

# Terminal 2 — Next.js SaaS Dashboard (port 3000)
npm run dev --workspace=@digital-twin/web
```

1. Open `http://localhost:3000/login` and sign in, then complete **Track A** (Resume / GitHub / Portfolio) and **Track B** (Voice Fingerprint) on `/onboarding`.
2. Open `chrome://extensions` (or `brave://extensions`), enable **Developer mode**, click **Load unpacked**, and select `apps/extension/dist`.
3. Open `x.com` or `linkedin.com`, launch the **Digital Twin** Side Panel, sign in via Settings (auto-refreshes hourly sessions), and click **Scan Feed**.

---

## API Reference (`apps/api`)

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Health probe |
| `POST` | `/api/auth/login` | Sign in with email/password for extension session sync |
| `POST` | `/api/auth/refresh` | Exchange `refreshToken` for a new Supabase session |
| `POST` | `/api/ingest/knowledge` | Parse PDF/DOCX + GitHub/portfolio URLs into `pgvector` chunks |
| `POST` | `/api/ingest/voice` | Extract `VoiceFingerprint` JSON + banned phrases from writing samples |
| `POST` | `/api/agent/process-batch` | Triage (`1–10`), RAG lookup, conditional search/vision, batched drafting |
| `POST` | `/api/agent/log-action` | Persist approvals, edits, dismissals, and Autopilot posts to `activity_logs` |
| `GET` | `/api/config/selectors` | Serve remote DOM selector overrides without extension resubmission |
| `GET` | `/api/config/llm` | Probe local `llama-server` availability, active model, latency, and OpenRouter status |

---

## Verification Suite

```bash
# Shared contracts & Extension JSDOM tests (Node built-in test runner)
npm run typecheck && npm run test

# FastAPI router, search fallback, ingestion & agent tests
cd apps/api && uv run python -m pytest
```
