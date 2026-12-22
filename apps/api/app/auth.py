from dataclasses import dataclass, field
from typing import Any
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client
from app.config import Settings, get_settings

bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    email: str = ""
    user_metadata: dict[str, Any] = field(default_factory=dict)


def get_supabase_admin(settings: Settings = Depends(get_settings)) -> Client:
    if not settings.supabase_url or not settings.supabase_service_role_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase credentials not configured",
        )
    return create_client(settings.supabase_url, settings.supabase_service_role_key)


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    settings: Settings = Depends(get_settings),
) -> AuthenticatedUser:
    if creds is None or not creds.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing bearer token")

    client = get_supabase_admin(settings)
    try:
        res = client.auth.get_user(creds.credentials)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token"
        ) from exc

    if not res or not res.user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")

    user = res.user
    raw_meta = getattr(user, "user_metadata", None)
    meta = dict(raw_meta) if isinstance(raw_meta, dict) else {}
    return AuthenticatedUser(
        id=user.id,
        email=getattr(user, "email", None) or "",
        user_metadata=meta,
    )


async def get_current_user_id(
    user: AuthenticatedUser = Depends(get_current_user),
) -> str:
    return user.id
