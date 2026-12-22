import asyncio
import threading
import time
from collections import defaultdict, deque
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel
from supabase import Client, create_client
from app.auth import AuthenticatedUser, get_current_user, get_supabase_admin
from app.config import Settings, get_settings
from app.models import AuthMeResponse, AuthSignupResponse, AuthUserSummary, SignupRequest
from app.services.profile import get_profile_bundle, upsert_profile_fields

router = APIRouter(prefix="/api/auth", tags=["auth"])

_SIGNUP_WINDOW_SEC = 60.0
_SIGNUP_IP_MAX_PER_MIN = 20
_SIGNUP_EMAIL_MAX_PER_MIN = 5
_SIGNUP_RATE_LOCK = threading.Lock()
_SIGNUP_IP_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_SIGNUP_EMAIL_BUCKETS: dict[str, deque[float]] = defaultdict(deque)


def _prune_bucket(buckets: dict[str, deque[float]], key: str, now: float) -> deque[float]:
    stale_keys = [
        k for k, q in buckets.items() if not q or (now - q[-1] > _SIGNUP_WINDOW_SEC)
    ]
    for k in stale_keys:
        if k != key:
            buckets.pop(k, None)
    bucket = buckets[key]
    while bucket and now - bucket[0] > _SIGNUP_WINDOW_SEC:
        bucket.popleft()
    return bucket


def _extract_client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for", "")
    if xff:
        first_hop = xff.split(",")[0].strip()
        if first_hop:
            return first_hop
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _enforce_signup_rate_limit(request: Request, normalized_email: str) -> None:
    now = time.monotonic()
    client_ip = _extract_client_ip(request)

    with _SIGNUP_RATE_LOCK:
        ip_bucket = _prune_bucket(_SIGNUP_IP_BUCKETS, client_ip, now)
        if len(ip_bucket) >= _SIGNUP_IP_MAX_PER_MIN:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many signup attempts from this IP. Please try again shortly.",
            )

        email_bucket = _prune_bucket(_SIGNUP_EMAIL_BUCKETS, normalized_email, now)
        if len(email_bucket) >= _SIGNUP_EMAIL_MAX_PER_MIN:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many signup attempts for this email. Please try again shortly.",
            )

        ip_bucket.append(now)
        email_bucket.append(now)


class LoginRequest(BaseModel):
    email: str
    password: str


class RefreshRequest(BaseModel):
    refreshToken: str


@router.post("/login")
def login_with_password(
    body: LoginRequest,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase credentials not configured",
        )
    client = create_client(settings.supabase_url, settings.supabase_anon_key)
    try:
        res = client.auth.sign_in_with_password({"email": body.email, "password": body.password})
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        ) from exc
    if not res or not res.session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not establish session",
        )
    return {
        "accessToken": res.session.access_token,
        "refreshToken": res.session.refresh_token,
    }


@router.post("/refresh")
def refresh_session(
    body: RefreshRequest,
    settings: Settings = Depends(get_settings),
) -> dict[str, str]:
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase credentials not configured",
        )
    client = create_client(settings.supabase_url, settings.supabase_anon_key)
    try:
        res = client.auth.refresh_session(body.refreshToken)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token invalid or expired; sign in again",
        ) from exc
    if not res or not res.session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not refresh session",
        )
    return {
        "accessToken": res.session.access_token,
        "refreshToken": res.session.refresh_token,
    }


@router.post("/signup", response_model=AuthSignupResponse, status_code=status.HTTP_201_CREATED)
def signup_with_password(
    body: SignupRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> AuthSignupResponse:
    if (
        not settings.supabase_url
        or not settings.supabase_anon_key
        or not settings.supabase_service_role_key
    ):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase credentials not configured",
        )

    _enforce_signup_rate_limit(request, body.email)

    admin = create_client(settings.supabase_url, settings.supabase_service_role_key)
    initial_meta = {
        "full_name": body.fullName,
        "onboarding_completed": False,
    }
    try:
        created = admin.auth.admin.create_user(
            {
                "email": body.email,
                "password": body.password,
                "email_confirm": True,
                "user_metadata": initial_meta,
            }
        )
    except Exception as exc:
        msg = str(exc).lower()
        if any(
            token in msg
            for token in (
                "already registered",
                "already exists",
                "already been registered",
                "duplicate",
                "email_exists",
                "user already",
                "database error creating new user",
            )
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists.",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Could not create account: {exc}",
        ) from exc

    if not created or not created.user:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User creation returned no user record.",
        )

    user_id = created.user.id
    anon = create_client(settings.supabase_url, settings.supabase_anon_key)
    try:
        session_res = anon.auth.sign_in_with_password(
            {"email": body.email, "password": body.password}
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Account created but session could not be established; please sign in.",
        ) from exc

    if not session_res or not session_res.session:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Account created but session could not be established; please sign in.",
        )

    upsert_profile_fields(
        admin,
        user_id,
        email=body.email,
        user_metadata=initial_meta,
        full_name=body.fullName,
        onboarding_completed=False,
        sync_metadata=False,
    )

    return AuthSignupResponse(
        accessToken=session_res.session.access_token,
        refreshToken=session_res.session.refresh_token,
        user=AuthUserSummary(
            id=user_id,
            email=body.email,
            fullName=body.fullName,
        ),
        onboardingCompleted=False,
    )


@router.get("/me", response_model=AuthMeResponse)
async def auth_me(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Client = Depends(get_supabase_admin),
) -> AuthMeResponse:
    profile = await asyncio.to_thread(
        get_profile_bundle,
        db,
        user.id,
        email=user.email,
        user_metadata=user.user_metadata,
    )
    return AuthMeResponse(
        userId=profile.id,
        email=profile.email,
        fullName=profile.fullName,
        onboardingCompleted=profile.onboardingCompleted,
    )
