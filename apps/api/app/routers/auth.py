from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from supabase import create_client
from app.config import Settings, get_settings

router = APIRouter(prefix="/api/auth", tags=["auth"])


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
