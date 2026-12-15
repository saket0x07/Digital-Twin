import asyncio
from fastapi import APIRouter, Depends
from supabase import Client
from app.auth import get_current_user_id, get_supabase_admin
from app.config import Settings, get_settings
from app.models import (
    ActionLogPayload,
    BatchProcessRequest,
    BatchProcessResponse,
    DraftResult,
    VoiceFingerprint,
)
from app.services.llm_router import LLMRouter
from app.services.orchestrator import draft_batch, triage_items
from app.services.search import SearchService

router = APIRouter(prefix="/api/agent", tags=["agent"])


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


@router.post("/process-batch", response_model=BatchProcessResponse)
async def process_batch(
    body: BatchProcessRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
) -> BatchProcessResponse:
    if not body.items:
        return BatchProcessResponse(drafts=[], droppedCount=0)

    profile = (
        db.table("profiles")
        .select("networking_goals")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    goals = (profile.data[0].get("networking_goals") or "") if profile.data else ""
    voice = _load_voice(db, user_id)

    llm = LLMRouter(settings)
    search_svc = SearchService(settings)
    # Run triage and local BGE embedding concurrently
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

    def fetch_chunks(emb: list[float]) -> list[str]:
        rag_res = db.rpc(
            "match_knowledge_chunks",
            {"query_embedding": emb, "match_user_id": user_id, "match_count": 3},
        ).execute()
        return [row["content"] for row in (rag_res.data or []) if row.get("content")]

    rag_lists = await asyncio.gather(
        *(asyncio.to_thread(fetch_chunks, emb) for _, _, emb in kept_pairs)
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
