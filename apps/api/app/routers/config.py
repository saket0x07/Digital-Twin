from typing import Any
from fastapi import APIRouter, Depends
from supabase import Client
from app.auth import get_supabase_admin
from app.config import Settings, get_settings
from app.services.llm_router import check_local_llm_health, normalize_provider

router = APIRouter(prefix="/api/config", tags=["config"])


@router.get("/selectors")
def get_selectors(db: Client = Depends(get_supabase_admin)) -> dict[str, dict]:
    res = db.table("remote_selector_configs").select("platform,version,selectors").execute()
    return {
        row["platform"]: {"version": row["version"], "selectors": row["selectors"]}
        for row in (res.data or [])
    }


@router.get("/llm")
async def get_llm_config(settings: Settings = Depends(get_settings)) -> dict[str, Any]:
    local_health = await check_local_llm_health(settings)
    return {
        "defaultProvider": normalize_provider(settings.llm_provider),
        "localAvailable": bool(local_health["available"]),
        "localModel": local_health["model"] or settings.local_llm_model,
        "localLatencyMs": local_health["latencyMs"],
        "openRouterConfigured": bool((settings.openrouter_api_key or "").strip()),
    }
