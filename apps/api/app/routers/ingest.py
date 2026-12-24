import asyncio
from datetime import datetime, timezone
from typing import Any
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile, status
from supabase import Client
from app.auth import get_current_user_id, get_supabase_admin
from app.config import Settings, get_settings
from app.models import VoiceFingerprint, VoiceIngestRequest, validate_http_url
from app.routers.agent import invalidate_profile_cache
from app.services.ingest import (
    chunk_text,
    extract_resume_profile_details,
    extract_resume_text,
    extract_voice_fingerprint,
    fetch_markdown_url,
)
from app.services.llm_router import LLMRouter, VALID_LLM_PROVIDERS
from app.services.profile import upsert_profile_fields

router = APIRouter(prefix="/api/ingest", tags=["ingest"])


@router.post("/knowledge")
async def ingest_knowledge(
    file: UploadFile | None = File(default=None),
    github_url: str = Form(default=""),
    portfolio_url: str = Form(default=""),
    networking_goals: str = Form(default=""),
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    try:
        clean_github = validate_http_url(github_url, "github_url") or ""
        clean_portfolio = validate_http_url(portfolio_url, "portfolio_url") or ""
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    clean_goals = networking_goals.strip()
    if len(clean_goals) > 1000:
        raise HTTPException(status_code=422, detail="networking_goals must be at most 1000 characters")

    sources: list[tuple[str, str | None, str]] = []
    extracted_profile: dict[str, str | None] = {}
    if file is not None:
        raw = await file.read()
        try:
            text = extract_resume_text(file.filename or "resume.txt", raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        kind = "resume_docx" if (file.filename or "").lower().endswith(".docx") else "resume_pdf"
        if text:
            sources.append((kind, None, text))
            extracted_profile = extract_resume_profile_details(text)

    for kind, url in (("github", clean_github), ("portfolio", clean_portfolio)):
        if not url:
            continue
        try:
            md = await fetch_markdown_url(url, settings.jina_reader_base_url)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not fetch {kind} URL: {exc}") from exc
        if md:
            sources.append((kind, url, md))

    if not sources and not clean_goals:
        raise HTTPException(status_code=400, detail="Provide a resume, URL, or networking goals")

    existing_res = (
        db.table("profiles")
        .select("full_name,headline,location,bio,github_url,portfolio_url")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    existing = existing_res.data[0] if existing_res.data else {}

    def _fill_if_blank(existing_val: Any, extracted_val: str | None) -> str | None:
        if isinstance(existing_val, str) and existing_val.strip():
            return None
        return extracted_val

    await asyncio.to_thread(
        upsert_profile_fields,
        db,
        user_id,
        full_name=_fill_if_blank(existing.get("full_name"), extracted_profile.get("fullName")),
        headline=_fill_if_blank(existing.get("headline"), extracted_profile.get("headline")),
        location=_fill_if_blank(existing.get("location"), extracted_profile.get("location")),
        bio=_fill_if_blank(existing.get("bio"), extracted_profile.get("bio")),
        networking_goals=clean_goals or None,
        github_url=clean_github or _fill_if_blank(existing.get("github_url"), extracted_profile.get("githubUrl")),
        portfolio_url=clean_portfolio or _fill_if_blank(existing.get("portfolio_url"), extracted_profile.get("portfolioUrl")),
    )

    llm = LLMRouter(settings)
    total_chunks = 0
    for source_type, url, text in sources:
        src_row = (
            db.table("knowledge_sources")
            .insert(
                {
                    "user_id": user_id,
                    "source_type": source_type,
                    "source_url": url,
                    "raw_markdown": text[:50_000],
                    "status": "ready",
                }
            )
            .execute()
        )
        source_id = src_row.data[0]["id"]
        chunks = chunk_text(text)
        embeddings = await llm.embed(chunks)
        rows = [
            {
                "user_id": user_id,
                "source_id": source_id,
                "content": chunk,
                "metadata": {"source_type": source_type, "url": url},
                "embedding": emb,
            }
            for chunk, emb in zip(chunks, embeddings, strict=True)
        ]
        if rows:
            db.table("knowledge_chunks").insert(rows).execute()
            total_chunks += len(rows)

    invalidate_profile_cache(user_id)
    return {
        "sourcesIngested": len(sources),
        "chunksStored": total_chunks,
        "extractedProfile": extracted_profile,
    }


@router.post("/voice", response_model=VoiceFingerprint)
async def ingest_voice(
    body: VoiceIngestRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
    x_llm_provider: str | None = Header(default=None),
) -> VoiceFingerprint:
    if x_llm_provider and x_llm_provider.strip().lower() not in VALID_LLM_PROVIDERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid x-llm-provider '{x_llm_provider}'. Use local, auto, or openrouter.",
        )
    llm = LLMRouter(settings, provider_override=x_llm_provider)
    fp = await extract_voice_fingerprint(body.samples, llm)
    db.table("profiles").upsert({"id": user_id}, on_conflict="id").execute()
    db.table("voice_fingerprints").upsert(
        {
            "user_id": user_id,
            "platform": body.platform,
            "sample_posts": body.samples,
            "style_ruleset": fp.model_dump(exclude={"bannedPhrases", "fewShotAnchors"}),
            "banned_phrases": fp.bannedPhrases,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        on_conflict="user_id,platform",
    ).execute()
    invalidate_profile_cache(user_id)
    return fp
