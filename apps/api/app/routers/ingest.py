from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from supabase import Client
from app.auth import get_current_user_id, get_supabase_admin
from app.config import Settings, get_settings
from app.models import VoiceFingerprint, VoiceIngestRequest
from app.routers.agent import invalidate_profile_cache
from app.services.ingest import (
    chunk_text,
    extract_resume_text,
    extract_voice_fingerprint,
    fetch_markdown_url,
)
from app.services.llm_router import LLMRouter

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
) -> dict[str, int]:
    sources: list[tuple[str, str | None, str]] = []
    if file is not None:
        raw = await file.read()
        try:
            text = extract_resume_text(file.filename or "resume.txt", raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        kind = "resume_docx" if (file.filename or "").lower().endswith(".docx") else "resume_pdf"
        if text:
            sources.append((kind, None, text))

    for kind, url in (("github", github_url.strip()), ("portfolio", portfolio_url.strip())):
        if not url:
            continue
        try:
            md = await fetch_markdown_url(url, settings.jina_reader_base_url)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not fetch {kind} URL: {exc}") from exc
        if md:
            sources.append((kind, url, md))

    if not sources and not networking_goals.strip():
        raise HTTPException(status_code=400, detail="Provide a resume, URL, or networking goals")

    profile_row: dict[str, str] = {"id": user_id}
    if networking_goals.strip():
        profile_row["networking_goals"] = networking_goals.strip()
    db.table("profiles").upsert(profile_row, on_conflict="id").execute()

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
    return {"sourcesIngested": len(sources), "chunksStored": total_chunks}


@router.post("/voice", response_model=VoiceFingerprint)
async def ingest_voice(
    body: VoiceIngestRequest,
    user_id: str = Depends(get_current_user_id),
    db: Client = Depends(get_supabase_admin),
    settings: Settings = Depends(get_settings),
) -> VoiceFingerprint:
    llm = LLMRouter(settings)
    fp = await extract_voice_fingerprint(body.samples, llm)
    db.table("profiles").upsert({"id": user_id}, on_conflict="id").execute()
    db.table("voice_fingerprints").upsert(
        {
            "user_id": user_id,
            "platform": body.platform,
            "sample_posts": body.samples,
            "style_ruleset": fp.model_dump(exclude={"bannedPhrases", "fewShotAnchors"}),
            "banned_phrases": fp.bannedPhrases,
        },
        on_conflict="user_id,platform",
    ).execute()
    invalidate_profile_cache(user_id)
    return fp
