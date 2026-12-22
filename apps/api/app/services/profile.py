from datetime import datetime, timezone
from typing import Any
from supabase import Client
from app.models import (
    DEFAULT_BANNED_PHRASES,
    KnowledgeSourceSummary,
    OnboardingStatusResponse,
    ProfileResponse,
    VoiceCalibrationProfile,
    VoiceCalibrationUpdate,
)

_BASE_PROFILE_COLS = (
    "id,email,full_name,networking_goals,target_personas,"
    "autopilot_consent_at,autopilot_daily_cap,created_at,updated_at"
)
_EXTENDED_PROFILE_COLS = (
    f"{_BASE_PROFILE_COLS},"
    "onboarding_completed,onboarding_completed_at,headline,company,location,bio,github_url,portfolio_url"
)

_DEFAULT_STYLE_RULESET: dict[str, Any] = {
    "toneMarkers": [],
    "avgSentenceLength": 14.0,
    "casingStyle": "standard",
    "punctuationHabits": [],
    "technicalDensity": "medium",
}


def _is_missing_column_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return (
        "pgrst204" in msg
        or "42703" in msg
        or "does not exist" in msg
        or "could not find" in msg
        or "column" in msg
    )


def _merge_banned_phrases(*groups: list[str] | tuple[str, ...] | None) -> list[str]:
    seen: dict[str, str] = {}
    for phrase in DEFAULT_BANNED_PHRASES:
        seen[phrase.lower()] = phrase
    for group in groups:
        if not group:
            continue
        for raw in group:
            cleaned = str(raw).strip()
            if not cleaned:
                continue
            key = cleaned.lower()
            if key not in seen:
                seen[key] = cleaned
    return list(seen.values())


