import asyncio
import json
import re
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, status
from fastapi.responses import StreamingResponse
from openai import APIConnectionError, APITimeoutError, RateLimitError
from supabase import Client
from app.auth import get_current_user_id, get_supabase_admin
from app.config import Settings, get_settings
from app.models import (
    ActionLogPayload,
    BatchProcessRequest,
    BatchProcessResponse,
    DraftResult,
    NormalizedSocialItem,
    SingleProcessRequest,
    SingleProcessResponse,
    VoiceFingerprint,
)
from app.services.ingest import extract_resume_profile_details
from app.services.llm_router import LLMRouter, VALID_LLM_PROVIDERS
from app.services.orchestrator import _is_echo_of_post, draft_batch, process_single_item, triage_items
from app.services.search import SearchService

router = APIRouter(prefix="/api/agent", tags=["agent"])

_PROFILE_CACHE: dict[str, tuple[str, VoiceFingerprint, float]] = {}
_PROFILE_TTL_SEC = 60.0
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_FINAL_STATUSES = {"approved", "edited_and_approved", "auto_posted"}


def invalidate_profile_cache(user_id: str) -> None:
    _PROFILE_CACHE.pop(user_id, None)


def enforce_rate_limit(user_id: str, max_per_min: int) -> None:
    now = time.monotonic()
    bucket = _RATE_BUCKETS[user_id]
    while bucket and now - bucket[0] > 60.0:
        bucket.popleft()
    if len(bucket) >= max_per_min:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded ({max_per_min} req/min). Try again shortly.",
        )
    bucket.append(now)


