import asyncio
from datetime import datetime, timezone
from fastapi import APIRouter, Depends
from supabase import Client
from app.auth import AuthenticatedUser, get_current_user, get_supabase_admin
from app.models import (
    OnboardingCompleteRequest,
    OnboardingStatusResponse,
    ProfileResponse,
    ProfileUpdateRequest,
)
from app.routers.agent import invalidate_profile_cache
from app.services.profile import (
    get_onboarding_status,
    get_profile_bundle,
    upsert_profile_fields,
    upsert_voice_calibration,
)

router = APIRouter(prefix="/api", tags=["profile"])


@router.get("/profile", response_model=ProfileResponse)
async def read_profile(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_supabase_admin),
) -> ProfileResponse:
    return await asyncio.to_thread(
        get_profile_bundle,
        db,
        user.id,
        email=user.email,
        user_metadata=user.user_metadata,
    )


async def _apply_profile_update(
    body: ProfileUpdateRequest,
    user: AuthenticatedUser,
    db: Client,
) -> ProfileResponse:
    def _save() -> ProfileResponse:
        updated_meta = upsert_profile_fields(
            db,
            user.id,
            email=user.email,
            user_metadata=user.user_metadata,
            full_name=body.fullName,
            networking_goals=body.networkingGoals,
            target_personas=body.targetPersonas,
            autopilot_consent_accepted=body.autopilotConsentAccepted,
            autopilot_daily_cap=body.autopilotDailyCap,
            headline=body.headline,
            company=body.company,
            location=body.location,
            bio=body.bio,
            github_url=body.githubUrl,
            portfolio_url=body.portfolioUrl,
        )
        if body.voiceCalibration is not None:
            upsert_voice_calibration(db, user.id, body.voiceCalibration)
        invalidate_profile_cache(user.id)
        return get_profile_bundle(
            db,
            user.id,
            email=user.email,
            user_metadata=updated_meta,
        )

    return await asyncio.to_thread(_save)


@router.put("/profile", response_model=ProfileResponse)
async def replace_profile(
    body: ProfileUpdateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_supabase_admin),
) -> ProfileResponse:
    return await _apply_profile_update(body, user, db)


@router.patch("/profile", response_model=ProfileResponse)
async def patch_profile(
    body: ProfileUpdateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_supabase_admin),
) -> ProfileResponse:
    return await _apply_profile_update(body, user, db)


@router.get("/onboarding/status", response_model=OnboardingStatusResponse)
async def onboarding_status(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_supabase_admin),
) -> OnboardingStatusResponse:
    return await asyncio.to_thread(
        get_onboarding_status,
        db,
        user.id,
        user_metadata=user.user_metadata,
    )


@router.post("/onboarding/complete", response_model=ProfileResponse)
async def complete_onboarding(
    body: OnboardingCompleteRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_supabase_admin),
) -> ProfileResponse:
    def _complete() -> ProfileResponse:
        existing_status = get_onboarding_status(
            db,
            user.id,
            user_metadata=user.user_metadata,
        )
        completed_at = (
            existing_status.onboardingCompletedAt
            or datetime.now(timezone.utc).isoformat()
        )
        updated_meta = upsert_profile_fields(
            db,
            user.id,
            email=user.email,
            user_metadata=user.user_metadata,
            full_name=body.fullName,
            networking_goals=body.networkingGoals,
            target_personas=body.targetPersonas,
            autopilot_consent_accepted=body.autopilotConsentAccepted,
            autopilot_daily_cap=body.autopilotDailyCap,
            onboarding_completed=True,
            onboarding_completed_at=completed_at,
            headline=body.headline,
            company=body.company,
            location=body.location,
            bio=body.bio,
            github_url=body.githubUrl,
            portfolio_url=body.portfolioUrl,
        )
        if body.voiceCalibration is not None:
            upsert_voice_calibration(db, user.id, body.voiceCalibration)
        invalidate_profile_cache(user.id)
        return get_profile_bundle(
            db,
            user.id,
            email=user.email,
            user_metadata=updated_meta,
        )

    return await asyncio.to_thread(_complete)