def _select_profile_row(db: Client, user_id: str) -> tuple[dict[str, Any], bool]:
    try:
        res = (
            db.table("profiles")
            .select(_EXTENDED_PROFILE_COLS)
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        return (dict(res.data[0]) if res.data else {}), True
    except Exception as exc:
        if not _is_missing_column_error(exc):
            raise
        res = (
            db.table("profiles")
            .select(_BASE_PROFILE_COLS)
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        return (dict(res.data[0]) if res.data else {}), False


def _resolve_existing_metadata(db: Client, user_id: str, user_metadata: dict[str, Any] | None) -> dict[str, Any]:
    if user_metadata is not None:
        return dict(user_metadata)
    auth_admin = getattr(getattr(db, "auth", None), "admin", None)
    if auth_admin is not None:
        try:
            resp = auth_admin.get_user_by_id(user_id)
            meta = getattr(getattr(resp, "user", None), "user_metadata", None)
            if isinstance(meta, dict):
                return dict(meta)
        except Exception:
            pass
    return {}


def upsert_profile_fields(
    db: Client,
    user_id: str,
    *,
    email: str = "",
    user_metadata: dict[str, Any] | None = None,
    full_name: str | None = None,
    networking_goals: str | None = None,
    target_personas: list[str] | None = None,
    autopilot_consent_accepted: bool | None = None,
    autopilot_daily_cap: int | None = None,
    onboarding_completed: bool | None = None,
    onboarding_completed_at: str | None = None,
    headline: str | None = None,
    company: str | None = None,
    location: str | None = None,
    bio: str | None = None,
    github_url: str | None = None,
    portfolio_url: str | None = None,
    sync_metadata: bool = True,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    base_row: dict[str, Any] = {"id": user_id, "updated_at": now_iso}
    if email:
        base_row["email"] = email
    if full_name is not None:
        base_row["full_name"] = full_name
    if networking_goals is not None:
        base_row["networking_goals"] = networking_goals
    if target_personas is not None:
        base_row["target_personas"] = target_personas
    if autopilot_consent_accepted is not None:
        if autopilot_consent_accepted:
            existing_consent: str | None = None
            try:
                existing = (
                    db.table("profiles")
                    .select("autopilot_consent_at")
                    .eq("id", user_id)
                    .limit(1)
                    .execute()
                )
                if existing.data:
                    existing_consent = existing.data[0].get("autopilot_consent_at")
            except Exception:
                existing_consent = None
            base_row["autopilot_consent_at"] = existing_consent or now_iso
        else:
            base_row["autopilot_consent_at"] = None
    if autopilot_daily_cap is not None:
        base_row["autopilot_daily_cap"] = autopilot_daily_cap

    ext_row: dict[str, Any] = {}
    if onboarding_completed is not None:
        ext_row["onboarding_completed"] = onboarding_completed
    if onboarding_completed_at is not None:
        ext_row["onboarding_completed_at"] = onboarding_completed_at
    if headline is not None:
        ext_row["headline"] = headline
    if company is not None:
        ext_row["company"] = company
    if location is not None:
        ext_row["location"] = location
    if bio is not None:
        ext_row["bio"] = bio
    if github_url is not None:
        ext_row["github_url"] = github_url
    if portfolio_url is not None:
        ext_row["portfolio_url"] = portfolio_url

    if ext_row:
        try:
            db.table("profiles").upsert({**base_row, **ext_row}, on_conflict="id").execute()
        except Exception as exc:
            if not _is_missing_column_error(exc):
                raise
            db.table("profiles").upsert(base_row, on_conflict="id").execute()
    else:
        db.table("profiles").upsert(base_row, on_conflict="id").execute()

    meta_updates: dict[str, Any] = {}
    if full_name is not None:
        meta_updates["full_name"] = full_name
    if onboarding_completed is not None:
        meta_updates["onboarding_completed"] = onboarding_completed
    if onboarding_completed_at is not None:
        meta_updates["onboarding_completed_at"] = onboarding_completed_at
    if headline is not None:
        meta_updates["headline"] = headline
    if company is not None:
        meta_updates["company"] = company
    if location is not None:
        meta_updates["location"] = location
    if bio is not None:
        meta_updates["bio"] = bio[:300]
    if github_url is not None:
        meta_updates["github_url"] = github_url
    if portfolio_url is not None:
        meta_updates["portfolio_url"] = portfolio_url

    merged_meta = _resolve_existing_metadata(db, user_id, user_metadata)
    if meta_updates:
        merged_meta.update(meta_updates)
        if sync_metadata:
            auth_admin = getattr(getattr(db, "auth", None), "admin", None)
            if auth_admin is not None:
                auth_admin.update_user_by_id(user_id, {"user_metadata": merged_meta})

    return merged_meta


def upsert_voice_calibration(
    db: Client,
    user_id: str,
    voice_cal: VoiceCalibrationUpdate,
) -> None:
    platform = voice_cal.platform or "global"
    db.table("profiles").upsert({"id": user_id}, on_conflict="id").execute()

    existing_res = (
        db.table("voice_fingerprints")
        .select("style_ruleset,banned_phrases,sample_posts")
        .eq("user_id", user_id)
        .eq("platform", platform)
        .limit(1)
        .execute()
    )
    existing = existing_res.data[0] if existing_res.data else {}

    merged_ruleset: dict[str, Any] = {
        **_DEFAULT_STYLE_RULESET,
        **(existing.get("style_ruleset") or {}),
    }
    if voice_cal.toneMarkers is not None:
        merged_ruleset["toneMarkers"] = voice_cal.toneMarkers
    if voice_cal.avgSentenceLength is not None:
        merged_ruleset["avgSentenceLength"] = voice_cal.avgSentenceLength
    if voice_cal.casingStyle is not None:
        merged_ruleset["casingStyle"] = voice_cal.casingStyle
    if voice_cal.punctuationHabits is not None:
        merged_ruleset["punctuationHabits"] = voice_cal.punctuationHabits
    if voice_cal.technicalDensity is not None:
        merged_ruleset["technicalDensity"] = voice_cal.technicalDensity

    if voice_cal.bannedPhrases is not None:
        merged_banned = _merge_banned_phrases(voice_cal.bannedPhrases)
    else:
        merged_banned = _merge_banned_phrases(existing.get("banned_phrases"))

    if voice_cal.fewShotAnchors is not None:
        sample_posts = voice_cal.fewShotAnchors
    else:
        sample_posts = list(existing.get("sample_posts") or [])

    db.table("voice_fingerprints").upsert(
        {
            "user_id": user_id,
            "platform": platform,
            "sample_posts": sample_posts,
            "style_ruleset": merged_ruleset,
            "banned_phrases": merged_banned,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        },
        on_conflict="user_id,platform",
    ).execute()


def get_onboarding_status(
    db: Client,
    user_id: str,
    user_metadata: dict[str, Any] | None = None,
) -> OnboardingStatusResponse:
    meta = dict(user_metadata or {})
    row: dict[str, Any] = {}
    try:
        res = (
            db.table("profiles")
            .select("onboarding_completed,onboarding_completed_at")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        if res.data:
            row = dict(res.data[0])
    except Exception as exc:
        if not _is_missing_column_error(exc):
            raise

    completed = (row.get("onboarding_completed") is True) or (
        meta.get("onboarding_completed") is True
    )
    completed_at = row.get("onboarding_completed_at") or meta.get("onboarding_completed_at")
    return OnboardingStatusResponse(
        onboardingCompleted=completed,
        onboardingCompletedAt=str(completed_at) if completed_at else None,
    )


def _resolve_ext_str(
    row: dict[str, Any],
    meta: dict[str, Any],
    key: str,
    has_ext: bool,
) -> str:
    if has_ext and key in row and row.get(key) is not None:
        return str(row.get(key))
    return str(meta.get(key) or "")


def get_profile_bundle(
    db: Client,
    user_id: str,
    email: str = "",
    user_metadata: dict[str, Any] | None = None,
) -> ProfileResponse:
    meta = dict(user_metadata or {})
    row, has_ext = _select_profile_row(db, user_id)

    sources_res = (
        db.table("knowledge_sources")
        .select("id,source_type,source_url,status,created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .execute()
    )
    sources = [
        KnowledgeSourceSummary(
            id=str(src["id"]),
            sourceType=str(src.get("source_type") or ""),
            sourceUrl=src.get("source_url"),
            status=str(src.get("status") or "ready"),
            createdAt=str(src.get("created_at") or ""),
        )
        for src in (sources_res.data or [])
    ]

    try:
        chunks_res = (
            db.table("knowledge_chunks")
            .select("id", count="exact", head=True)
            .eq("user_id", user_id)
            .execute()
        )
    except TypeError:
        chunks_res = (
            db.table("knowledge_chunks")
            .select("id")
            .eq("user_id", user_id)
            .execute()
        )
    chunk_count = getattr(chunks_res, "count", None)
    if chunk_count is None:
        chunk_count = len(getattr(chunks_res, "data", None) or [])

    voice_res = (
        db.table("voice_fingerprints")
        .select("platform,style_ruleset,banned_phrases,sample_posts,updated_at")
        .eq("user_id", user_id)
        .execute()
    )
    voice_rows = voice_res.data or []
    chosen_voice = next((v for v in voice_rows if v.get("platform") == "global"), None)
    if chosen_voice is None and voice_rows:
        chosen_voice = voice_rows[0]

    voice_profile: VoiceCalibrationProfile | None = None
    if chosen_voice is not None:
        ruleset = {
            **_DEFAULT_STYLE_RULESET,
            **(chosen_voice.get("style_ruleset") or {}),
        }
        voice_profile = VoiceCalibrationProfile(
            platform=chosen_voice.get("platform") or "global",
            toneMarkers=list(ruleset.get("toneMarkers") or []),
            avgSentenceLength=float(ruleset.get("avgSentenceLength") or 14.0),
            casingStyle=str(ruleset.get("casingStyle") or "standard"),
            punctuationHabits=list(ruleset.get("punctuationHabits") or []),
            technicalDensity=ruleset.get("technicalDensity") or "medium",
            bannedPhrases=_merge_banned_phrases(chosen_voice.get("banned_phrases")),
            fewShotAnchors=list(chosen_voice.get("sample_posts") or []),
            updatedAt=(
                str(chosen_voice["updated_at"]) if chosen_voice.get("updated_at") else None
            ),
        )

    onboarding_completed = (row.get("onboarding_completed") is True) or (
        meta.get("onboarding_completed") is True
    )
    onboarding_completed_at = row.get("onboarding_completed_at") or meta.get("onboarding_completed_at")
    consent_at = row.get("autopilot_consent_at")

    raw_full_name = row.get("full_name")
    if raw_full_name is None:
        full_name = str(meta.get("full_name") or "")
    else:
        full_name = str(raw_full_name)

    return ProfileResponse(
        id=user_id,
        email=str(row.get("email") or email or ""),
        fullName=full_name,
        headline=_resolve_ext_str(row, meta, "headline", has_ext),
        company=_resolve_ext_str(row, meta, "company", has_ext),
        location=_resolve_ext_str(row, meta, "location", has_ext),
        bio=_resolve_ext_str(row, meta, "bio", has_ext),
        githubUrl=_resolve_ext_str(row, meta, "github_url", has_ext),
        portfolioUrl=_resolve_ext_str(row, meta, "portfolio_url", has_ext),
        networkingGoals=str(row.get("networking_goals") or ""),
        targetPersonas=[str(p) for p in (row.get("target_personas") or [])],
        onboardingCompleted=onboarding_completed,
        onboardingCompletedAt=str(onboarding_completed_at) if onboarding_completed_at else None,
        autopilotConsentAccepted=bool(consent_at),
        autopilotConsentAt=str(consent_at) if consent_at else None,
        autopilotDailyCap=int(row.get("autopilot_daily_cap") or 12),
        knowledgeSources=sources,
        knowledgeChunkCount=int(chunk_count),
        voiceFingerprint=voice_profile,
    )