def _load_voice(db: Client, user_id: str) -> VoiceFingerprint:
    res = (
        db.table("voice_fingerprints")
        .select("style_ruleset,banned_phrases,sample_posts")
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        return VoiceFingerprint()
    row = res.data[0]
    ruleset = row.get("style_ruleset") or {}
    return VoiceFingerprint(
        **ruleset,
        bannedPhrases=row.get("banned_phrases") or [],
        fewShotAnchors=(row.get("sample_posts") or [])[:3],
    )


def _load_user_context(db: Client, user_id: str) -> tuple[str, VoiceFingerprint]:
    cached = _PROFILE_CACHE.get(user_id)
    now = time.monotonic()
    if cached and now < cached[2]:
        return cached[0], cached[1]
    profile = (
        db.table("profiles")
        .select("networking_goals")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    goals = (profile.data[0].get("networking_goals") or "") if profile.data else ""
    voice = _load_voice(db, user_id)
    _PROFILE_CACHE[user_id] = (goals, voice, now + _PROFILE_TTL_SEC)
    return goals, voice


def _fetch_chunks(db: Client, user_id: str, emb: list[float]) -> list[str]:
    rag_res = db.rpc(
        "match_knowledge_chunks",
        {"query_embedding": emb, "match_user_id": user_id, "match_count": 3},
    ).execute()
    return [row["content"] for row in (rag_res.data or []) if row.get("content")]


def _upsert_activity_row(db: Client, user_id: str, row: dict, preserve_final: bool) -> None:
    """Persist suggestion/action row into user's activity_logs, falling back gracefully pre-migration."""
    db.table("profiles").upsert({"id": user_id}, on_conflict="id").execute()

    if preserve_final:
        existing = (
            db.table("activity_logs")
            .select("status")
            .eq("user_id", user_id)
            .eq("platform", row["platform"])
            .eq("item_id", row["item_id"])
            .limit(1)
            .execute()
        )
        if existing.data and existing.data[0].get("status") in _FINAL_STATUSES:
            return

    try:
        db.table("activity_logs").upsert(
            row, on_conflict="user_id,platform,item_id"
        ).execute()
    except Exception:
        legacy_row = {
            "user_id": user_id,
            "platform": row["platform"],
            "item_id": row["item_id"],
            "item_url": row["item_url"],
            "is_dm": row["is_dm"],
            "relevance_score": row["relevance_score"],
            "mode": row["mode"],
            "status": "queued" if row["status"] == "suggested" else row["status"],
            "draft_text": row["draft_text"],
            "final_text": row.get("final_text"),
            "search_used": row["search_used"],
            "vision_used": row["vision_used"],
        }
        try:
            db.table("activity_logs").insert(legacy_row).execute()
        except Exception:
            pass


def _save_generated_suggestions(
    db: Client, user_id: str, pairs: list[tuple[NormalizedSocialItem, DraftResult]]
) -> None:
    now_iso = datetime.now(timezone.utc).isoformat()
    for item, draft in pairs:
        row = {
            "user_id": user_id,
            "platform": item.platform,
            "item_id": item.id,
            "item_url": item.url,
            "is_dm": item.isDM,
            "relevance_score": draft.score,
            "mode": "copilot",
            "status": "suggested",
            "draft_text": draft.draftText,
            "search_used": len(draft.searchCitations) > 0,
            "vision_used": len(item.media) > 0,
            "author_name": item.author,
            "author_handle": item.authorHandle,
            "post_text": item.text[:600],
            "summary_bullets": list(draft.summaryBullets) if draft.summaryBullets else None,
            "updated_at": now_iso,
        }
        try:
            _upsert_activity_row(db, user_id, row, preserve_final=True)
        except Exception:
            pass


@router.post("/process-one", response_model=SingleProcessResponse)
async def process_one(
    body: SingleProcessRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
    x_openrouter_key: str | None = Header(default=None),
    x_llm_provider: str | None = Header(default=None),
) -> SingleProcessResponse:
    if x_llm_provider and x_llm_provider.strip().lower() not in VALID_LLM_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid x-llm-provider '{x_llm_provider}'. Use local, auto, or openrouter.",
        )
    enforce_rate_limit(user_id, settings.rate_limit_per_min)
    goals, voice = await asyncio.to_thread(_load_user_context, db, user_id)
    llm = LLMRouter(
        settings,
        api_key_override=x_openrouter_key,
        provider_override=x_llm_provider,
    )
    search_svc = SearchService(settings)

    embs = await llm.embed([body.item.text[:500]])
    chunks = await asyncio.to_thread(_fetch_chunks, db, user_id, embs[0])
    try:
        draft = await process_single_item(
            body.item,
            goals,
            chunks,
            voice,
            llm,
            search_svc,
            min_score=body.minScore,
            tone_hint=body.toneHint,
        )
    except (APIConnectionError, APITimeoutError) as exc:
        if llm.is_local_only:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    f"Local LLM server unreachable at {settings.local_llm_base_url}. "
                    "Run ./scripts/start-local-llm.sh or switch provider to OpenRouter."
                ),
            ) from exc
        raise
    except RateLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"LLM provider rate limit exceeded: {str(exc)[:180]}",
        ) from exc
    if draft is not None:
        await asyncio.to_thread(_save_generated_suggestions, db, user_id, [(body.item, draft)])
    return SingleProcessResponse(draft=draft, dropped=draft is None)


