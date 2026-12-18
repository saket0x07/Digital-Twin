import asyncio
import time
from collections import defaultdict, deque
from fastapi import APIRouter, Depends, Header, HTTPException, status
from supabase import Client
from app.auth import get_current_user_id, get_supabase_admin
from app.config import Settings, get_settings
from app.models import (
    ActionLogPayload,
    BatchProcessRequest,
    BatchProcessResponse,
    SingleProcessRequest,
    SingleProcessResponse,
    VoiceFingerprint,
)
from app.services.llm_router import LLMRouter
from app.services.orchestrator import draft_batch, process_single_item, triage_items
from app.services.search import SearchService

router = APIRouter(prefix="/api/agent", tags=["agent"])

_PROFILE_CACHE: dict[str, tuple[str, VoiceFingerprint, float]] = {}
_PROFILE_TTL_SEC = 60.0
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)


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


@router.post("/process-one", response_model=SingleProcessResponse)
async def process_one(
    body: SingleProcessRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
    x_openrouter_key: str | None = Header(default=None),
) -> SingleProcessResponse:
    enforce_rate_limit(user_id, settings.rate_limit_per_min)
    goals, voice = await asyncio.to_thread(_load_user_context, db, user_id)
    llm = LLMRouter(settings, api_key_override=x_openrouter_key)
    search_svc = SearchService(settings)

    embs = await llm.embed([body.item.text[:500]])
    chunks = await asyncio.to_thread(_fetch_chunks, db, user_id, embs[0])
    draft = await process_single_item(
        body.item, goals, chunks, voice, llm, search_svc, min_score=body.minScore
    )
    return SingleProcessResponse(draft=draft, dropped=draft is None)


@router.post("/process-batch", response_model=BatchProcessResponse)
async def process_batch(
    body: BatchProcessRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
    x_openrouter_key: str | None = Header(default=None),
) -> BatchProcessResponse:
    if not body.items:
        return BatchProcessResponse(drafts=[], droppedCount=0)

    enforce_rate_limit(user_id, settings.rate_limit_per_min)
    goals, voice = await asyncio.to_thread(_load_user_context, db, user_id)
    llm = LLMRouter(settings, api_key_override=x_openrouter_key)
    search_svc = SearchService(settings)

    triages, all_embeddings = await asyncio.gather(
        triage_items(body.items, goals, llm),
        llm.embed([it.text[:500] for it in body.items]),
    )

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
    drafts = await draft_batch(kept_with_rag, voice, llm, search_svc)
    return BatchProcessResponse(drafts=drafts, droppedCount=dropped)


@router.post("/log-action")
async def log_action(
    body: ActionLogPayload,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
) -> dict[str, bool]:
    db.table("profiles").upsert({"id": user_id}, on_conflict="id").execute()
    db.table("activity_logs").insert(
        {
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
        }
    ).execute()
    return {"ok": True}
