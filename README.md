# Digital Twin — AI Social Networking Copilot

Authentic AI "Digital Twin" Chrome Extension (MV3) and SaaS platform for **X (Twitter)** and **LinkedIn**, featuring DOM-first viewport extraction, personal RAG (`pgvector` + local `BAAI/bge-base-en-v1.5`), Voice Fingerprint modeling, conditional search (Tavily + SearXNG fallback), 1-click **Send Comment** + auto-like, and opt-in Guarded Autopilot.

## Monorepo Structure

- `packages/shared` — Shared TypeScript contracts (`PlatformAdapter`, `NormalizedSocialItem`, `VoiceFingerprint`, `AutopilotConfig`)
- `apps/extension` — Chrome Manifest V3 extension (`XAdapter`, `LinkedInAdapter`, Side Panel UI, Service Worker)
- `apps/api` — FastAPI AI service (OpenRouter tiered router, local `fastembed` BGE embeddings, Tavily/SearXNG search, PDF/DOCX/URL RAG ingestion)
- `apps/web` — Next.js App Router dashboard (`/login`, `/onboarding`, `/dashboard`)
- `supabase/migrations` — PostgreSQL + `pgvector` schema, grants, and RLS policies

## Local Setup

1. Apply `supabase/migrations/0001_initial_schema.sql`, `0002_grants.sql`, and `0003_vector_768.sql` in Supabase SQL Editor.
2. Copy `.env.example` to `apps/api/.env` and configure `apps/web/.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL=http://localhost:8000`).
3. Run checks:
   ```bash
   npm run typecheck && npm run test && npm run build
   cd apps/api && uv sync && uv run python -m pytest
   ```
4. Start servers:
   ```bash
   # Terminal 1 (FastAPI)
   cd apps/api && uv run python -m uvicorn app.main:app --reload --port 8000

   # Terminal 2 (Next.js)
   npm run dev --workspace=@digital-twin/web
   ```
5. Load unpacked `apps/extension/dist` in `chrome://extensions` (or `brave://extensions`).