def _sse_event(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


_AD_OR_SPAM_RE = re.compile(
    r"(\bad\s+from\s+\S+|\bpromoted\s+by\b|\bsponsored\b|twclid=|\bgiveaway\b|"
    r"\brt\s+to\s+win\b|\bretweet\s+to\s+win\b|\bdrop\s+your\s+wallet\b|"
    r"\bairdrop\b|\bmemecoin\b|\buse\s+code\b|\bdiscount\s+code\b|\bclaim\s+now\b|"
    r"\bmerry\s+christmas\b|\bhappy\s+new\s+year\b|\bavailable\s+now\s*!|\bin\s+cinemas\b|"
    r"\bcold\s+call\b|\bindian\s+callers\b|\bmeme\b|\bshitpost\b|\bcricket\b|\bipl\b|"
    r"\bbig\s*boss\b|\bkoffee\s+with\s+karan\b|\bbox\s+office\b|"
    r"[A-Z0-9]{4,5}-[A-Z0-9]{4,5}-[A-Z0-9]{4,5})",
    flags=re.IGNORECASE,
)

_TECH_BUILDER_RE = re.compile(
    r"\b(ai|ml|llm|llms|rag|agent|agents|agentic|gpt|claude|gemini|qwen|llama|mistral|"
    r"openai|anthropic|deepseek|python|typescript|javascript|ts|js|rust|golang|java|"
    r"react|nextjs|next\.js|node|nodejs|fastapi|django|flask|api|apis|sdk|cli|mcp|"
    r"sql|postgres|postgresql|pgvector|supabase|sqlite|redis|mongodb|docker|kubernetes|"
    r"k8s|linux|aws|gcp|azure|vercel|cloudflare|github|gitlab|git|open[\s-]?source|"
    r"repo|repos|code|coding|coder|build|builder|builders|building|ship|shipped|shipping|"
    r"launch|launched|launching|saas|startup|startups|founder|founders|indie|hacker|"
    r"dev|devs|developer|developers|engineer|engineers|engineering|backend|frontend|"
    r"fullstack|full[\s-]?stack|infra|infrastructure|devops|sre|database|databases|"
    r"vector|vectors|embedding|embeddings|inference|quantiz\w*|gpu|gpus|onnx|pytorch|"
    r"benchmark|benchmarks|latency|p95|eval|evals|pipeline|pipelines|deploy|deployment|"
    r"architecture|system\s+design|fine[\s-]?tun\w*|model|models|weights|dataset|"
    r"langgraph|langchain|wasm|bug|bugs|debug|debugging|refactor|commit|mvp|arr|mrr|"
    r"prototype|software|framework|library|stack|workflow|automation|extension|chrome|"
    r"browser|tech|technology|technical|product|hackathon|hackathons|intern|interns|"
    r"internship|computer\s+science|robotics|hardware|projects|open[\s-]?source|"
    r"hiring\s+.*(engineer|intern|dev|tech|builder|analyst|scientist|ml|ai))\b",
    flags=re.IGNORECASE,
)


def _should_skip_non_tech_or_ad(item: NormalizedSocialItem) -> str | None:
    """Fast deterministic gate: skip ads, giveaways, memes, bare teasers, and non-tech feed noise."""
    if item.isDM:
        return None
    text_stripped = item.text.strip()
    # Skip bare thread-teaser / engagement-bait posts with no substance (e.g. "List of projects 👇")
    if len(text_stripped) < 60 and (
        text_stripped.endswith("👇")
        or text_stripped.endswith("🧵")
        or re.search(r"^(list of|here are|top \d+|bookmark this)\b", text_stripped, flags=re.IGNORECASE)
    ):
        return "teaser_post"
    combined = f"{item.author} {item.authorHandle or ''} {item.text} {' '.join(item.threadContext or [])}"
    if _AD_OR_SPAM_RE.search(combined):
        return "ad_or_unwanted"
    if not _TECH_BUILDER_RE.search(combined):
        return "non_tech"
    return None


def _load_user_identity(db: Client, user_id: str) -> dict[str, str]:
    """Load verified user identity from profiles, falling back to stored resume text if blank."""
    try:
        res = (
            db.table("profiles")
            .select("full_name,headline,company,location,bio,networking_goals,github_url,portfolio_url")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        row = res.data[0] if res.data else {}
    except Exception:
        row = {}

    identity = {
        "full_name": (row.get("full_name") or "").strip(),
        "headline": (row.get("headline") or "").strip(),
        "company": (row.get("company") or "").strip(),
        "location": (row.get("location") or "").strip(),
        "bio": (row.get("bio") or "").strip(),
        "networking_goals": (row.get("networking_goals") or "").strip(),
        "github_url": (row.get("github_url") or "").strip(),
        "portfolio_url": (row.get("portfolio_url") or "").strip(),
    }

    if not identity["full_name"]:
        try:
            src = (
                db.table("knowledge_sources")
                .select("raw_markdown,source_type")
                .eq("user_id", user_id)
                .in_("source_type", ["resume_pdf", "resume_docx"])
                .order("created_at", desc=True)
                .limit(1)
                .execute()
            )
            if src.data and src.data[0].get("raw_markdown"):
                extracted = extract_resume_profile_details(src.data[0]["raw_markdown"])
                identity["full_name"] = identity["full_name"] or (extracted.get("fullName") or "")
                identity["headline"] = identity["headline"] or (extracted.get("headline") or "")
                identity["location"] = identity["location"] or (extracted.get("location") or "")
                identity["bio"] = identity["bio"] or (extracted.get("bio") or "")
                identity["github_url"] = identity["github_url"] or (extracted.get("githubUrl") or "")
                identity["portfolio_url"] = identity["portfolio_url"] or (extracted.get("portfolioUrl") or "")
        except Exception:
            pass

    return identity


@router.post("/process-one-stream")
async def process_one_stream(
    body: SingleProcessRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
    x_openrouter_key: str | None = Header(default=None),
    x_llm_provider: str | None = Header(default=None),
) -> StreamingResponse:
    if x_llm_provider and x_llm_provider.strip().lower() not in VALID_LLM_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid x-llm-provider '{x_llm_provider}'. Use local, auto, or openrouter.",
        )
    item = body.item
    skip_reason = _should_skip_non_tech_or_ad(item)
    if skip_reason is not None:
        async def skip_gen():
            yield _sse_event("skip", {"itemId": item.id, "reason": skip_reason})

        return StreamingResponse(
            skip_gen(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    enforce_rate_limit(user_id, settings.rate_limit_per_min)
    identity = await asyncio.to_thread(_load_user_identity, db, user_id)
    goals = identity["networking_goals"]
    llm = LLMRouter(
        settings,
        api_key_override=x_openrouter_key,
        provider_override=x_llm_provider,
    )
    embs = await llm.embed([item.text[:400]])
    chunks = await asyncio.to_thread(_fetch_chunks, db, user_id, embs[0])
    short_kb = chunks[0][:220] if chunks else ""
    identity_parts: list[str] = []
    # Do NOT pass the user's own name into small-model prompts to prevent addressing the author by the user's name.
    if identity["headline"]:
        identity_parts.append(f"Role: {identity['headline']}")
    if identity["company"]:
        identity_parts.append(f"Company: {identity['company']}")
    if identity["location"]:
        identity_parts.append(f"Location: {identity['location']}")
    if identity["bio"]:
        identity_parts.append(f"Bio: {identity['bio'][:180]}")
    if identity["github_url"]:
        identity_parts.append(f"GitHub: {identity['github_url']}")
    if identity["portfolio_url"]:
        identity_parts.append(f"Portfolio: {identity['portfolio_url']}")
    identity_line = " | ".join(identity_parts) or "Use only verified background below."

    limit_note = (
        "1 short, natural, direct comment (under 140 chars)"
        if item.platform == "x" and not item.isDM
        else "2 concise first-person sentences"
    )
    system_prompt = (
        f"You are replying in the comments TO {item.author}. "
        f"Write {limit_note} matching the post's intent — short, casual, zero fluff, zero greetings with names. "
        "NEVER summarize, paraphrase, list, or repeat the tweet. "
        "NEVER address the author as 'Hey <name>' or invent companies/projects.\n"
        "Match the user's real reply style:\n"
        "- Hiring (no link): 'where\\'s the application link??' or 'Interested, where to apply?'\n"
        "- Hiring (asks what you built): share 1 real project from Verified background + 'Would love to build and learn from you!'\n"
        "- Hiring (vague role): 'What\\'s the job role?' or 'wanted to know more about the opportunity'\n"
        "- Connect / collab: 'Let\\'s connect!' or 'Let\\'s talk!!'\n"
        "- Satire / joke / tech take: 1 sharp casual reaction or specific question.\n"
        f"Verified background: {identity_line}. "
        "Output ONLY the reply text. No quotes, no labels."
    )
    user_prompt = (
        f"Write a comment replying TO {item.author}'s post below (do NOT summarize it):\n"
        f"\"{item.text[:340]}\"\n"
        f"User context: {short_kb[:160]}"
    )
    max_tokens = 95 if item.platform == "x" and not item.isDM else 180

    def _looks_like_echo(candidate: str, post_text: str) -> bool:
        if _is_echo_of_post(candidate, post_text):
            return True
        c_words = set(re.findall(r"[a-z0-9]+", candidate.lower()))
        p_words = set(re.findall(r"[a-z0-9]+", post_text.lower()))
        if len(c_words) >= 6 and len(p_words) >= 6:
            if len(c_words & p_words) / len(c_words) >= 0.55:
                return True
        first_post = post_text.strip().lower()[:18]
        if first_post and candidate.strip().lower().startswith(first_post):
            return True
        return False

    async def event_gen():
        yield _sse_event("start", {"itemId": item.id, "provider": llm.active_provider})
        parts: list[str] = []
        try:
            async for delta in llm.stream_text(system_prompt, user_prompt, max_tokens=max_tokens):
                parts.append(delta)
                yield _sse_event("token", {"delta": delta})
        except (APIConnectionError, APITimeoutError):
            detail = (
                f"Local LLM server unreachable at {settings.local_llm_base_url}. "
                "Run bash scripts/start-local-llm.sh or switch provider to OpenRouter."
                if llm.is_local_only
                else "Upstream LLM timed out while streaming reply."
            )
            yield _sse_event("error", {"detail": detail})
            return
        except RateLimitError as exc:
            yield _sse_event("error", {"detail": f"LLM provider rate limit exceeded: {str(exc)[:180]}"})
            return
        except Exception as exc:
            yield _sse_event("error", {"detail": str(exc)[:180] or "Streaming failed"})
            return

        final_text = "".join(parts).strip()
        if len(final_text) >= 2 and final_text[0] == final_text[-1] and final_text[0] in ('"', "'"):
            final_text = final_text[1:-1].strip()
        # Strip accidental "Hey Gupta, ..." / self-name greetings leaked by small local models
        own_name_parts = [p for p in identity["full_name"].split() if len(p) >= 3]
        for part in own_name_parts:
            final_text = re.sub(
                rf"^(?:hey|hi|hello)\s+{re.escape(part)}[,!.\s]+",
                "",
                final_text,
                flags=re.IGNORECASE,
            ).strip()
        if not final_text:
            yield _sse_event("error", {"detail": "Model returned an empty reply"})
            return

        # Anti-echo guard: if Qwen summarized/copied the tweet, force one crisp reaction rewrite
        if _looks_like_echo(final_text, item.text):
            try:
                rewrite_parts: list[str] = []
                async for d in llm.stream_text(
                    "Reply with ONE casual first-person comment (under 140 chars) reacting with a thought, joke, or question. Do NOT repeat or list details from the post.",
                    f"Post by {item.author}: \"{item.text[:260]}\"\nComment:",
                    max_tokens=70,
                ):
                    rewrite_parts.append(d)
                candidate = "".join(rewrite_parts).strip().strip('"\'')
                if candidate and not _looks_like_echo(candidate, item.text):
                    final_text = candidate
            except Exception:
                pass

        score = 8 if item.isDM else max(body.minScore, 7)
        draft = DraftResult(
            itemId=item.id,
            platform=item.platform,
            score=score,
            summaryBullets=None,
            searchCitations=[],
            draftText=final_text,
            confidence=score,
            isControversialOrMeme=False,
        )
        await asyncio.to_thread(_save_generated_suggestions, db, user_id, [(item, draft)])
        yield _sse_event("done", {"draft": draft.model_dump()})

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/process-batch", response_model=BatchProcessResponse)
async def process_batch(
    body: BatchProcessRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
    x_openrouter_key: str | None = Header(default=None),
    x_llm_provider: str | None = Header(default=None),
) -> BatchProcessResponse:
    if x_llm_provider and x_llm_provider.strip().lower() not in VALID_LLM_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid x-llm-provider '{x_llm_provider}'. Use local, auto, or openrouter.",
        )
    if not body.items:
        return BatchProcessResponse(drafts=[], droppedCount=0)

    enforce_rate_limit(user_id, settings.rate_limit_per_min)
    goals, voice = await asyncio.to_thread(_load_user_context, db, user_id)
    llm = LLMRouter(
        settings,
        api_key_override=x_openrouter_key,
        provider_override=x_llm_provider,
    )
    search_svc = SearchService(settings)

    try:
        triages, all_embeddings = await asyncio.gather(
            triage_items(body.items, goals, llm),
            llm.embed([it.text[:500] for it in body.items]),
        )
    except (APIConnectionError, APITimeoutError) as exc:
        if llm.is_local_only:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    f"Local LLM server unreachable at {settings.local_llm_base_url}. "
                    "Run ./scripts/start-local-llm.sh or switch provider to OpenRouter."
                ),
            ) from exc
        raise

    triage_by_id = {t.itemId: t for t in triages}
    kept_pairs = [
        (it, triage_by_id[it.id], emb)
        for it, emb in zip(body.items, all_embeddings, strict=True)
        if triage_by_id[it.id].score >= body.minScore
    ]
    dropped = len(body.items) - len(kept_pairs)
    if not kept_pairs:
        return BatchProcessResponse(drafts=[], droppedCount=dropped)

    rag_lists = await asyncio.gather(
        *(asyncio.to_thread(_fetch_chunks, db, user_id, emb) for _, _, emb in kept_pairs)
    )
    kept_with_rag = [
        (it, tr, chunks) for (it, tr, _), chunks in zip(kept_pairs, rag_lists, strict=True)
    ]
    try:
        drafts = await draft_batch(kept_with_rag, voice, llm, search_svc)
    except (APIConnectionError, APITimeoutError) as exc:
        if llm.is_local_only:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    f"Local LLM server unreachable at {settings.local_llm_base_url}. "
                    "Run ./scripts/start-local-llm.sh or switch provider to OpenRouter."
                ),
            ) from exc
        raise
    if drafts:
        by_id = {it.id: it for it in body.items}
        pairs = [(by_id[d.itemId], d) for d in drafts if d.itemId in by_id]
        if pairs:
            await asyncio.to_thread(_save_generated_suggestions, db, user_id, pairs)
    return BatchProcessResponse(drafts=drafts, droppedCount=dropped)


@router.post("/log-action")
async def log_action(
    body: ActionLogPayload,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
) -> dict[str, bool]:
    now_iso = datetime.now(timezone.utc).isoformat()
    row = {
        "user_id": user_id,
        "platform": body.platform,
        "item_id": body.itemId,
        "item_url": body.itemUrl,
        "is_dm": body.isDM,
        "relevance_score": body.relevanceScore,
        "mode": body.mode,
        "status": body.status,
        "draft_text": body.draftText,
        "final_text": body.finalText,
        "search_used": body.searchUsed,
        "vision_used": body.visionUsed,
        "author_name": body.authorName,
        "author_handle": body.authorHandle,
        "post_text": body.postText[:600] if body.postText else None,
        "summary_bullets": list(body.summaryBullets) if body.summaryBullets else None,
        "updated_at": now_iso,
    }
    await asyncio.to_thread(_upsert_activity_row, db, user_id, row, False)
    return {"ok": True}


@router.get("/history")
async def get_history(
    limit: int = 100,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
) -> dict:
    bounded = max(1, min(limit, 250))

    def _fetch():
        profile_res = (
            db.table("profiles")
            .select("email,full_name,networking_goals,autopilot_consent_at,autopilot_daily_cap")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        sources_res = (
            db.table("knowledge_sources")
            .select("id,source_type,source_url,created_at")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .execute()
        )
        voice_res = (
            db.table("voice_fingerprints")
            .select("platform,style_ruleset,updated_at")
            .eq("user_id", user_id)
            .execute()
        )
        try:
            logs_res = (
                db.table("activity_logs")
                .select(
                    "id,platform,item_id,item_url,is_dm,relevance_score,mode,status,"
                    "draft_text,final_text,search_used,vision_used,author_name,"
                    "author_handle,post_text,summary_bullets,created_at,updated_at"
                )
                .eq("user_id", user_id)
                .order("updated_at", desc=True)
                .limit(bounded)
                .execute()
            )
        except Exception:
            logs_res = (
                db.table("activity_logs")
                .select(
                    "id,platform,item_id,item_url,is_dm,relevance_score,mode,status,"
                    "draft_text,final_text,search_used,vision_used,created_at"
                )
                .eq("user_id", user_id)
                .order("created_at", desc=True)
                .limit(bounded)
                .execute()
            )
        return {
            "profile": profile_res.data[0] if profile_res.data else {"id": user_id},
            "sources": sources_res.data or [],
            "voices": voice_res.data or [],
            "logs": logs_res.data or [],
        }

    return await asyncio.to_thread(_fetch)
